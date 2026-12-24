package models

import "testing"

func TestResolveDeepSeekFlashEstimatedPricingAlias(t *testing.T) {
	reg := NewModelRegistry()
	entry, ok, estimated := reg.ResolveWithMeta("deepseek-flash")
	if !ok || entry == nil {
		t.Fatal("expected deepseek-flash to resolve via estimated pricing alias")
	}
	if !estimated {
		t.Fatal("expected deepseek-flash resolution to be marked estimated")
	}
	if entry.InputCostPer1M <= 0 || entry.OutputCostPer1M <= 0 {
		t.Fatalf("expected non-zero pricing for deepseek-flash alias, got %+v", entry)
	}

	// Direct known model stays non-estimated.
	direct, ok, estimated := reg.ResolveWithMeta("deepseek-v4-flash")
	if !ok || direct == nil || estimated {
		t.Fatalf("expected deepseek-v4-flash direct non-estimated match, got ok=%v estimated=%v entry=%+v", ok, estimated, direct)
	}
}
