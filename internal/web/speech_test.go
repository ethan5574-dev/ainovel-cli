package web

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/voocel/ainovel-cli/internal/speech"
)

func TestSpeechEndpoints(t *testing.T) {
	server, h, root := newLibraryServer(t)
	server.speech = speech.New(t.TempDir())

	if rec := libraryCall(t, h, http.MethodPost, "/api/speech", `{"text":" "}`, ""); !strings.Contains(rec.Body.String(), "text_required") {
		t.Fatalf("empty text = %d: %s", rec.Code, rec.Body.String())
	}
	if rec := libraryCall(t, h, http.MethodPost, "/api/speech", `{"text":"Xin chào"}`, ""); !strings.Contains(rec.Body.String(), "speech_not_installed") {
		t.Fatalf("not installed = %d: %s", rec.Code, rec.Body.String())
	}

	name := strings.Repeat("a", 32) + ".mp3"
	dir := filepath.Join(root, "novel", "audio")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, name), []byte("mp3"), 0o644); err != nil {
		t.Fatal(err)
	}
	if rec := libraryCall(t, h, http.MethodGet, "/api/speech/"+name, "", ""); rec.Code != http.StatusOK || rec.Body.String() != "mp3" {
		t.Fatalf("audio file = %d: %s", rec.Code, rec.Body.String())
	}
	if rec := libraryCall(t, h, http.MethodGet, "/api/speech/..%2Fchapters%2F01.md", "", ""); rec.Code != http.StatusNotFound {
		t.Fatalf("path outside the audio folder = %d", rec.Code)
	}
}
