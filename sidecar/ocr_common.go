package main

import (
	"bytes"
	"encoding/base64"
	"fmt"
	"strings"
)

// sanitizeOCRJSON makes OCR-engine JSON safe to decode. OCR output regularly
// contains raw control characters (e.g. BEL 0x07) inside string values, which
// are illegal in JSON — and some producers (notably Windows PowerShell 5.1's
// ConvertTo-Json) fail to escape them. Replacing every raw control byte
// (0x00–0x1F) with a space yields valid JSON without dropping word boundaries;
// legitimately escaped sequences ("\n" = backslash + 'n') are left untouched.
func sanitizeOCRJSON(b []byte) []byte {
	out := bytes.Clone(b)
	for i, c := range out {
		if c < 0x20 {
			out[i] = ' '
		}
	}
	return out
}

// decodeWindowsOCROutput reads what ocr_windows.ps1 prints: the UTF-8 bytes
// of the recognized text as base64. Windows PowerShell 5.1 writes a redirected
// stdout in the console's code page, so text printed as itself (it used to be
// JSON) lost every character outside that page, and curly quotes came out as
// plain ones that ended the JSON string early; base64 is ASCII in every code
// page. Never log the output: it is the user's screen contents.
func decodeWindowsOCROutput(stdout []byte) (string, error) {
	raw, err := base64.StdEncoding.DecodeString(string(bytes.TrimSpace(stdout)))
	if err != nil {
		return "", fmt.Errorf("decode ocr output: not base64 (%d bytes)", len(stdout))
	}
	return strings.ToValidUTF8(string(raw), "�"), nil
}
