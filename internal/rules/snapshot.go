package rules

import (
	"fmt"
	"maps"
	"strings"
)

// Snapshot 是本书归一化后的用户规则快照（meta/user_rules.json）。
//
// 它是运行时唯一事实源：开书/导入/刷新时由各来源归一化合并而成，之后 novel_context
// 注入与 commit_chapter 检查都只读这一份，不再反复读 rules 文件（避免漂移与双读者发散）。
//
// 注入给模型的只有 Structured + Preferences（见 Payload）；Version / Status / Sources /
// Uncertain 是运维与诊断元数据，不进 working_memory.user_rules。
type Snapshot struct {
	Version     int        `json:"version"`
	Status      Status     `json:"status"`
	Structured  Structured `json:"structured"`
	Preferences string     `json:"preferences"`
	Sources     []string   `json:"sources"`
	Uncertain   []string   `json:"uncertain"`
}

// Status 标记快照归一化是否完整成功。
type Status string

const (
	// StatusReady 所有来源都成功归一化。
	StatusReady Status = "ready"
	// StatusDegraded 至少一个来源归一化失败，已降级为 raw preferences（详见 Uncertain / 日志）。
	StatusDegraded Status = "degraded"
)

// SnapshotVersion tracks the user-rules snapshot schema version.
// v2: chapter_words left structured (soft constraint via preferences).
// v3: legacy Chinese system defaults migrated to combined VI+EN baseline (preserving user rules).
const SnapshotVersion = 3

// Candidate 是单个来源归一化后的候选结果。
//
// 来源按优先级低→高排列后交给 BuildSnapshot 确定性合并。LLM 只负责把单一来源的
// 自然语言变成候选 Structured/Preferences；优先级与字段覆盖由 BuildSnapshot（Go）裁定。
type Candidate struct {
	Source      string     // 可读来源标签，进入 Snapshot.Sources（如 system_defaults / startup_prompt / global:my.md）
	Structured  Structured // 该来源候选结构化字段
	Preferences string     // 该来源的自然语言偏好正文
	Uncertain   []string   // 该来源故意未提升到 structured 的项 + 原因（诊断）
	Degraded    bool       // 该来源归一化失败、已降级为 raw preferences
}

// Payload 返回注入 working_memory.user_rules 的形态：只暴露 structured + preferences。
// 即便都为空也返回稳定结构，避免 LLM 看到 user_rules=null 走异常分支。
func (s Snapshot) Payload() map[string]any {
	return map[string]any{
		"structured":  s.Structured,
		"preferences": s.Preferences,
	}
}

// BuildSnapshot 把按优先级（低→高）排好的候选确定性合并成快照。
//
// 合并规则（全部 Go 侧确定性，不交给 LLM）：
//   - structured：按字段覆盖，高优先级来源覆盖低优先级；fatigue_words 按词叠加
//   - preferences：不覆盖，按来源顺序拼接（高优先级在后），带来源标题
//   - 空值/零值视为字段缺失，不覆盖已有值（sanitizeStructured）
//   - 任一来源 Degraded → 快照 status=degraded
func BuildSnapshot(cands []Candidate) Snapshot {
	snap := Snapshot{
		Version: SnapshotVersion,
		Status:  StatusReady,
		Sources: make([]string, 0, len(cands)),
	}
	var prefs []string
	for _, c := range cands {
		s := sanitizeStructured(c.Structured)
		if s.Genre != "" {
			snap.Structured.Genre = s.Genre
		}
		if len(s.ForbiddenChars) > 0 {
			snap.Structured.ForbiddenChars = s.ForbiddenChars
		}
		if len(s.ForbiddenPhrases) > 0 {
			snap.Structured.ForbiddenPhrases = s.ForbiddenPhrases
		}
		if len(s.FatigueWords) > 0 {
			snap.Structured.FatigueWords = mergeFatigueWords(snap.Structured.FatigueWords, s.FatigueWords)
		}

		if p := strings.TrimSpace(c.Preferences); p != "" {
			if src := strings.TrimSpace(c.Source); src != "" {
				prefs = append(prefs, fmt.Sprintf("## [%s]\n\n%s", src, p))
			} else {
				prefs = append(prefs, p)
			}
		}
		if src := strings.TrimSpace(c.Source); src != "" {
			snap.Sources = append(snap.Sources, src)
		}
		snap.Uncertain = append(snap.Uncertain, c.Uncertain...)
		if c.Degraded {
			snap.Status = StatusDegraded
		}
	}
	snap.Preferences = strings.Join(prefs, "\n\n")
	return snap
}

// OverlaySnapshot 把一个高优先级候选叠加到已有快照上（候选胜出）。
//
// 用于运行中 Arbiter rules 动作：不重新归一化所有来源，只把新规则覆盖进当前快照——
// structured 按字段覆盖、preferences 追加一段、sources/uncertain 累加、降级传播。
func OverlaySnapshot(base Snapshot, cand Candidate) Snapshot {
	out := base
	out.Version = SnapshotVersion
	s := sanitizeStructured(cand.Structured)
	if s.Genre != "" {
		out.Structured.Genre = s.Genre
	}
	if len(s.ForbiddenChars) > 0 {
		out.Structured.ForbiddenChars = s.ForbiddenChars
	}
	if len(s.ForbiddenPhrases) > 0 {
		out.Structured.ForbiddenPhrases = s.ForbiddenPhrases
	}
	if len(s.FatigueWords) > 0 {
		out.Structured.FatigueWords = mergeFatigueWords(cloneFatigue(out.Structured.FatigueWords), s.FatigueWords)
	}
	if p := strings.TrimSpace(cand.Preferences); p != "" {
		section := p
		if src := strings.TrimSpace(cand.Source); src != "" {
			section = fmt.Sprintf("## [%s]\n\n%s", src, p)
		}
		if strings.TrimSpace(out.Preferences) == "" {
			out.Preferences = section
		} else {
			out.Preferences = out.Preferences + "\n\n" + section
		}
	}
	if src := strings.TrimSpace(cand.Source); src != "" {
		out.Sources = append(append([]string{}, out.Sources...), src)
	}
	if len(cand.Uncertain) > 0 {
		out.Uncertain = append(append([]string{}, out.Uncertain...), cand.Uncertain...)
	}
	if cand.Degraded {
		out.Status = StatusDegraded
	}
	return out
}

// mergeFatigueWords 按词叠加疲劳词阈值，src 覆盖 dst 中的同词阈值（就近优先）。
// 让用户只需新增少量疲劳词，而不必重列内置基线。
func mergeFatigueWords(dst, src map[string]int) map[string]int {
	if len(src) == 0 {
		return dst
	}
	if dst == nil {
		dst = make(map[string]int, len(src))
	}
	maps.Copy(dst, src)
	return dst
}

func cloneFatigue(m map[string]int) map[string]int {
	if len(m) == 0 {
		return nil
	}
	out := make(map[string]int, len(m))
	maps.Copy(out, m)
	return out
}

// SystemDefaults returns the built-in mechanical baseline (lowest-priority source),
// combining Vietnamese and English AI-tone phrases and fatigue words.
func SystemDefaults() Candidate {
	return Candidate{
		Source: "system_defaults",
		Structured: Structured{
			ForbiddenPhrases: []string{
				"không thể phủ nhận rằng",
				"điều đáng chú ý là",
				"ở một mức độ nào đó",
				"khó tả thành lời",
				"trăm mối ngổn ngang",
				"ngũ vị tạp trần",
				"it is worth noting",
				"to some extent",
				"a testament to",
				"a mix of emotions",
			},
			FatigueWords: map[string]int{
				// Vietnamese
				"bất giác": 1, "không khỏi": 1, "bỗng nhiên": 1, "đột nhiên": 1,
				"tựa như": 1, "một tia": 1, "thoáng qua": 1, "tuy nhiên": 1,
				"ngoài ra": 1, "dường như": 2, "như thể": 2, "chợt": 2,
				"lặng lẽ": 2, "thở dài": 2, "nhíu mày": 2, "mỉm cười": 2,
				"một nhịp": 2, "cúi xuống": 2, "ngẩng lên": 2, "gật đầu": 2,
				"ánh mắt": 3, "cảm thấy": 3, "im lặng": 3,
				// English
				"couldn't help but": 1, "suddenly": 2, "seemed to": 3,
				"a flicker of": 1, "let out a breath": 1, "however": 2,
			},
		},
	}
}

// han-whitelist: legacy v2 Chinese system defaults required for A5 snapshot migration
var legacyForbiddenPhrasesV2 = map[string]struct{}{
	"某种程度上": {},
	"值得注意的是": {},
	"不知为何":  {},
	"五味杂陈":  {},
}

// han-whitelist: legacy v2 Chinese system defaults required for A5 snapshot migration
var legacyFatigueWordsV2 = map[string]int{
	"不禁": 1, "竟然": 1, "仿佛": 2, "此外": 1, "然而": 2,
	"一丝": 2, "一抹": 2, "一缕": 2, "宛如": 1, "不由得": 1,
	"像一": 3, "沉默了": 2, "没有说话": 2, "几息": 3, "一息": 3, "数息": 2,
}

// MigrateSnapshot upgrades a v<=2 snapshot to v3 by removing unchanged legacy v2
// Chinese defaults and adding the new VI+EN defaults, while preserving all user-added
// rules, custom overrides, and preferences. Returns true if the snapshot was modified.
func MigrateSnapshot(snap *Snapshot) bool {
	if snap == nil || snap.Version >= SnapshotVersion {
		return false
	}
	defaults := SystemDefaults().Structured

	// Forbidden phrases: drop legacy defaults, preserve user phrases, append missing new defaults.
	seenPhrases := make(map[string]struct{}, len(snap.Structured.ForbiddenPhrases)+len(defaults.ForbiddenPhrases))
	nextPhrases := make([]string, 0, len(snap.Structured.ForbiddenPhrases)+len(defaults.ForbiddenPhrases))
	for _, p := range snap.Structured.ForbiddenPhrases {
		trimmed := strings.TrimSpace(p)
		if trimmed == "" {
			continue
		}
		if _, isLegacy := legacyForbiddenPhrasesV2[trimmed]; isLegacy {
			continue
		}
		if _, exists := seenPhrases[trimmed]; exists {
			continue
		}
		seenPhrases[trimmed] = struct{}{}
		nextPhrases = append(nextPhrases, trimmed)
	}
	for _, p := range defaults.ForbiddenPhrases {
		if _, exists := seenPhrases[p]; exists {
			continue
		}
		seenPhrases[p] = struct{}{}
		nextPhrases = append(nextPhrases, p)
	}
	snap.Structured.ForbiddenPhrases = nextPhrases

	// Fatigue words: drop ONLY entries matching both legacy word and legacy limit.
	nextFatigue := make(map[string]int, len(snap.Structured.FatigueWords)+len(defaults.FatigueWords))
	for w, limit := range snap.Structured.FatigueWords {
		if legacyLimit, isLegacy := legacyFatigueWordsV2[w]; isLegacy && limit == legacyLimit {
			continue
		}
		nextFatigue[w] = limit
	}
	for w, limit := range defaults.FatigueWords {
		if _, exists := nextFatigue[w]; !exists {
			nextFatigue[w] = limit
		}
	}
	snap.Structured.FatigueWords = nextFatigue

	snap.Version = SnapshotVersion
	return true
}

// sanitizeStructured 落实"空值/零值=字段缺失"：归一化器可能吐 genre:"" 这类占位
// （原型实测），必须当作未声明，避免污染合并与机械检查。
func sanitizeStructured(s Structured) Structured {
	out := Structured{}
	if g := strings.TrimSpace(s.Genre); g != "" {
		out.Genre = g
	}
	out.ForbiddenChars = nonEmptyStrings(s.ForbiddenChars)
	out.ForbiddenPhrases = nonEmptyStrings(s.ForbiddenPhrases)
	out.FatigueWords = sanitizeFatigueWords(s.FatigueWords)
	return out
}

func nonEmptyStrings(in []string) []string {
	var out []string
	for _, s := range in {
		if t := strings.TrimSpace(s); t != "" {
			out = append(out, t)
		}
	}
	return out
}

func sanitizeFatigueWords(m map[string]int) map[string]int {
	if len(m) == 0 {
		return nil
	}
	out := make(map[string]int, len(m))
	for w, n := range m {
		if w = strings.TrimSpace(w); w == "" || n <= 0 {
			continue
		}
		out[w] = n
	}
	if len(out) == 0 {
		return nil
	}
	return out
}
