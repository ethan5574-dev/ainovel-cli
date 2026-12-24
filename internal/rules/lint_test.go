package rules

import (
	"strings"
	"testing"
)

func TestLint_CleanVietnameseText(t *testing.T) {
	text := "# Chương 1: Bụi của ngôi nhà không số\nCô mở sổ tay ra ghi chép.\nÁnh nắng sớm phủ lên trụ cổng."
	if vs := Lint(text); len(vs) != 0 {
		t.Errorf("clean Vietnamese text should pass: %+v", vs)
	}
}

func TestLint_CleanChineseAndJapaneseText(t *testing.T) {
	zh := "# 第一章 风起\n他迈步向前，夜色渐深，远处灯火通明。"
	if vs := Lint(zh); len(vs) != 0 {
		t.Errorf("Chinese text should not trigger han_fragments: %+v", vs)
	}
	ja := "# 第一章\n彼は静かに歩き出し、夜の街を見つめた。遠い光が揺れている。"
	if vs := Lint(ja); len(vs) != 0 {
		t.Errorf("Japanese text (>= 30%% Han) should not trigger han_fragments: %+v", vs)
	}
}

func TestLint_MarkdownResidue(t *testing.T) {
	text := "# Chương 1\nĐây là **điểm nhấn** quan trọng.\n## Tiểu mục\nNội dung."
	vs := Lint(text)
	bold := findViolation(vs, "markdown_residue", "**")
	if bold == nil || bold.Actual != 2 {
		t.Errorf("expected ** residue x2: %+v", vs)
	}
	heading := findViolation(vs, "markdown_residue", "#")
	if heading == nil || heading.Actual != 1 {
		t.Errorf("expected 1 heading beyond first line: %+v", vs)
	}
}

func TestLint_HanFragmentsInVietnameseProse(t *testing.T) {
	text := "# Chương 1\nHắn bỗng nói 不知道 rồi lại ghi 秘密 và lẩm bẩm 不知道 thêm lần nữa trong đêm."
	vs := Lint(text)
	var v *Violation
	for i := range vs {
		if vs[i].Rule == "han_fragments" {
			v = &vs[i]
			break
		}
	}
	if v == nil {
		t.Fatalf("expected han_fragments violation: %+v", vs)
	}
	if v.Actual != 3 {
		t.Errorf("total count: got %v want 3", v.Actual)
	}
	if !strings.Contains(v.Target, "不知道") || !strings.Contains(v.Target, "秘密") {
		t.Errorf("examples should be distinct: %q", v.Target)
	}
	if v.Severity != SeverityWarning {
		t.Errorf("severity: %v", v.Severity)
	}
}
