package worker

import (
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
)

// fakeLLM is an OpenAI-compatible endpoint that plays every role of the engine just well enough
// to plan a four-chapter book, write it, review it and act on feedback. Each request costs
// 100 input and 100 output tokens.
type fakeLLM struct {
	drafts atomic.Int32
	down   atomic.Bool // answer 402, like a provider that ran out of credit
	broken atomic.Bool // answer decisions with something that is not one
	calls  atomic.Int32
}

type fakeCall struct {
	name string
	args any
}

type fakeMessage struct {
	Role    string          `json:"role"`
	Content json.RawMessage `json:"content"`
}

var (
	fakeChapterRe     = regexp.MustCompile(`(?:Write|Rewrite|Polish) chapter (\d+)`)
	fakeFeedbackRe    = regexp.MustCompile(`Sửa chương (\d+)`)
	fakeFingerprintRe = regexp.MustCompile(`fingerprint\W+([0-9a-f:A-Zsha]{16,})`)
	fakeReviewRe      = regexp.MustCompile(`scope=(\w+)\D+chapter=(\d+)`)
)

func (f *fakeLLM) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.calls.Add(1)
	if f.down.Load() {
		http.Error(w, `{"error":{"message":"Insufficient Balance"}}`, http.StatusPaymentRequired)
		return
	}
	var req struct {
		Stream   bool          `json:"stream"`
		Messages []fakeMessage `json:"messages"`
		Tools    []struct {
			Function struct {
				Name string `json:"name"`
			} `json:"function"`
		} `json:"tools"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	tools := map[string]bool{}
	for _, t := range req.Tools {
		tools[t.Function.Name] = true
	}
	var user, all strings.Builder
	results := 0
	for _, m := range req.Messages {
		text := fakeText(m.Content)
		all.WriteString(text)
		switch m.Role {
		case "user":
			user.WriteString(text)
		case "tool":
			results++
		}
	}
	var text string
	var call *fakeCall
	switch {
	case tools["commit_chapter"]:
		call = f.write(user.String(), results)
	case tools["save_review"]:
		text, call = fakeReview(user.String(), results)
	case tools["save_foundation"]:
		text, call = fakePlan(all.String(), results)
	default:
		text = "{}"
		if !f.broken.Load() {
			text = fakeDecision(user.String())
		}
	}
	fakeRespond(w, req.Stream, text, call, fmt.Sprintf("call_%d", f.calls.Load()))
}

func (f *fakeLLM) write(task string, results int) *fakeCall {
	chapter := fakeInt(fakeChapterRe, task)
	title := fmt.Sprintf("Phố đêm %d", chapter)
	switch results {
	case 0:
		return &fakeCall{"plan_chapter", map[string]any{"chapter": chapter, "title": title, "goal": "tìm manh mối", "conflict": "nhân chứng né tránh", "hook": "một cuộc gọi lạ"}}
	case 1:
		paragraph := fmt.Sprintf("Bản nháp số %d của chương %d. Lệ đi dọc con phố vắng, nghe tiếng mưa gõ lên mái tôn và nghĩ về người đã mất tích.", f.drafts.Add(1), chapter)
		return &fakeCall{"draft_chapter", map[string]any{"chapter": chapter, "mode": "write", "content": strings.Repeat(paragraph+"\n\n", 12)}}
	case 2:
		return &fakeCall{"check_consistency", map[string]any{"chapter": chapter}}
	}
	facts := fakeFacts(title)
	facts["chapter"], facts["feedback"] = chapter, nil
	return &fakeCall{"commit_chapter", facts}
}

func fakeFacts(title string) map[string]any {
	return map[string]any{
		"title": title, "summary": "Lệ lần theo manh mối.", "characters": []string{"Lệ"}, "key_events": []string{"Lệ gặp nhân chứng"},
		"timeline_events": []any{}, "foreshadow_updates": []any{}, "relationship_changes": []any{}, "state_changes": []any{}, "cast_intros": []any{},
		"hook_type": "crisis", "dominant_strand": "quest",
	}
}

func fakeReview(task string, results int) (string, *fakeCall) {
	if strings.Contains(task, "Recheck") {
		return "", &fakeCall{"save_review_check", map[string]any{"chapter": fakeInt(regexp.MustCompile(`chapter=(\d+)`), task), "scope": "chapter", "summary": "Đã sửa đúng.", "unresolved_issues": []any{}}}
	}
	if results > 0 {
		return "Xong.", nil
	}
	scope, chapter, verdict, score := "global", 0, "accept", 86
	issues := []any{}
	if n := fakeInt(fakeFeedbackRe, task); n > 0 {
		scope, chapter, verdict, score = "chapter", n, "rewrite", 55
		issues = append(issues, map[string]any{
			"type": "aesthetic", "severity": "error", "description": "Theo góp ý của tác giả", "evidence": "Lệ đi dọc con phố vắng",
			"suggestion": "Viết lại theo góp ý", "chapters": []int{n}, "requires_change": true,
		})
	} else if m := fakeReviewRe.FindStringSubmatch(task); m != nil {
		scope = m[1]
		chapter, _ = strconv.Atoi(m[2])
	}
	dims := []any{}
	for _, d := range []string{"consistency", "character", "pacing", "continuity", "foreshadow", "hook", "aesthetic"} {
		s := 86
		if d == "aesthetic" {
			s = score
		}
		dims = append(dims, map[string]any{"dimension": d, "score": s, "comment": "Trích: “Lệ đi dọc con phố vắng”"})
	}
	return "", &fakeCall{"save_review", map[string]any{
		"chapter": chapter, "scope": scope, "dimensions": dims, "issues": issues,
		"contract_status": nil, "contract_misses": []string{}, "contract_notes": nil, "verdict": verdict, "summary": "Nhận xét của biên tập viên.",
	}}
}

func fakePlan(all string, results int) (string, *fakeCall) {
	foundation := func(kind string, content any) *fakeCall {
		return &fakeCall{"save_foundation", map[string]any{"type": kind, "content": content, "scale": "short"}}
	}
	switch results {
	case 0:
		return "", &fakeCall{"save_book", map[string]any{"title": "Mưa trên phố cũ", "synopsis": "Một nữ điều tra viên tìm người mất tích."}}
	case 1:
		return "", foundation("premise", "# Mưa trên phố cũ\n\n## Tiền đề\n\nLệ tìm người mất tích trong khu phố cũ.")
	case 2:
		outline := []any{}
		for i := 1; i <= 4; i++ {
			outline = append(outline, map[string]any{"chapter": i, "title": fmt.Sprintf("Phố đêm %d", i), "core_event": "Lệ tìm thêm một manh mối", "hook": "cuộc gọi lạ", "scenes": []string{"phố vắng"}})
		}
		return "", foundation("outline", outline)
	case 3:
		return "", foundation("characters", []any{map[string]any{"name": "Lệ", "role": "nhân vật chính", "description": "Nữ điều tra viên.", "arc": "tin người hơn", "traits": []string{"kiên nhẫn"}, "tier": "core"}})
	case 4:
		return "", foundation("world_rules", []any{map[string]any{"category": "society", "rule": "Khu phố sắp giải tỏa", "boundary": "Không có phép thuật"}})
	case 5:
		return "", &fakeCall{"novel_context", map[string]any{}}
	case 6:
		if m := fakeFingerprintRe.FindAllStringSubmatch(all, -1); m != nil {
			return "", &fakeCall{"audit_foundation", map[string]any{"fingerprint": m[len(m)-1][1], "ready": true, "summary": "Nhất quán.", "issues": []any{}}}
		}
	}
	return "Xong.", nil
}

// fakeDecision answers the calls that carry no tools: arbiter decisions and edit analysis.
func fakeDecision(payload string) string {
	if i := strings.Index(payload, `"recent_decisions"`); i >= 0 {
		payload = payload[:i] // earlier feedback
	}
	decision := map[string]any{"answer": nil, "rules": nil, "hold": nil, "reopen": nil, "dispatch": nil, "reason": "Theo lời tác giả."}
	switch {
	case strings.Contains(payload, `"revised_content"`):
		title := "Chương đã sửa"
		if m := regexp.MustCompile(`"revised_content":"# Chương \d+: ([^\\"]+)`).FindStringSubmatch(payload); m != nil {
			title = m[1]
		}
		return fakeJSON(map[string]any{
			"change_summary": "Tác giả sửa lời văn.", "story_changed": false, "facts": fakeFacts(title),
			"style_delta": map[string]any{"prose": []any{}, "dialogue": []any{}, "taboos": []any{}}, "outline_impact": nil, "downstream_issues": []any{},
		})
	case strings.Contains(payload, `"requirement"`):
		return fakeJSON(map[string]any{"planner": "architect_short", "task": "Lập kế hoạch truyện bốn chương.", "reason": "Truyện ngắn."})
	case !strings.Contains(payload, `"intervention"`): // the writing rules in the prompt
		return fakeJSON(map[string]any{"structured": map[string]any{"genre": "", "forbidden_chars": []any{}, "forbidden_phrases": []any{}, "fatigue_words": []any{}}, "preferences": "", "uncertain": []any{}})
	case strings.Contains(payload, "viết tới chương 4"):
		decision["hold"] = map[string]any{"cancel": false, "after": "chapter", "target_chapter": 4, "reason": "viết tới chương 4"}
	case fakeInt(fakeFeedbackRe, payload) > 0 && regexp.MustCompile(`"phase":\s*"complete"`).MatchString(payload):
		decision["reopen"] = map[string]any{"chapters": []int{fakeInt(fakeFeedbackRe, payload)}, "reason": "Tác giả nhờ sửa."}
	case fakeInt(fakeFeedbackRe, payload) > 0 && !strings.Contains(payload, "không rõ"):
		decision["dispatch"] = map[string]any{"agent": "editor", "task": "Đưa chương vào hàng đợi viết lại."}
	default:
		decision["answer"] = "Bạn muốn sửa đoạn nào?"
	}
	return fakeJSON(decision)
}

func fakeRespond(w http.ResponseWriter, stream bool, text string, call *fakeCall, callID string) {
	message := map[string]any{"role": "assistant", "content": text}
	finish := "stop"
	if call != nil {
		finish = "tool_calls"
		message["tool_calls"] = []any{map[string]any{
			"index": 0, "id": callID, "type": "function", "function": map[string]any{"name": call.name, "arguments": fakeJSON(call.args)},
		}}
	}
	usage := map[string]any{"prompt_tokens": 100, "completion_tokens": 100, "total_tokens": 200}
	if !stream {
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, fakeJSON(map[string]any{"id": "x", "object": "chat.completion", "model": "fake-model", "usage": usage,
			"choices": []any{map[string]any{"index": 0, "message": message, "finish_reason": finish}}}))
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	chunk := map[string]any{"id": "x", "object": "chat.completion.chunk", "model": "fake-model"}
	for _, choice := range []map[string]any{
		{"index": 0, "delta": message, "finish_reason": nil},
		{"index": 0, "delta": map[string]any{}, "finish_reason": finish},
	} {
		chunk["choices"] = []any{choice}
		fmt.Fprintf(w, "data: %s\n\n", fakeJSON(chunk))
	}
	chunk["choices"], chunk["usage"] = []any{}, usage
	fmt.Fprintf(w, "data: %s\n\ndata: [DONE]\n\n", fakeJSON(chunk))
}

func fakeText(raw json.RawMessage) string {
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s
	}
	var parts []struct {
		Text string `json:"text"`
	}
	_ = json.Unmarshal(raw, &parts)
	var b strings.Builder
	for _, p := range parts {
		b.WriteString(p.Text)
	}
	return b.String()
}

func fakeInt(re *regexp.Regexp, s string) int {
	m := re.FindAllStringSubmatch(s, -1)
	if m == nil {
		return 0
	}
	n, _ := strconv.Atoi(m[len(m)-1][1])
	return n
}

func fakeJSON(v any) string {
	data, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return string(data)
}
