package main

import (
	"regexp"
	"strings"
	"unicode"
)

// Cells that go into a sheet are words and numbers, never a formula.
//
// What is pasted, in any form (owner, 10 Dec 2026), was read off a screen: a
// web page, a mail, a file. A sheet works out a cell that begins with "=", "+", "-" or "@", and
// "=IMPORTDATA(...)" read off a page would send what is in the sheet
// somewhere else, with nobody having typed it. So such a cell is given the
// apostrophe that makes a sheet take it as words. A number keeps its sign.

// pastePlainNumber is a cell that is a plain number: "-12.5", "+3",
// "1,200.00", "45 %". A sheet reads it as the number it is, and it stays as
// it is.
var pastePlainNumber = regexp.MustCompile(`^[+-]?[0-9][0-9 .,']*%?$`)

// pasteBlank is what can stand before the first sign of a cell without a
// sheet minding it: blanks, line ends, and the signs nobody sees. A table
// handed over as HTML loses them, so " =1+1" there is "=1+1".
func pasteBlank(r rune) bool {
	return unicode.IsSpace(r) || unicode.IsControl(r) || unicode.Is(unicode.Cf, r)
}

// pasteSafeCell is a cell as it goes into a sheet.
func pasteSafeCell(cell string) string {
	seen := strings.TrimLeftFunc(cell, pasteBlank)
	if seen == "" {
		return cell
	}
	first, _ := firstRune(seen)
	switch first {
	case '=', '@', '\uff1d', '\uff20':
		return "'" + cell
	case '+', '-', '\uff0b', '\uff0d', '\u2212':
		if pastePlainNumber.MatchString(strings.TrimRightFunc(seen, pasteBlank)) {
			return cell
		}
		return "'" + cell
	}
	return cell
}

func firstRune(text string) (rune, bool) {
	for _, r := range text {
		return r, true
	}
	return 0, false
}

// pasteLineBreak is where a sheet starts a new row of words pasted as text.
var pasteLineBreak = regexp.MustCompile(`\r\n|\n|\r`)

// pasteListLine is a line of a list in a document: "- milk", "+ eggs". It
// calls nothing (no "(" and no "|"), so a sheet makes at most an error of
// it, never a request; past the first line it is left as it is.
func pasteListLine(line string) bool {
	seen := strings.TrimLeftFunc(line, pasteBlank)
	first, ok := firstRune(seen)
	if !ok || (first != '-' && first != '+') || !strings.HasPrefix(seen[len(string(first)):], " ") {
		return false
	}
	return !strings.ContainsAny(line, "(|")
}

// pasteSafeText is words alone as they go anywhere. A sheet makes a row of
// each line and a cell of each part between tabs, so each is guarded as a
// cell; a list's lines past the first are left as they are (pasteListLine).
// Words of one line are one cell.
func pasteSafeText(text string) string {
	if !strings.ContainsAny(text, "\t\r\n") {
		return pasteSafeCell(text)
	}
	var out strings.Builder
	line := 0
	guard := func(part string) {
		fields := strings.Split(part, "\t")
		for j, field := range fields {
			if j > 0 {
				out.WriteByte('\t')
			}
			if line > 0 && j == 0 && pasteListLine(field) {
				out.WriteString(field)
			} else {
				out.WriteString(pasteSafeCell(field))
			}
		}
		line++
	}
	from := 0
	for _, at := range pasteLineBreak.FindAllStringIndex(text, -1) {
		guard(text[from:at[0]])
		out.WriteString(text[at[0]:at[1]])
		from = at[1]
	}
	guard(text[from:])
	return out.String()
}

func pasteSafeRows(rows [][]string) [][]string {
	out := make([][]string, len(rows))
	for i, row := range rows {
		out[i] = make([]string, len(row))
		for j, cell := range row {
			out[i][j] = pasteSafeCell(cell)
		}
	}
	return out
}
