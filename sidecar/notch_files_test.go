package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func notchFilesWrite(t *testing.T, dir, name string, age time.Duration) {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, []byte("SECRET CONTENT that must never be told"), 0o600); err != nil {
		t.Fatal(err)
	}
	when := time.Now().Add(-age)
	if err := os.Chtimes(path, when, when); err != nil {
		t.Fatal(err)
	}
}

func TestNotchFilesTellsNamesKindsAndCountsAndNothingOfWhatIsInAFile(t *testing.T) {
	dir := t.TempDir()
	notchFilesWrite(t, dir, "Budget Q4.xlsx", 2*time.Hour)
	notchFilesWrite(t, dir, "Pitch.pptx", time.Hour)
	notchFilesWrite(t, dir, "notes.txt", 3*time.Hour)
	notchFilesWrite(t, dir, "Chrome.lnk", time.Minute)
	notchFilesWrite(t, dir, "desktop.ini", time.Minute)
	notchFilesWrite(t, dir, "~$Budget Q4.xlsx", time.Minute)
	notchFilesWrite(t, dir, ".hidden", time.Minute)
	if err := os.Mkdir(filepath.Join(dir, "Clients"), 0o700); err != nil {
		t.Fatal(err)
	}
	// What is inside a folder is not looked at.
	notchFilesWrite(t, filepath.Join(dir, "Clients"), "inside.pdf", time.Minute)

	got := notchFilesIn("desktop", dir, nil)
	if !got.Reached || got.Files != 3 || got.Folders != 1 || got.Shortcuts != 1 {
		t.Fatalf("counts: reached %v, files %d, folders %d, shortcuts %d", got.Reached, got.Files, got.Folders, got.Shortcuts)
	}
	if got.Kinds["sheet"] != 1 || got.Kinds["slides"] != 1 || got.Kinds["document"] != 1 || got.Kinds["pdf"] != 0 {
		t.Fatalf("kinds: %v", got.Kinds)
	}
	// The newest first; a shortcut, and what the system keeps for itself, are never named.
	var names []string
	for _, seen := range got.Recent {
		names = append(names, seen.Name)
		if seen.Changed == 0 {
			t.Fatalf("%q has no date", seen.Name)
		}
	}
	want := []string{"Clients", "Pitch.pptx", "Budget Q4.xlsx", "notes.txt"}
	if len(names) != len(want) {
		t.Fatalf("named %v, want %v", names, want)
	}
	for i := range want {
		if names[i] != want[i] {
			t.Fatalf("named %v, want %v", names, want)
		}
	}
}

func TestNotchFilesNamesOnlyTheNewestFew(t *testing.T) {
	dir := t.TempDir()
	for i := 0; i < notchFilesNamed+4; i++ {
		notchFilesWrite(t, dir, string(rune('a'+i))+".pdf", time.Duration(i)*time.Minute)
	}
	got := notchFilesIn("documents", dir, nil)
	if got.Files != notchFilesNamed+4 || len(got.Recent) != notchFilesNamed || got.Recent[0].Name != "a.pdf" {
		t.Fatalf("files %d, named %d, first %q", got.Files, len(got.Recent), got.Recent[0].Name)
	}
}

func TestNotchFilesAFolderThatIsNotThereIsNotReachedAndNothingBreaks(t *testing.T) {
	got := notchFilesIn("desktop", filepath.Join(t.TempDir(), "no such folder"), nil)
	if got.Reached || got.Files != 0 || got.Recent == nil || got.Kinds == nil {
		t.Fatalf("got %+v", got)
	}
}

func TestNotchFilesLooksWhereTheDesktopReallyIsAndNeverInABlockedFolder(t *testing.T) {
	home, drive := t.TempDir(), t.TempDir()
	// A cloud drive has taken the desktop over: the one in the home folder is empty.
	for _, dir := range []string{filepath.Join(home, "Desktop"), filepath.Join(drive, "Desktop"), filepath.Join(home, "Documents")} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	notchFilesWrite(t, filepath.Join(drive, "Desktop"), "Pitch.pptx", time.Minute)
	notchFilesWrite(t, filepath.Join(home, "Documents"), "Contract.pdf", time.Minute)
	env := func(key string) string {
		if key == "OneDrive" {
			return drive
		}
		return ""
	}
	roots := notchFileRoots([]string{home}, env, "windows", nil)
	if roots["desktop"][0] != filepath.Join(drive, "Desktop") || roots["downloads"][0] != filepath.Join(home, "Downloads") {
		t.Fatalf("roots: %v", roots)
	}
	places := notchFilesLook(roots, nil)
	if len(places) != 3 || places[0].Place != "desktop" || places[0].Files != 1 || places[1].Files != 1 || places[2].Reached {
		t.Fatalf("places: %+v", places)
	}
	// The person blocked their documents: that folder is not looked into at all.
	blocked := func(dir string) bool { return dir == filepath.Join(home, "Documents") }
	places = notchFilesLook(roots, blocked)
	if places[1].Reached || places[1].Files != 0 || len(places[1].Recent) != 0 {
		t.Fatalf("a blocked folder was looked into: %+v", places[1])
	}
	// On a Mac there is no cloud drive to ask about: the home folder is where it is.
	mac := notchFileRoots([]string{home}, env, "darwin", nil)
	if len(mac["desktop"]) != 1 || mac["desktop"][0] != filepath.Join(home, "Desktop") {
		t.Fatalf("mac roots: %v", mac)
	}
}

func TestNotchFileNameIsOneLineAndNotLongerThanALine(t *testing.T) {
	long := ""
	for i := 0; i < 300; i++ {
		long += "x"
	}
	if got := notchFileName("a\nb\tc"); got != "a b c" {
		t.Fatalf("got %q", got)
	}
	if got := notchFileName(long); len([]rune(got)) != notchFileNameMost {
		t.Fatalf("length %d", len([]rune(got)))
	}
}

func TestNotchFilePrivateIsToldFromTheNameAlone(t *testing.T) {
	for _, name := range []string{"passwords.txt", "My Passwords 2026.docx", "wifi password.txt", "id_rsa.pem", "server.key", "vault.kdbx", ".env", "prod.env", "recovery codes.txt",
		"Backup-Codes Google.pdf", "seed phrase.txt", "wallet.dat", "Bank statement October.pdf", "IBAN.txt", "payslip_2026_10.pdf", "Tax return 2025.pdf", "passport scan.jpg", "API tokens.md", "logins.csv", "medical report.pdf"} {
		if !notchFilePrivate(name) {
			t.Errorf("%q must be private", name)
		}
	}
	for _, name := range []string{"Budget Q4.xlsx", "Pitch.pptx", "notes.txt", "monkey business.docx", "Turkey trip.pdf", "tokenomics deck.pptx", "taxi receipts.pdf", "Keynote for Monday.pptx"} {
		if notchFilePrivate(name) {
			t.Errorf("%q must not be private", name)
		}
	}
	// It errs towards private, on purpose: it would rather not open a harmless
	// file than open a private one. These are harmless, and are not opened.
	for _, name := range []string{"draft.key.pptx", "banker's lamp.jpg", "Statement of work.docx"} {
		if !notchFilePrivate(name) {
			t.Errorf("%q is expected to be held back by the rule as it stands", name)
		}
	}
}

func TestNotchFilesMarksWhatIsPrivateAndSaysHowLargeEachIs(t *testing.T) {
	dir := t.TempDir()
	notchFilesWrite(t, dir, "passwords.txt", time.Minute)
	notchFilesWrite(t, dir, "notes.txt", 2*time.Minute)
	got := notchFilesIn("desktop", dir, nil)
	if len(got.Recent) != 2 || !got.Recent[0].Private || got.Recent[1].Private || got.Recent[1].Size == 0 {
		t.Fatalf("recent: %+v", got.Recent)
	}
}

func TestNotchFileOpenHandsOverOnlyAPlainFileAtTheTopOfAPlace(t *testing.T) {
	home := t.TempDir()
	desk := filepath.Join(home, "Desktop")
	if err := os.MkdirAll(filepath.Join(desk, "Clients"), 0o700); err != nil {
		t.Fatal(err)
	}
	notchFilesWrite(t, desk, "notes.txt", time.Minute)
	notchFilesWrite(t, desk, "passwords.txt", time.Minute)
	notchFilesWrite(t, desk, "Chrome.lnk", time.Minute)
	notchFilesWrite(t, filepath.Join(desk, "Clients"), "inside.txt", time.Minute)
	notchFilesWrite(t, home, "outside.txt", time.Minute)
	if err := os.WriteFile(filepath.Join(desk, "empty.txt"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	roots := notchFileRoots([]string{home}, func(string) string { return "" }, "linux", nil)

	bytes, kind, err := notchFileOpen(roots, nil, "desktop", "notes.txt")
	if err != nil || kind != "document" || len(bytes) == 0 {
		t.Fatalf("notes.txt: %v, %q, %d bytes", err, kind, len(bytes))
	}
	// Everything else is refused, and nothing of it is handed over.
	for _, refused := range [][2]string{
		{"desktop", "passwords.txt"},      // private by its name
		{"desktop", "Chrome.lnk"},         // a shortcut
		{"desktop", "Clients"},            // a folder
		{"desktop", "Clients/inside.txt"}, // not at the top
		{"desktop", "../outside.txt"},     // not in the place at all
		{"desktop", "..\\outside.txt"},    // the same, written the other way
		{"desktop", ".."},                 // not a name
		{"desktop", ""},                   // nothing
		{"desktop", "missing.txt"},        // not there
		{"desktop", "empty.txt"},          // nothing in it
		{"desktop", "desktop.ini"},        // not listed
		{"home", "outside.txt"},           // not a place that is looked in
		{"documents", "notes.txt"},        // that place is not there
	} {
		if got, _, err := notchFileOpen(roots, nil, refused[0], refused[1]); err == nil || got != nil {
			t.Errorf("%s / %q must be refused, got %d bytes", refused[0], refused[1], len(got))
		}
	}
	// A link on the desktop to a file somewhere else is not followed.
	if err := os.Symlink(filepath.Join(home, "outside.txt"), filepath.Join(desk, "link.txt")); err == nil {
		if got, _, err := notchFileOpen(roots, nil, "desktop", "link.txt"); err == nil || got != nil {
			t.Errorf("a link was followed: %d bytes", len(got))
		}
	}
	// A place the person blocked hands over nothing.
	if got, _, err := notchFileOpen(roots, func(string) bool { return true }, "desktop", "notes.txt"); err == nil || got != nil {
		t.Errorf("a blocked place handed a file over")
	}
}

func TestNotchFileOpenRefusesAFileLargerThanTheBrainReads(t *testing.T) {
	home := t.TempDir()
	desk := filepath.Join(home, "Desktop")
	if err := os.MkdirAll(desk, 0o700); err != nil {
		t.Fatal(err)
	}
	big, err := os.Create(filepath.Join(desk, "film notes.txt"))
	if err != nil {
		t.Fatal(err)
	}
	if err := big.Truncate(notchFileMost + 1); err != nil {
		t.Fatal(err)
	}
	big.Close()
	if got, _, err := notchFileOpen(notchFileRoots([]string{home}, func(string) string { return "" }, "linux", nil), nil, "desktop", "film notes.txt"); err == nil || got != nil {
		t.Fatalf("a file over the limit was handed over")
	}
}

func TestNotchFileHomesAsksTheSystemBeforeTheEnvironment(t *testing.T) {
	// A test build is started with its home pointed at a folder of its own. The person's files are not in there.
	env := func(key string) string {
		return map[string]string{"HOMEDRIVE": "C:", "HOMEPATH": `\Users\sam`}[key]
	}
	homes := notchFileHomes(`C:\Users\sam`, `C:\Users\sam\JarvisNotchDev\profile`, env, "windows")
	// The account's own folder first, the same one from the drive and path not twice, the environment's last.
	if len(homes) != 2 || homes[0] != `C:\Users\sam` || homes[1] != `C:\Users\sam\JarvisNotchDev\profile` {
		t.Fatalf("homes: %q", homes)
	}
	// With no account to ask, the drive and path still come before the environment.
	if homes = notchFileHomes("", `C:\fake`, env, "windows"); len(homes) != 2 || homes[0] != `C:\Users\sam` {
		t.Fatalf("homes without an account: %q", homes)
	}
	if homes = notchFileHomes("", "", func(string) string { return "" }, "linux"); len(homes) != 0 {
		t.Fatalf("no home at all: %q", homes)
	}
}

func TestNotchFilesFindsTheDesktopThoughTheEnvironmentPointsElsewhere(t *testing.T) {
	real, fake, moved := t.TempDir(), t.TempDir(), t.TempDir()
	for _, dir := range []string{filepath.Join(real, "Desktop"), filepath.Join(moved, "My papers")} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	notchFilesWrite(t, filepath.Join(real, "Desktop"), "Pitch.pptx", time.Minute)
	notchFilesWrite(t, filepath.Join(moved, "My papers"), "Contract.pdf", time.Minute)
	none := func(string) string { return "" }
	// The environment's home is a folder with nothing in it; the account's own is asked first.
	roots := notchFileRoots(notchFileHomes(real, fake, none, "linux"), none, "linux", map[string]string{"documents": filepath.Join(moved, "My papers")})
	places := notchFilesLook(roots, nil)
	if !places[0].Reached || places[0].Files != 1 {
		t.Fatalf("the desktop was not found: %+v", places[0])
	}
	// Documents were moved somewhere of another name: where the system says they are is where they are looked for.
	if !places[1].Reached || places[1].Files != 1 || places[1].Recent[0].Name != "Contract.pdf" {
		t.Fatalf("the documents were not found where the system says they are: %+v", places[1])
	}
	if got, _, err := notchFileOpen(roots, nil, "documents", "Contract.pdf"); err != nil || len(got) == 0 {
		t.Fatalf("a file was not handed over from where the system says the documents are: %v", err)
	}
}

// The hardening audit, 17 November 2026: names under which Windows opens a
// file that is called something else walked round the private rule.
func TestNotchFileOddNamesAreNeverOpened(t *testing.T) {
	dir := t.TempDir()
	desk := filepath.Join(dir, "Desktop")
	if err := os.MkdirAll(desk, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(desk, "notes.txt"), []byte("hello"), 0o644); err != nil {
		t.Fatal(err)
	}
	roots := map[string][]string{"desktop": {desk}}
	for _, name := range []string{"server.pem::$DATA", "notes.txt::$DATA", "notes.txt:stream", "vault.kdbx.", "wallet.key ", "notes.txt.", "PASSWO~1.XLS", "CREDEN~1.TXT", "notes*.txt", "a|b.txt"} {
		if _, _, err := notchFileOpen(roots, nil, "desktop", name); err == nil {
			t.Errorf("%q was handed over", name)
		}
	}
	if got, _, err := notchFileOpen(roots, nil, "desktop", "notes.txt"); err != nil || string(got) != "hello" {
		t.Errorf("a plain file is still handed over: %q, %v", got, err)
	}
}

// A file the person blocked by itself: its folder was asked about, the file
// was not, and it was named and handed over.
func TestNotchFileBlockedByItself(t *testing.T) {
	dir := t.TempDir()
	desk := filepath.Join(dir, "Desktop")
	if err := os.MkdirAll(desk, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"clients.xlsx", "notes.txt"} {
		if err := os.WriteFile(filepath.Join(desk, name), []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	blocked := func(path string) bool { return filepath.Base(path) == "clients.xlsx" }
	roots := map[string][]string{"desktop": {desk}}
	if _, _, err := notchFileOpen(roots, blocked, "desktop", "clients.xlsx"); err == nil {
		t.Error("a blocked file was handed over")
	}
	if _, _, err := notchFileOpen(roots, blocked, "desktop", "notes.txt"); err != nil {
		t.Errorf("the file beside it is not blocked: %v", err)
	}
	got := notchFilesIn("desktop", desk, blocked)
	if got.Files != 1 || len(got.Recent) != 1 || got.Recent[0].Name != "notes.txt" {
		t.Errorf("a blocked file is not counted or named: %+v", got)
	}
}

// The hardening audit, 17 November 2026: a file OneDrive keeps online only
// was downloaded whole just to be read on day one.
func TestAFileKeptOnlineIsKnownByWhatWindowsSaysOfIt(t *testing.T) {
	for attrs, want := range map[uint32]bool{
		0x00000020:              false, // an ordinary file
		0x00000020 | 0x00000001: false, // read-only
		0x00400000 | 0x00000020: true,  // recall on data access: OneDrive, online only
		0x00040000:              true,  // recall on open
		0x00001000:              true,  // offline
		0x00080000 | 0x00000020: false, // pinned: always kept on this device
	} {
		if got := notchFileAttrsElsewhere(attrs); got != want {
			t.Errorf("attributes %#x: elsewhere = %v, want %v", attrs, got, want)
		}
	}
}

// Review R10-3: on a Mac, iCloud Drive and the File Provider programs keep a
// file they took off the disk under its own name and size, "dataless"; read,
// it is downloaded whole. It is known by what the Mac says of it, and the
// Mac asks (notch_files_cloud_darwin.go, compiled only on the macOS runner).
func TestAFileKeptOnlineIsKnownByWhatTheMacSaysOfIt(t *testing.T) {
	for flags, want := range map[uint32]bool{
		0:                       false, // an ordinary file
		0x00000002:              false, // UF_IMMUTABLE
		0x00008000:              false, // UF_HIDDEN
		0x40000000:              true,  // SF_DATALESS: iCloud, online only
		0x40000000 | 0x00000020: true,  // dataless and compressed
	} {
		if got := notchFileFlagsElsewhere(flags); got != want {
			t.Errorf("flags %#x: elsewhere = %v, want %v", flags, got, want)
		}
	}
	raw, err := os.ReadFile("notch_files_cloud_darwin.go")
	if err != nil {
		t.Fatalf("the Mac does not ask: %v", err)
	}
	if src := string(raw); !strings.Contains(src, "//go:build darwin") || !strings.Contains(src, "notchFileFlagsElsewhere(st.Flags)") {
		t.Error("the Mac's notchFileElsewhere does not read the file's flags")
	}
}

// The words that say a file is private were English only, and "tax" a word of
// its own. Found by the audit of 1 December 2026: 19 of these 20 were listed as
// not private, handed over when asked for, and opened on day one.
func TestNotchFilePrivateInItalianAndWrittenAsOneWord(t *testing.T) {
	private := []string{
		// Italian: payslip, bank statement, passport, identity card, tax number, tax return, medical report, bank transfer, keys, salary.
		"busta paga novembre.pdf", "cedolino_2026_11.pdf", "estratto conto ottobre.pdf", "estratto_conto_2026.pdf", "passaporto.pdf", "carta identita fronte.jpg",
		"carta d'identità.pdf", "codice fiscale.jpg", "dichiarazione dei redditi.pdf", "730_2026.pdf", "referto medico.pdf", "bonifico Acme.pdf", "conto corrente.xlsx",
		"chiavi di accesso.txt", "stipendio 2026.xlsx", "patente.jpg", "Banca Lumen movimenti.pdf", "credenziali.txt", "segreti.txt", "CartellaClinica.pdf", "F24_giugno.pdf",
		// English, as one word or in another common form.
		"taxreturn.pdf", "taxreturn_2025.pdf", "mytaxes.pdf", "driving licence.jpg", "drivers_license.png", "payroll november.xlsx", "pay stub March.pdf", "paycheck.pdf",
		"birth certificate.pdf", "pin.txt",
		// Held before, and still.
		"invoice bank details Northwind.pdf", "Tax return 2025.pdf", "payslip_2026_10.pdf",
	}
	for _, name := range private {
		if !notchFilePrivate(name) {
			t.Errorf("%q is not held private", name)
		}
	}
	// What says nothing of the kind is still opened.
	open := []string{"taxi receipts.pdf", "Taxi_Milano.pdf", "syntax notes.md", "Budget Q4.xlsx", "Pitch.pptx", "LICENSE", "license.txt", "piano ferie.xlsx", "verbale riunione.docx",
		"contratto Northwind.pdf", "preventivo Acme.pdf", "pinboard.png", "Spinning class.pdf", "relazione finale.docx", "medicine ball workout.pdf", "payment terms Acme.pdf", "wagon.jpg"}
	for _, name := range open {
		if notchFilePrivate(name) {
			t.Errorf("%q is held private, and need not be", name)
		}
	}
}

// A name is read as a person reads it: an underscore, a digit and a capital
// inside it end a word. Found by the heavy pass of 19 November 2026: every one
// of the first list was listed as not private, and handed over when asked for.
func TestNotchFilePrivateReadsANameAsAPersonDoes(t *testing.T) {
	private := []string{
		"passwords_2026.xlsx", "password_list.txt", "Passwords2026.docx", "PasswordsBackup.docx", "tax_return_2025.pdf", "Taxes2025.pdf",
		"my_bank_details.pdf", "login_details.txt", "api_keys.txt", "ssh_key_backup.txt", "aws_tokens.txt", "2fa_backup.txt",
		"iban_and_swift.txt", "ssn_card.pdf", "pwd_list.txt", "crypto_wallet.txt", "my_id_card.pdf", "BankStatement_March.pdf", "myPasswords.txt",
		// And the ones that were held private before.
		"passwords.txt", "bank statement.pdf", "id_rsa.pem", "secrets.env",
	}
	for _, name := range private {
		if !notchFilePrivate(name) {
			t.Errorf("%q is not held private", name)
		}
	}
	open := []string{"Budget Q4.xlsx", "Deck_November_v3.pdf", "meeting notes 2026.docx", "monkey_business.txt", "Roadmap2027.pptx", "holiday photos.zip", "turkeys.jpg"}
	for _, name := range open {
		if notchFilePrivate(name) {
			t.Errorf("%q is held private, and need not be", name)
		}
	}
}

// Missed by the first Italian list (the review of 7 December 2026): a tax id
// written as one word, a credit card, the health card, the residence permit,
// and an identity card written out with "di".
func TestNotchFilePrivateTaxIDCardsAndPermits(t *testing.T) {
	private := []string{
		"taxid.pdf", "TaxID.pdf", "taxid_2026.pdf", "tax-id.pdf", "my taxid.png",
		"carta di credito.jpg", "carta_di_credito_fronte.png", "carte di credito.pdf", "CartaDiCredito.pdf", "credit card.jpg", "creditcard.png",
		"tessera sanitaria.jpg", "tessera_sanitaria_retro.png", "TesseraSanitaria.pdf",
		"permesso di soggiorno.pdf", "permesso_di_soggiorno_2026.jpg", "permesso soggiorno.pdf", "PermessoDiSoggiorno.pdf",
		"carta di identita.pdf", "carta di identità.jpg", "carta d'identita.pdf", "carta identita.pdf", "codice fiscale.jpg", "passaporto.pdf",
	}
	for _, name := range private {
		if !notchFilePrivate(name) {
			t.Errorf("%q is not held private", name)
		}
	}
	open := []string{"taxidermy.pdf", "taxi receipts.pdf", "taxis.pdf", "carta da lettere.docx", "tessera palestra.pdf", "permesso ferie.docx", "credito formativo.pdf", "soggiorno Roma.pdf"}
	for _, name := range open {
		if notchFilePrivate(name) {
			t.Errorf("%q is held private, and need not be", name)
		}
	}
}

// Found by the review of the list above: the same documents by their other
// everyday names, the English counterparts of the Italian ones, a tax id with
// a word in front, and names that part their words with dots.
func TestNotchFilePrivateTheSameDocumentsByOtherNames(t *testing.T) {
	private := []string{
		"documento identita.pdf", "documento d'identit\u00e0.jpg", "documento_identita_fronte.jpg", "CIE fronte.jpg",
		"bancomat.jpg", "carta bancomat.png", "carta prepagata.pdf", "postepay.jpg", "carta di soggiorno.pdf",
		"tesserino sanitario.jpg", "certificato di nascita.pdf", "atto di nascita.pdf",
		"residence permit.pdf", "work permit.pdf", "green card.pdf", "health card.jpg", "health insurance card.jpg", "insurance card.png", "debit card.jpg",
		"mytaxid.pdf",
		"Carta.di.credito.pdf", "permesso.di.soggiorno.pdf", "tessera.sanitaria.jpg", "credit.card.jpg", "busta.paga.pdf",
	}
	for _, name := range private {
		if !notchFilePrivate(name) {
			t.Errorf("%q is not held private", name)
		}
	}
	open := []string{"credit cardinal.pdf", "Accredit Cards.pptx", "taxidermy.pdf", "science fair.pdf", "report.v2.final.docx", "green cardigan.jpg", "permit parking map.pdf"}
	for _, name := range open {
		if notchFilePrivate(name) {
			t.Errorf("%q is held private, and need not be", name)
		}
	}
}

// The third look (review of 9 December 2026): English names of the same papers,
// an apostrophe or a space after it, and words parted by more than one mark.
// And ordinary names that only hold such a word inside another are opened.
func TestNotchFilePrivateApostrophesAndRunsOfMarks(t *testing.T) {
	private := []string{
		"identity document.pdf", "national id.pdf", "birth cert.pdf", "carta d' identit\u00e0.pdf", "Carta - di - credito.pdf",
		"driver's license.pdf", "Driver\u2019s License.jpg", "drivers license.png", "permesso__di__soggiorno.jpg",
		// A scan named by the phone or a date in front; the guards above must not open these.
		"IMG2024greencard.jpg", "2024greencard.pdf", "2025workpermit.pdf", "2024residencepermit.pdf", "2024taxid.pdf", "mygreencard.pdf", "myworkpermit.pdf",
		// Other dashes and marks a word processor puts in.
		"Carta \u2013 di \u2013 credito.pdf", "Carta\u2010di\u2010credito.pdf", "carta`identit\u00e0.pdf", "carta d\u00b4identita.pdf",
	}
	for _, name := range private {
		if !notchFilePrivate(name) {
			t.Errorf("%q is not held private", name)
		}
	}
	open := []string{"syntax-ids.md", "Syntax ID.pdf", "network-permits.yaml", "framework permits.md", "homework permit.docx", "evergreen cards.pdf", "report.v2.final.docx", "armygreencards.png", "economygreencard.pdf", "alchemyworkpermit.md"}
	for _, name := range open {
		if notchFilePrivate(name) {
			t.Errorf("%q is held private, and need not be", name)
		}
	}
}
