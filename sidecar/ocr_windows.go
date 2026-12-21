//go:build windows

package main

import (
	"bytes"
	_ "embed"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

//go:embed ocr_windows.ps1
var winOCRScript string

// platformOCR runs Windows.Media.Ocr via a PowerShell script.
//
// PowerShell startup adds ~300-500ms per call. With a 7s capture cadence
// that's fine; for tighter loops port this to direct WinRT COM calls via
// go-ole following the pattern in uia_windows.go.
func platformOCR(imagePath string) (OCRResult, error) {
	start := time.Now()

	scriptFile := filepath.Join(os.TempDir(), fmt.Sprintf("jarvis-ocr-%d.ps1", start.UnixNano()))
	if err := os.WriteFile(scriptFile, []byte(winOCRScript), 0644); err != nil {
		return OCRResult{}, fmt.Errorf("write ocr script: %w", err)
	}
	defer os.Remove(scriptFile)

	cmd := exec.Command(
		"powershell",
		"-NoProfile", "-NonInteractive",
		"-ExecutionPolicy", "Bypass",
		"-File", scriptFile,
		"-Path", imagePath,
	)
	// Runs on every awareness OCR pass; without this it pops a console window
	// each time on the GUI-subsystem build.
	hideSubprocessWindow(cmd)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			msg = err.Error()
		}
		return OCRResult{}, fmt.Errorf("powershell ocr: %s", msg)
	}

	// The script prints the text's UTF-8 bytes as base64 (ocr_common.go says
	// why). Never log the raw output: it is the user's screen contents.
	text, err := decodeWindowsOCROutput(stdout.Bytes())
	if err != nil {
		// Surface stderr too — strict-mode failures may print there even on exit 0.
		if details := strings.TrimSpace(stderr.String()); details != "" {
			return OCRResult{}, fmt.Errorf("%w (%s)", err, details)
		}
		return OCRResult{}, err
	}

	return OCRResult{
		Text:       text,
		DurationMs: time.Since(start).Milliseconds(),
	}, nil
}

func checkOCR() string {
	if _, err := exec.LookPath("powershell"); err != nil {
		return "powershell not found"
	}
	return ""
}
