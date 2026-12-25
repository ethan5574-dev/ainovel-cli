// Package speech reads text aloud with VieNeu-TTS, which runs on this machine. The engine is a
// Python package, so it lives in its own folder and is driven through a small worker process.
package speech

import (
	"bufio"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

const (
	enginePackage = "vieneu==3.9.1"
	voice         = "Ngọc Linh"      // female, Northern
	idleTimeout   = 10 * time.Minute // the loaded model holds about 1.6 GB of memory
)

var (
	ErrNotInstalled = errors.New("the reading voice is not installed")
	ErrNoPython     = errors.New("installing the reading voice needs uv or Python 3.10+")
)

//go:embed worker.py
var workerSource []byte

// Step names the part of the installation that is running.
type Step string

const (
	StepPackages Step = "packages"
	StepVoices   Step = "voices"
)

type Status struct {
	Installed bool   `json:"installed"`
	Step      Step   `json:"step,omitempty"` // set while installing
	Error     string `json:"error,omitempty"`
	NoPython  bool   `json:"noPython,omitempty"`
}

type Engine struct {
	dir string

	statusMu   sync.Mutex
	step       Step
	installErr error

	workerMu sync.Mutex // one text at a time: the model already uses every core
	worker   *worker
	idle     *time.Timer
}

// New uses dir for the Python environment and the voice files. Nothing starts until needed.
func New(dir string) *Engine { return &Engine{dir: dir} }

func (e *Engine) readyFile() string { return filepath.Join(e.dir, "ready") }

func (e *Engine) installed() bool {
	version, err := os.ReadFile(e.readyFile())
	if err != nil || string(version) != enginePackage {
		return false
	}
	_, err = os.Stat(e.python())
	return err == nil
}

func (e *Engine) Status() Status {
	e.statusMu.Lock()
	defer e.statusMu.Unlock()
	st := Status{Installed: e.installed(), Step: e.step}
	if e.installErr != nil {
		st.Error = e.installErr.Error()
		st.NoPython = errors.Is(e.installErr, ErrNoPython)
	}
	return st
}

// Install downloads the engine and its voices in the background; Status reports progress.
func (e *Engine) Install() {
	e.statusMu.Lock()
	defer e.statusMu.Unlock()
	if e.step != "" || e.installed() {
		return
	}
	e.step, e.installErr = StepPackages, nil
	go func() {
		err := e.install()
		e.statusMu.Lock()
		e.step, e.installErr = "", err
		e.statusMu.Unlock()
	}()
}

func (e *Engine) install() error {
	if err := os.MkdirAll(e.dir, 0o755); err != nil {
		return err
	}
	venv := filepath.Join(e.dir, "venv")
	var steps [][]string
	if uv, err := exec.LookPath("uv"); err == nil {
		steps = [][]string{
			{uv, "venv", "--python", "3.11", venv},
			{uv, "pip", "install", "--python", e.python(), enginePackage},
		}
	} else if py, err := systemPython(); err == nil {
		steps = [][]string{
			{py, "-m", "venv", venv},
			{e.python(), "-m", "pip", "install", enginePackage},
		}
	} else {
		return ErrNoPython
	}
	if err := os.RemoveAll(venv); err != nil { // left over from an older or broken install
		return err
	}
	for _, args := range steps {
		if out, err := exec.Command(args[0], args[1:]...).CombinedOutput(); err != nil {
			return fmt.Errorf("install the reading voice: %w: %s", err, lastLines(string(out)))
		}
	}

	e.statusMu.Lock()
	e.step = StepVoices
	e.statusMu.Unlock()
	// The first start downloads the voice files, and reading one word proves they work.
	e.workerMu.Lock()
	defer e.workerMu.Unlock()
	e.stopWorker()
	w, err := e.startWorker(true)
	if err != nil {
		return err
	}
	defer w.stop()
	sample := filepath.Join(e.dir, "sample.mp3")
	defer os.Remove(sample)
	if err := w.speak("Xin chào.", sample); err != nil {
		return err
	}
	return os.WriteFile(e.readyFile(), []byte(enginePackage), 0o644)
}

func systemPython() (string, error) {
	for _, name := range []string{"python3", "python"} {
		py, err := exec.LookPath(name)
		if err == nil && exec.Command(py, "-c", "import sys; sys.exit(sys.version_info < (3, 10))").Run() == nil {
			return py, nil
		}
	}
	return "", ErrNoPython
}

func (e *Engine) python() string {
	if runtime.GOOS == "windows" {
		return filepath.Join(e.dir, "venv", "Scripts", "python.exe")
	}
	return filepath.Join(e.dir, "venv", "bin", "python")
}

// Speak returns an MP3 file with text read aloud. Files are kept in cacheDir and named after
// their content, so only text that changed is ever read again.
func (e *Engine) Speak(ctx context.Context, cacheDir, text string) (string, error) {
	sum := sha256.Sum256([]byte(enginePackage + "\x00" + voice + "\x00" + text))
	path := filepath.Join(cacheDir, hex.EncodeToString(sum[:16])+".mp3")
	if _, err := os.Stat(path); err == nil {
		return path, nil
	}
	if !e.installed() {
		return "", ErrNotInstalled
	}
	e.workerMu.Lock()
	defer e.workerMu.Unlock()
	if err := ctx.Err(); err != nil {
		return "", err // the listener moved on while this waited its turn
	}
	if _, err := os.Stat(path); err == nil {
		return path, nil // the same text was read while this waited
	}
	if err := os.MkdirAll(cacheDir, 0o755); err != nil {
		return "", err
	}
	if e.worker == nil {
		w, err := e.startWorker(false)
		if err != nil {
			return "", err
		}
		e.worker = w
	}
	if e.idle != nil {
		e.idle.Stop()
	}
	e.idle = time.AfterFunc(idleTimeout, func() {
		e.workerMu.Lock()
		defer e.workerMu.Unlock()
		e.stopWorker()
	})
	partial := path + ".part"
	defer os.Remove(partial)
	if err := e.worker.speak(text, partial); err != nil {
		if e.worker.broken {
			e.stopWorker()
		}
		return "", err
	}
	return path, os.Rename(partial, path)
}

func (e *Engine) stopWorker() {
	if e.worker != nil {
		e.worker.stop()
		e.worker = nil
	}
}

type worker struct {
	cmd     *exec.Cmd
	stdin   io.WriteCloser
	answers *bufio.Reader
	logPath string
	broken  bool
}

func (e *Engine) startWorker(download bool) (*worker, error) {
	script := filepath.Join(e.dir, "worker.py")
	if err := os.WriteFile(script, workerSource, 0o644); err != nil {
		return nil, err
	}
	w := &worker{logPath: filepath.Join(e.dir, "worker.log")}
	log, err := os.Create(w.logPath)
	if err != nil {
		return nil, err
	}
	defer log.Close()
	w.cmd = exec.Command(e.python(), script)
	w.cmd.Stderr = log
	w.cmd.Env = append(os.Environ(), "HF_HOME="+filepath.Join(e.dir, "voices"),
		"HF_HUB_DISABLE_TELEMETRY=1", "GRADIO_ANALYTICS_ENABLED=False", "PYTHONUTF8=1")
	if !download {
		w.cmd.Env = append(w.cmd.Env, "HF_HUB_OFFLINE=1")
	}
	if w.stdin, err = w.cmd.StdinPipe(); err != nil {
		return nil, err
	}
	stdout, err := w.cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	w.answers = bufio.NewReader(stdout)
	if err := w.cmd.Start(); err != nil {
		return nil, fmt.Errorf("start the reading voice: %w", err)
	}
	if err := w.answer(); err != nil {
		w.stop()
		return nil, fmt.Errorf("start the reading voice: %w", err)
	}
	return w, nil
}

func (w *worker) speak(text, out string) error {
	request, err := json.Marshal(map[string]string{"text": text, "voice": voice, "out": out})
	if err != nil {
		return err
	}
	if _, err := w.stdin.Write(append(request, '\n')); err != nil {
		w.broken = true
		return fmt.Errorf("the reading voice stopped: %w", err)
	}
	return w.answer()
}

func (w *worker) answer() error {
	line, err := w.answers.ReadBytes('\n')
	if err != nil {
		w.broken = true
		log, _ := os.ReadFile(w.logPath)
		return fmt.Errorf("the reading voice stopped unexpectedly: %s", lastLines(string(log)))
	}
	var reply struct{ Error string }
	if err := json.Unmarshal(line, &reply); err != nil {
		w.broken = true
		return fmt.Errorf("unexpected answer from the reading voice: %w", err)
	}
	if reply.Error != "" {
		return errors.New(reply.Error)
	}
	return nil
}

func (w *worker) stop() {
	_ = w.stdin.Close()
	_ = w.cmd.Process.Kill()
	_ = w.cmd.Wait()
}

func lastLines(text string) string {
	lines := strings.Split(strings.TrimSpace(text), "\n")
	return strings.Join(lines[max(0, len(lines)-3):], "\n")
}
