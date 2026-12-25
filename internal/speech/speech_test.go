package speech

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// fakePython answers like worker.py: "bad" fails one request, "crash" ends the process.
const fakePython = `#!/bin/sh
echo start >> "$(dirname "$0")/starts"
echo '{"error":""}'
while read -r line; do
  case "$line" in
    *'"text":"crash"'*) echo "out of memory" >&2; exit 1 ;;
    *'"text":"bad"'*) echo '{"error":"cannot read this"}' ;;
    *) out=$(printf '%s' "$line" | sed 's/.*"out":"\([^"]*\)".*/\1/'); echo mp3 > "$out"; echo '{"error":""}' ;;
  esac
done
`

func fakeEngine(t *testing.T) (*Engine, func() int) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("the fake engine is a shell script")
	}
	e := New(t.TempDir())
	if err := os.MkdirAll(filepath.Dir(e.python()), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(e.python(), []byte(fakePython), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(e.readyFile(), []byte(enginePackage), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		e.workerMu.Lock()
		defer e.workerMu.Unlock()
		e.stopWorker()
	})
	return e, func() int {
		data, _ := os.ReadFile(filepath.Join(filepath.Dir(e.python()), "starts"))
		return strings.Count(string(data), "start")
	}
}

func TestSpeakReusesFilesAndRecovers(t *testing.T) {
	e, starts := fakeEngine(t)
	ctx, cache := context.Background(), filepath.Join(t.TempDir(), "audio")

	first, err := e.Speak(ctx, cache, "Xin chào")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.Speak(ctx, cache, "bad"); err == nil || !strings.Contains(err.Error(), "cannot read this") {
		t.Fatalf("bad text err = %v", err)
	}
	if _, err := e.Speak(ctx, cache, "Tạm biệt"); err != nil || starts() != 1 {
		t.Fatalf("a refused text must not restart the engine: err %v, starts %d", err, starts())
	}
	if _, err := e.Speak(ctx, cache, "crash"); err == nil || !strings.Contains(err.Error(), "out of memory") {
		t.Fatalf("crash err = %v", err)
	}
	if again, err := e.Speak(ctx, cache, "Xin chào"); err != nil || again != first || starts() != 1 {
		t.Fatalf("known text must come from its file: %q, err %v, starts %d", again, err, starts())
	}
	if _, err := e.Speak(ctx, cache, "Câu mới"); err != nil || starts() != 2 {
		t.Fatalf("after a crash the engine must start again: err %v, starts %d", err, starts())
	}
	files, _ := os.ReadDir(cache)
	if len(files) != 3 {
		t.Fatalf("cache holds %d files, want the 3 texts that were read", len(files))
	}
}

func TestSpeakSkipsTextNobodyWaitsFor(t *testing.T) {
	e, starts := fakeEngine(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := e.Speak(ctx, t.TempDir(), "Xin chào"); !errors.Is(err, context.Canceled) || starts() != 0 {
		t.Fatalf("err = %v, starts %d", err, starts())
	}
}

func TestSpeakNeedsInstallation(t *testing.T) {
	e := New(t.TempDir())
	if _, err := e.Speak(context.Background(), t.TempDir(), "Xin chào"); !errors.Is(err, ErrNotInstalled) {
		t.Fatalf("err = %v", err)
	}
	if e.Status().Installed {
		t.Fatal("an empty folder counts as installed")
	}
}

func TestInstallWithoutPythonKeepsExistingFiles(t *testing.T) {
	e, _ := fakeEngine(t)
	t.Setenv("PATH", t.TempDir())
	if err := e.install(); !errors.Is(err, ErrNoPython) {
		t.Fatalf("err = %v", err)
	}
	if !e.Status().Installed {
		t.Fatal("a failed install removed the working one")
	}
	if err := os.Remove(e.python()); err != nil {
		t.Fatal(err)
	}
	if e.Status().Installed {
		t.Fatal("reported as installed although the software is gone")
	}
}
