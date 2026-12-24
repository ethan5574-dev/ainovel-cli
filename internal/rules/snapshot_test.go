package rules

import (
	"strings"
	"testing"
)

func TestBuildSnapshot_FieldOverridePrecedence(t *testing.T) {
	// 低→高：defaults 设 修仙，project 覆盖为 都市；高优先级胜出。
	snap := BuildSnapshot([]Candidate{
		{Source: "system_defaults", Structured: Structured{Genre: "修仙"}},
		{Source: "project:a.md", Structured: Structured{Genre: "都市"}},
	})
	if snap.Structured.Genre != "都市" {
		t.Fatalf("期望 project 覆盖 defaults，得到 %q", snap.Structured.Genre)
	}
	if snap.Status != StatusReady {
		t.Fatalf("期望 ready，得到 %s", snap.Status)
	}
	if snap.Version != SnapshotVersion {
		t.Fatalf("version 应为 %d，得到 %d", SnapshotVersion, snap.Version)
	}
}

func TestBuildSnapshot_EmptyAndZeroAreAbsent(t *testing.T) {
	// 归一化器吐占位：genre:""、空串元素——都必须当缺失，不覆盖低优先级真值。
	snap := BuildSnapshot([]Candidate{
		{Source: "system_defaults", Structured: Structured{
			Genre: "修仙",
		}},
		{Source: "startup_prompt", Structured: Structured{
			Genre:            "",                 // 占位空串 → 不覆盖
			ForbiddenPhrases: []string{"", "  "}, // 全空 → 丢弃
		}},
	})
	if snap.Structured.Genre != "修仙" {
		t.Fatalf("空 genre 不应覆盖，期望 修仙，得到 %q", snap.Structured.Genre)
	}
	if len(snap.Structured.ForbiddenPhrases) != 0 {
		t.Fatalf("全空 forbidden_phrases 应被丢弃，得到 %v", snap.Structured.ForbiddenPhrases)
	}
}

func TestBuildSnapshot_PreferencesPrecedenceOrder(t *testing.T) {
	snap := BuildSnapshot([]Candidate{
		{Source: "global:g.md", Preferences: "全局偏好"},
		{Source: "project:p.md", Preferences: "项目偏好"},
	})
	gi := strings.Index(snap.Preferences, "全局偏好")
	pi := strings.Index(snap.Preferences, "项目偏好")
	if gi < 0 || pi < 0 || gi > pi {
		t.Fatalf("preferences 应按优先级低→高拼接（项目在后），得到:\n%s", snap.Preferences)
	}
	if !strings.Contains(snap.Preferences, "## [global:g.md]") {
		t.Fatalf("preferences 应带来源标题，得到:\n%s", snap.Preferences)
	}
}

func TestBuildSnapshot_FatigueWordsMergeByWord(t *testing.T) {
	snap := BuildSnapshot([]Candidate{
		{Source: "system_defaults", Structured: Structured{FatigueWords: map[string]int{"竟然": 1, "仿佛": 2}}},
		{Source: "project:p.md", Structured: Structured{FatigueWords: map[string]int{"仿佛": 5}}},
	})
	if snap.Structured.FatigueWords["竟然"] != 1 {
		t.Fatalf("竟然 应保留 defaults 阈值 1，得到 %d", snap.Structured.FatigueWords["竟然"])
	}
	if snap.Structured.FatigueWords["仿佛"] != 5 {
		t.Fatalf("仿佛 应被 project 覆盖为 5，得到 %d", snap.Structured.FatigueWords["仿佛"])
	}
}

func TestBuildSnapshot_DegradedPropagates(t *testing.T) {
	snap := BuildSnapshot([]Candidate{
		{Source: "system_defaults", Structured: Structured{FatigueWords: map[string]int{"竟然": 1}}},
		{Source: "project:bad.md", Preferences: "原文降级", Degraded: true},
	})
	if snap.Status != StatusDegraded {
		t.Fatalf("任一来源降级则 status=degraded，得到 %s", snap.Status)
	}
	// 降级来源仍以 raw preferences 进入，不阻断；其它来源 structured 照常。
	if len(snap.Structured.FatigueWords) == 0 {
		t.Fatalf("降级不应影响其它来源的 structured")
	}
	if !strings.Contains(snap.Preferences, "原文降级") {
		t.Fatalf("降级来源应作为 raw preferences 保留")
	}
}

func TestSystemDefaults_CombinedViEnBaseline(t *testing.T) {
	d := SystemDefaults().Structured
	if len(d.ForbiddenPhrases) != 10 {
		t.Fatalf("expected 10 default forbidden phrases, got %d: %+v", len(d.ForbiddenPhrases), d.ForbiddenPhrases)
	}
	if len(d.FatigueWords) != 29 {
		t.Fatalf("expected 29 default fatigue words, got %d: %+v", len(d.FatigueWords), d.FatigueWords)
	}
}

func TestMigrateSnapshot_V2ToV3PreservesUserRulesAndIsIdempotent(t *testing.T) {
	snap := Snapshot{
		Version: 2,
		Status:  StatusReady,
		Structured: Structured{
			Genre:            "trinh thám",
			ForbiddenChars:   []string{"—"},
			ForbiddenPhrases: []string{"某种程度上", "值得注意的是", "tự thêm cấm"},
			FatigueWords: map[string]int{
				"不禁":     1, // legacy default -> drop
				"仿佛":     5, // user overridden legacy limit (was 2) -> keep
				"chợt":   5, // user override on new default (default is 2) -> keep
				"cụm lạ": 3, // user added -> keep
			},
		},
		Preferences: "Custom user preferences",
		Sources:     []string{"system_defaults", "startup_prompt"},
	}

	if !MigrateSnapshot(&snap) {
		t.Fatal("expected v2 snapshot to migrate")
	}
	if snap.Version != SnapshotVersion {
		t.Fatalf("version=%d, want %d", snap.Version, SnapshotVersion)
	}
	if snap.Structured.Genre != "trinh thám" || snap.Preferences != "Custom user preferences" {
		t.Fatalf("genre/preferences lost: %+v", snap)
	}
	if len(snap.Structured.ForbiddenChars) != 1 || snap.Structured.ForbiddenChars[0] != "—" {
		t.Fatalf("forbidden_chars lost: %+v", snap.Structured.ForbiddenChars)
	}
	hasUserPhrase, hasLegacyPhrase, hasNewDefault := false, false, false
	for _, p := range snap.Structured.ForbiddenPhrases {
		if p == "tự thêm cấm" {
			hasUserPhrase = true
		}
		if p == "值得注意的是" || p == "某种程度上" {
			hasLegacyPhrase = true
		}
		if p == "không thể phủ nhận rằng" {
			hasNewDefault = true
		}
	}
	if !hasUserPhrase || hasLegacyPhrase || !hasNewDefault {
		t.Fatalf("unexpected forbidden_phrases after migration: %+v", snap.Structured.ForbiddenPhrases)
	}
	if _, exists := snap.Structured.FatigueWords["不禁"]; exists {
		t.Fatal("unchanged legacy default 不禁 should have been removed")
	}
	if snap.Structured.FatigueWords["仿佛"] != 5 {
		t.Fatalf("user-overridden 仿佛 should stay 5, got %d", snap.Structured.FatigueWords["仿佛"])
	}
	if snap.Structured.FatigueWords["chợt"] != 5 {
		t.Fatalf("user-overridden chợt should stay 5, got %d", snap.Structured.FatigueWords["chợt"])
	}
	if snap.Structured.FatigueWords["cụm lạ"] != 3 {
		t.Fatalf("user-added cụm lạ should stay 3, got %d", snap.Structured.FatigueWords["cụm lạ"])
	}
	if snap.Structured.FatigueWords["bất giác"] != 1 {
		t.Fatalf("new default bất giác should be added with limit 1, got %d", snap.Structured.FatigueWords["bất giác"])
	}

	// Second call must be a no-op.
	if MigrateSnapshot(&snap) {
		t.Fatal("expected second MigrateSnapshot call to return false")
	}
}
