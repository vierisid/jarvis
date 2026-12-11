package main

import (
	"encoding/base64"
	"os"
	"strings"
	"testing"
)

// Windows PowerShell 5.1 writes a redirected stdout in the console's code
// page, not UTF-8. The OCR script used to print the text as JSON, so a
// character outside that code page came back as U+FFFD, and a curly quote
// was "best fit" to a plain one that closed the JSON string early: "decode ocr
// output: invalid character '(' after object key:value pair" on about one
// capture in three in the Windows test of 11 Dec 2026, each an empty OCR text.
// The script now prints the UTF-8 bytes of the text as base64, which is ASCII
// in every code page.
func TestWindowsOCRScriptPrintsTheTextAsBase64OfUTF8(t *testing.T) {
	src, err := os.ReadFile("ocr_windows.ps1")
	if err != nil {
		t.Fatal(err)
	}
	script := string(src)
	if !strings.Contains(script, "[Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($text))") {
		t.Error("ocr_windows.ps1 does not print the text as base64 of its UTF-8 bytes")
	}
	if strings.Contains(script, "ConvertTo-Json") {
		t.Error("ocr_windows.ps1 still prints JSON, whose text goes through the console code page")
	}
}

// OcrResult.Text joins the recognized lines with spaces, so on Windows the
// whole screen came to the brain as one line (every capture of the Windows
// test of 11 Dec 2026 had no newline). The brain reads it by lines, as the
// macOS helper and tesseract give it: which line an error is on, which lines
// are Jarvis's own log. The script joins the lines with newlines too.
func TestWindowsOCRScriptKeepsTheLines(t *testing.T) {
	src, err := os.ReadFile("ocr_windows.ps1")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(src), "$text = (@($result.Lines | ForEach-Object { $_.Text }) -join \"`n\")") {
		t.Error("ocr_windows.ps1 does not join the recognized lines with newlines")
	}
}

func TestDecodeWindowsOCROutputKeepsEveryCharacter(t *testing.T) {
	text := "He said “hi” (twice) — perchè ✓ \U0001F600 {\"a\": 1}\nline two"
	out := []byte("\r\n" + base64.StdEncoding.EncodeToString([]byte(text)) + "\r\n")
	got, err := decodeWindowsOCROutput(out)
	if err != nil {
		t.Fatalf("decode: %v", err)
	}
	if got != text {
		t.Errorf("decoded %q, want %q", got, text)
	}

	if got, err := decodeWindowsOCROutput([]byte("\r\n")); err != nil || got != "" {
		t.Errorf("no text on the screen: %q, %v; want empty and no error", got, err)
	}
	if _, err := decodeWindowsOCROutput([]byte("WARNING: something else (on stdout)")); err == nil {
		t.Error("output that is not base64 decoded without an error")
	}
}
