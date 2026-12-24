// Package userrules 是用户规则归一化的服务层：把各来源的自然语言规则经 LLM 结构化调用
// 归一化成候选结构化字段，再由 rules.BuildSnapshot 确定性合并成本书快照。
//
// 分层职责：
//   - rules 包：纯数据 + 确定性合并（Snapshot / Candidate / BuildSnapshot / SystemDefaults）
//   - 本包：LLM 归一化 + 编排 + 落盘（依赖 agentcore + store + rules）
//
// 归一化是增强路径，不是主创作的前置条件：任何来源失败都降级为 raw preferences，主创作必须继续。
package userrules

import (
	"context"
	"fmt"
	"log/slog"
	"strings"

	"github.com/voocel/agentcore"
	"github.com/voocel/agentcore/schema"
	"github.com/voocel/ainovel-cli/internal/llmcontract"
	"github.com/voocel/ainovel-cli/internal/rules"
)

// normalizeMaxTokens 单次归一化的输出上限（思考 token 与 JSON 输出共享这一预算）。
// 归一化 JSON 本身很小（通常 <1k），这里留大头是给"无法关闭思考的推理模型"的思考预算——
// 留窄了思考会挤占 JSON 导致截断、解析失败。max_tokens 是上限不是计费量，调大不增成本。
const normalizeMaxTokens = 8192

// normalizeContract defines the boundary DTO shared across structured-output modes.
var normalizeContract = llmcontract.Contract{
	Name:        "userrules_normalize",
	Description: "Normalize a user's natural-language writing rules into structured fields",
	Schema: schema.Object(
		schema.Property("structured", schema.Object(
			schema.Property("genre", schema.String("Genre; empty string if none")).Required(),
			schema.Property("forbidden_chars", schema.Array("Characters forbidden from appearing", schema.String("Character"))).Required(),
			schema.Property("forbidden_phrases", schema.Array("Phrases forbidden from appearing (exact match)", schema.String("Phrase"))).Required(),
			schema.Property("fatigue_words", schema.Array("Fatigue words and their per-chapter limits", schema.Object(
				schema.Property("word", schema.String("Fatigue word or phrase")).Required(),
				schema.Property("max_per_chapter", schema.Int("Maximum occurrences per chapter (positive integer)")).Required(),
			))).Required(),
		)).Required(),
		schema.Property("preferences", schema.String("Natural-language style, character, and aesthetic preferences; empty string if none")).Required(),
		schema.Property("uncertain", schema.Array("Items intentionally not promoted to structured, with reasons", schema.String("Item"))).Required(),
	),
}

// Normalizer 把单个来源的自然语言规则归一化成 rules.Candidate。
type Normalizer struct {
	model agentcore.ChatModel
}

// NewNormalizer 用一个 ChatModel 构造归一化器。归一化是一次性启动工具，
// 应传入能力较强的模型（如 ModelSet 的默认模型），不必跟随写作的弱模型。
//
// 归一化不覆盖 thinking：显式 off 本身也是只有部分模型支持的推理参数，
// 普通 chat 模型会拒绝它。沿用 provider/model 默认，由 normalizeMaxTokens
// 为不可关闭思考的模型预留输出预算。
func NewNormalizer(model agentcore.ChatModel) *Normalizer {
	return &Normalizer{model: model}
}

// Normalize 归一化一个来源。失败返回 error（含真实原因），由调用方决定降级
// （Service.normalizeOrDegrade 落 degraded 候选）——技术错误不再伪装成正常结果，
// 终止错误（鉴权/权限等）不重试。
func (n *Normalizer) Normalize(ctx context.Context, source, text string) (rules.Candidate, error) {
	text = strings.TrimSpace(text)
	if text == "" {
		return rules.Candidate{Source: source}, nil
	}
	if n == nil || n.model == nil {
		return rules.Candidate{}, fmt.Errorf("rule normalization model is not configured")
	}

	out, err := llmcontract.Execute(ctx, n.model, llmcontract.Request[normalizerOutput]{
		Contract:     normalizeContract,
		SystemPrompt: normalizerSystemPrompt,
		Payload:      text,
		Options:      []agentcore.CallOption{agentcore.WithMaxTokens(normalizeMaxTokens)},
		Validate: func(out *normalizerOutput) error {
			_, err := out.toCandidate(source)
			return err
		},
		Agent: "rules",
		Hooks: llmcontract.Hooks{
			Resolved: func(res llmcontract.Resolution) {
				slog.Debug("Rule normalization protocol selected", "module", "rules", "source", source,
					"contract", normalizeContract.Name, "structured_mode", res.Mode,
					"capability_source", res.Source, "provider", res.Provider, "model", res.Model,
					"schema_fingerprint", normalizeContract.Fingerprint())
			},
			Correction: func(ev llmcontract.Correction) {
				slog.Warn("Rule normalization output repaired", "module", "rules", "source", source,
					"attempt", ev.Attempt, "layer", ev.Layer, "structured_mode", ev.Mode, "err", ev.Err)
			},
		},
	})
	if err != nil {
		return rules.Candidate{}, fmt.Errorf("rule normalization failed: %w", err)
	}
	return out.toCandidate(source)
}

// degraded constructs a fallback candidate when normalization fails.
func degraded(source, text string) rules.Candidate {
	return rules.Candidate{
		Source:      source,
		Preferences: text,
		Uncertain:   []string{source + ": normalization failed; kept as raw style preferences (no mechanical rules extracted)"},
		Degraded:    true,
	}
}

// normalizerOutput 是归一化器约定的边界 DTO（两种模式共用）：uncertain 固定
// 字符串数组，fatigue_words 固定对象数组——形态由契约钉死，不再多形态猜测。
type normalizerOutput struct {
	Structured  normalizerStructured `json:"structured"`
	Preferences string               `json:"preferences"`
	Uncertain   []string             `json:"uncertain"`
}

type normalizerStructured struct {
	Genre            string             `json:"genre"`
	ForbiddenChars   []string           `json:"forbidden_chars"`
	ForbiddenPhrases []string           `json:"forbidden_phrases"`
	FatigueWords     []fatigueWordEntry `json:"fatigue_words"`
}

type fatigueWordEntry struct {
	Word          string `json:"word"`
	MaxPerChapter int    `json:"max_per_chapter"`
}

// toCandidate 校验边界 DTO 并转成领域候选：fatigue 条目须词非空、上限为正整数
// （校验错误可反馈给模型修正），领域侧仍是 map[string]int。
func (o normalizerOutput) toCandidate(source string) (rules.Candidate, error) {
	var fatigue map[string]int
	for _, e := range o.Structured.FatigueWords {
		word := strings.TrimSpace(e.Word)
		if word == "" {
			return rules.Candidate{}, fmt.Errorf("fatigue_words contains an empty word entry")
		}
		if e.MaxPerChapter < 1 {
			return rules.Candidate{}, fmt.Errorf("fatigue_words[%q].max_per_chapter must be a positive integer, got %d", word, e.MaxPerChapter)
		}
		if fatigue == nil {
			fatigue = make(map[string]int, len(o.Structured.FatigueWords))
		}
		fatigue[word] = e.MaxPerChapter
	}
	return rules.Candidate{
		Source: source,
		Structured: rules.Structured{
			Genre:            strings.TrimSpace(o.Structured.Genre),
			ForbiddenChars:   nonEmpty(o.Structured.ForbiddenChars),
			ForbiddenPhrases: nonEmpty(o.Structured.ForbiddenPhrases),
			FatigueWords:     fatigue,
		},
		Preferences: strings.TrimSpace(o.Preferences),
		Uncertain:   nonEmpty(o.Uncertain),
	}, nil
}

func nonEmpty(in []string) []string {
	var out []string
	for _, s := range in {
		if t := strings.TrimSpace(s); t != "" {
			out = append(out, t)
		}
	}
	return out
}

// normalizerSystemPrompt describes normalization semantics; output schema is defined by normalizeContract.
const normalizerSystemPrompt = `You are the rule normalizer for an AI novel-writing system. You read a single source of long-term writing rules (natural language) from the user, promote explicit and mechanically checkable rules into structured, and place the rest in preferences or uncertain.

Language: Write structured.genre, preferences, and uncertain in the same language as the user's input text. Keep forbidden_chars, forbidden_phrases, and fatigue_words in their exact original wording and language.

Conservative promotion (most important):
- Write to structured only when the user is explicit and unambiguous.
- forbidden_chars / forbidden_phrases are error-level: promote only explicit prohibitions (e.g. "do not use X", "ban X", "avoid writing X").
- fatigue_words: promote only when both an explicit word/phrase and an explicit numeric cap are given. Requests like "use X less" or "don't overuse X" without a number go into preferences; never invent thresholds.
- Length/word-count wishes (e.g. "3000 words per chapter", "keep chapters shorter") always go into preferences: chapter length is a pacing judgment, not a mechanical check.
- Anything non-mechanical, without an explicit threshold, or context-dependent belongs in preferences.
- Principle: prefer omitting from structured over promoting wrongly (wrong promotion causes false positives on every chapter).

preferences preserves style, character, and aesthetic preferences in readable natural language.
uncertain explains items intentionally not promoted to structured and why.`
