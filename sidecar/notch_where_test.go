package main

import (
	"errors"
	"fmt"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestNotchAppKey(t *testing.T) {
	for in, want := range map[string]string{
		"Notepad.exe": "notepad", " steam ": "steam", `C:\Program Files\Steam\Steam.exe`: "steam", "TextEdit.app": "textedit", "": "",
	} {
		if got := notchAppKey(in); got != want {
			t.Errorf("notchAppKey(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestNotchBankTitle(t *testing.T) {
	for _, title := range []string{
		"Intesa Sanpaolo - Area clienti - Google Chrome", "UniCredit | Banca via Internet", "Online Banking - Mozilla Firefox",
		"Home banking Fineco", "PayPal: Summary", "Revolut Business", "N26 — The Mobile Bank", "Bank of America | Accounts",
		"Chase.com - Sign in", "La banque en ligne", "Sparkasse Berlin", "Coinbase - Portfolio", "Stripe Dashboard",
	} {
		if !notchBankTitle(title) {
			t.Errorf("%q should read as a bank", title)
		}
	}
	for _, title := range []string{
		"Untitled - Notepad", "Banksy - Wikipedia", "Embankment station", "Steam", "Wise words - YouTube", "The Chase | Netflix",
		"Inbox (3) - Gmail", "Visual Studio Code", "", "Hype trailer", "Listening", "Bankruptcy? no: Bankroll", "Thinking fast",
	} {
		if notchBankTitle(title) {
			t.Errorf("%q should not read as a bank", title)
		}
	}
}

func TestNotchLookFor(t *testing.T) {
	never := []string{"steam"}
	for _, c := range []struct {
		front notchFront
		want  notchLook
		name  string
	}{
		{notchFront{App: "notepad", Title: "Untitled - Notepad"}, notchLooking, "an ordinary app"},
		{notchFront{App: "steam", Title: "Steam"}, notchLookNever, "an app on the list"},
		{notchFront{App: "chrome", Title: "Sign in", Password: true}, notchLookPassword, "a password being typed"},
		{notchFront{App: "chrome", Title: "UniCredit | Banca via Internet"}, notchLookBank, "a bank"},
		// The person's own word comes first, then a password, then a bank.
		{notchFront{App: "steam", Title: "PayPal", Password: true}, notchLookNever, "all three"},
		{notchFront{App: "chrome", Title: "PayPal: Log in", Password: true}, notchLookPassword, "a password at a bank"},
		{notchFront{}, notchLooking, "nothing in front"},
		// A site read for this page decides; one read for the page before
		// (the title changed since) still counts, and the title counts too
		// until the site is read again (R9-3).
		{notchFront{App: "chrome", Title: "UniCredit | Banca via Internet", Site: "github.com"}, notchLooking, "a page about a bank, on a site read for it"},
		{notchFront{App: "chrome", Title: "UniCredit | Banca via Internet", Site: "github.com", SiteOld: true}, notchLookBank, "a bank's title, the site read for the page before"},
		{notchFront{App: "chrome", Title: "Pull requests", Site: "github.com", SiteOld: true}, notchLooking, "another page, the site read for the page before"},
		{notchFront{App: "chrome", Title: "Recipes", Site: "unicredit.it", SiteOld: true}, notchLookBank, "a bank's site read for the page before"},
	} {
		if got := notchLookFor(c.front, never); got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
}

func TestNotchNeverList(t *testing.T) {
	got := notchNeverList([]string{"Steam.exe", "notepad", "steam", "", "  ", "Chrome"})
	if want := []string{"chrome", "notepad", "steam"}; !reflect.DeepEqual(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
}

// A brain with the notch on is connected: it is told where the person is.
type whereSent struct {
	payload map[string]any
	icon    []byte
}

func newWhere(t *testing.T) (*NotchWhere, *[]whereSent) {
	t.Helper()
	w := &NotchWhere{icons: map[string][]byte{}}
	sent := &[]whereSent{}
	w.Use(func(payload map[string]any, icon []byte) { *sent = append(*sent, whereSent{payload, icon}) })
	return w, sent
}

func TestNotchWhereTellsTheBrainOnceForEachChange(t *testing.T) {
	w, sent := newWhere(t)
	if len(*sent) != 1 {
		t.Fatalf("on connecting it says what it knows, once: got %d", len(*sent))
	}
	png := []byte("not really a png, but bytes")
	w.SetFront(notchFront{App: "Notepad.exe", Name: "Notepad", Title: "Untitled - Notepad"}, png)
	last := (*sent)[len(*sent)-1]
	if last.payload["app"] != "notepad" || last.payload["name"] != "Notepad" || last.payload["title"] != "Untitled - Notepad" || last.payload["look"] != "" {
		t.Errorf("the front app: %v", last.payload)
	}
	if string(last.icon) != string(png) || last.payload["icon"] != notchIconKey(png) {
		t.Errorf("the icon goes with the first mention, under its key: %v", last.payload["icon"])
	}
	// The same thing again is not said again.
	n := len(*sent)
	w.SetFront(notchFront{App: "notepad", Name: "Notepad", Title: "Untitled - Notepad"}, png)
	if len(*sent) != n {
		t.Errorf("nothing changed, and %d more were sent", len(*sent)-n)
	}
	// Away and back: the picture is not sent a second time on this connection.
	w.SetFront(notchFront{App: "steam", Name: "Steam", Title: "Steam"}, nil)
	w.SetFront(notchFront{App: "notepad", Name: "Notepad", Title: "notes.txt - Notepad"}, png)
	last = (*sent)[len(*sent)-1]
	if last.icon != nil || last.payload["icon"] != notchIconKey(png) {
		t.Errorf("the second time only the key is sent: icon %d bytes, key %v", len(last.icon), last.payload["icon"])
	}
	// Hands still, hands moving.
	w.SetStill(true)
	if (*sent)[len(*sent)-1].payload["still"] != true {
		t.Error("hands still must be said")
	}
	n = len(*sent)
	w.SetStill(true)
	if len(*sent) != n {
		t.Error("still, said twice")
	}
}

func TestNotchWhereLooksAwayAndSaysNoTitle(t *testing.T) {
	w, sent := newWhere(t)
	png := []byte("icon")
	w.SetFront(notchFront{App: "chrome", Name: "Google Chrome", Title: "UniCredit | Banca via Internet"}, png)
	last := (*sent)[len(*sent)-1]
	if last.payload["look"] != "bank" || last.payload["title"] != "" {
		t.Errorf("a bank: %v", last.payload)
	}
	if last.icon != nil {
		t.Error("no picture is sent while looking away: no app is shown then")
	}
	if w.Look() != notchLookBank {
		t.Errorf("Look() = %q", w.Look())
	}
	w.SetFront(notchFront{App: "chrome", Name: "Google Chrome", Title: "New Tab"}, png)
	if w.Look() != notchLooking {
		t.Errorf("back on an ordinary page: Look() = %q", w.Look())
	}
	w.SetPassword(true)
	last = (*sent)[len(*sent)-1]
	if w.Look() != notchLookPassword || last.payload["look"] != "password" || last.payload["title"] != "" {
		t.Errorf("a password: Look() = %q, payload %v", w.Look(), last.payload)
	}
	w.SetPassword(false)
	if w.Look() != notchLooking {
		t.Errorf("the password field lost the keyboard: Look() = %q", w.Look())
	}
}

func TestNotchWhereNeverWatchIsSavedAndHeld(t *testing.T) {
	w, sent := newWhere(t)
	var saved [][]string
	w.SetNever([]string{"Steam.exe"}, func(list []string) error { saved = append(saved, list); return nil })
	w.SetFront(notchFront{App: "notepad", Name: "Notepad", Title: "Untitled - Notepad"}, nil)
	if w.Look() != notchLooking {
		t.Fatalf("Notepad is not on the list: %q", w.Look())
	}
	list, err := w.NeverWatch("Notepad", false)
	if err != nil || !reflect.DeepEqual(list, []string{"notepad", "steam"}) || !reflect.DeepEqual(saved[len(saved)-1], list) {
		t.Errorf("never watch Notepad: list %v, saved %v, err %v", list, saved, err)
	}
	last := (*sent)[len(*sent)-1]
	if w.Look() != notchLookNever || last.payload["look"] != "never" || last.payload["title"] != "" {
		t.Errorf("it stops looking at once: Look() = %q, payload %v", w.Look(), last.payload)
	}
	// What an observer read by itself a moment later is refused too.
	if !w.Refuses("Notepad.exe", "Untitled - Notepad") || !w.Refuses("chrome", "PayPal: Summary") || w.Refuses("code", "main.go - Visual Studio Code") {
		t.Error("an observer's own reading is judged by the same rule")
	}
	list, err = w.NeverWatch("notepad", true)
	if err != nil || !reflect.DeepEqual(list, []string{"steam"}) || w.Look() != notchLooking {
		t.Errorf("watch Notepad again: list %v, err %v, Look() = %q", list, err, w.Look())
	}
	// A list that cannot be saved is not changed.
	w.SetNever([]string{"steam"}, func([]string) error { return errors.New("disk full") })
	if list, err := w.NeverWatch("notepad", false); err == nil || !reflect.DeepEqual(list, []string{"steam"}) || w.Look() != notchLooking {
		t.Errorf("a failed save: list %v, err %v, Look() = %q", list, err, w.Look())
	}
}

func TestNotchWhereDoesNothingWithTheNotchOff(t *testing.T) {
	w := &NotchWhere{icons: map[string][]byte{}}
	w.SetNever([]string{"steam"}, nil)
	w.SetFront(notchFront{App: "steam", Name: "Steam", Title: "PayPal", Password: true}, nil)
	if w.Look() != notchLooking || w.Refuses("steam", "PayPal") || w.On() {
		t.Error("with the notch off nothing here holds the observers back")
	}
	sent := 0
	w.Use(func(map[string]any, []byte) { sent++ })
	if w.Look() != notchLookNever || sent != 1 {
		t.Errorf("when a brain with the notch on connects it is told at once: Look() = %q, sent %d", w.Look(), sent)
	}
	w.Forget()
	if w.Look() != notchLooking || w.Refuses("steam", "Steam") {
		t.Error("and when it goes, the observers are as they were")
	}
}

func TestNotchWherePayloadNamesTheListAndNeverTheTitleWhileAway(t *testing.T) {
	p := notchWherePayload(notchFront{App: "chrome", Name: "Google Chrome", Title: "secret", Icon: "k"}, notchLookPassword, true, []string{"steam"})
	if p["title"] != "" || p["look"] != "password" || p["still"] != true || !reflect.DeepEqual(p["never"], []string{"steam"}) {
		t.Errorf("got %v", p)
	}
	if notchIconKey(nil) != "" || notchIconKey([]byte("a")) == notchIconKey([]byte("b")) || len(notchIconKey([]byte("a"))) != 16 {
		t.Error("an icon's key is its own, and nothing has none")
	}
}

// A yes or no from Windows is 16 bits of a 64-bit field. The rest can hold
// anything, and a "no" must stay a "no" whatever is above it.
func TestOleBoolReadsOnlyItsSixteenBits(t *testing.T) {
	for _, tc := range []struct {
		val  int64
		want bool
	}{
		{0, false},
		{0xFFFF, true},                    // VARIANT_TRUE
		{1, true},                         // some programs say yes as 1
		{0x7FF6_1234_0000, false},         // no, with stray bits above it
		{int64(-1) << 16, false},          // no, with every other bit set
		{0x7FF6_1234_0000 | 0xFFFF, true}, // yes, with stray bits above it
		{int64(-1), true},
	} {
		if got := oleBoolIsTrue(tc.val); got != tc.want {
			t.Errorf("oleBoolIsTrue(%#x) = %v, want %v", tc.val, got, tc.want)
		}
	}
}

// The hardening audit, 17 November 2026: a second window of the browser was
// judged by the site of the one in front. GitHub in front, the bank in the
// second window, and the bank's window was looked at.
func TestAnotherWindowOfTheBrowserIsNotJudgedByTheSiteOfTheOneInFront(t *testing.T) {
	w := &NotchWhere{icons: map[string][]byte{}}
	w.Use(func(map[string]any, []byte) {})
	w.SetFront(notchFront{App: "chrome", Name: "Google Chrome", Title: "Pull requests - Google Chrome", Site: "github.com"}, nil)
	if w.Refuses("chrome", "Pull requests - Google Chrome") {
		t.Fatal("the window in front is GitHub: looked at")
	}
	if !w.Refuses("chrome", "PayPal: Summary - Google Chrome") {
		t.Fatal("a second window of the browser showing the bank is not looked at")
	}
	if w.Refuses("chrome", "Recipes for bread - Google Chrome") {
		t.Fatal("a second window showing something harmless is looked at")
	}
	// And the other way round: the bank in front refuses the browser's other windows too.
	w.SetFront(notchFront{App: "chrome", Name: "Google Chrome", Title: "PayPal: Summary - Google Chrome", Site: "paypal.com"}, nil)
	if !w.Refuses("chrome", "Recipes for bread - Google Chrome") {
		t.Fatal("with the bank in front, nothing of that browser is looked at")
	}
}

// Review R9-3: the browser in front went from GitHub to the bank and its
// title changed before its site could be read again. The site read for
// GitHub does not clear the bank's title: neither the look nor an observer
// looks at it, and its title is not told.
func TestARetitledBrowserIsNotClearedByTheSiteOfThePageBefore(t *testing.T) {
	w := &NotchWhere{icons: map[string][]byte{}}
	var told []map[string]any
	w.Use(func(p map[string]any, _ []byte) { told = append(told, p) })
	w.SetFront(notchFront{App: "chrome", Name: "Google Chrome", Title: "UniCredit | Banca via Internet - Google Chrome", Site: "github.com", SiteOld: true}, nil)
	if w.Look() != notchLookBank {
		t.Fatalf("the bank's page is looked at by the site of the page before: %q", w.Look())
	}
	if !w.Refuses("chrome", "UniCredit | Banca via Internet - Google Chrome") {
		t.Fatal("an observer looks at the bank's page by the site of the page before")
	}
	if len(told) == 0 || told[len(told)-1]["title"] != "" {
		t.Fatalf("the bank's title is told: %v", told)
	}
	// Its site read for this page: a page about a bank on GitHub is looked at.
	w.SetFront(notchFront{App: "chrome", Name: "Google Chrome", Title: "UniCredit | Banca via Internet - Google Chrome", Site: "github.com"}, nil)
	if w.Look() != notchLooking {
		t.Fatalf("the site read for this page does not decide: %q", w.Look())
	}
	// What each platform does, held in its text (each is compiled only on
	// its own runner): a retitle marks the site old, an answer read for an
	// earlier title is not kept for the newer one, and a late answer is.
	mac := goFunc(t, "notch_where_darwin.go", "platformNotchWhereStart")
	before(t, "the Mac's poll", mac, "retitled = true", `front.SiteOld = front.Site != ""`)
	site := goFunc(t, "notch_where_darwin.go", "darwinWhereSite")
	before(t, "the Mac's site", site, "notchMacSiteSettle(front, darwinWhereSiteIcon, said, had, site, keep, reason, never)", "if darwinWhereFront.Title != asked {", "again = true")
	if settle := goFunc(t, "notch_where_mac.go", "notchMacSiteSettle"); !strings.Contains(settle, "front.Site, front.SiteOld = site, false") {
		t.Error("the Mac's site: an answer for this page does not mark the site as read for it")
	}
	if !strings.Contains(site, "darwinWhereSite(w, app)") {
		t.Error("the Mac's site: a page that changed while its site was asked is not asked again")
	}
	// But a moment later, not at once: on a page whose title keeps changing
	// (a countdown) every answer is for an older title, and the browser
	// would be asked without a pause.
	if !strings.Contains(site, "time.AfterFunc(darwinSiteAgainAfter, func() { darwinWhereSite(w, app) })") {
		t.Error("the Mac's site: a page whose title keeps changing is asked for its site without a pause")
	}
	win := goFunc(t, "notch_where_windows.go", "(s *whereSites) siteOf")
	if !strings.Contains(win, "s.keep(hwnd, title, <-answer)") || !strings.Contains(win, `return last, last != ""`) {
		t.Error("Windows: a late answer is dropped, or a site read for an earlier title is not said to be old")
	}
}

// Review R9-9 (B6): two tells at once (on the Mac the app-switch callback,
// the poll and the site's answer all say where the person is). The newer
// state is never handed over before the older one, which would leave the
// brain holding the older state with nothing left to correct it.
func TestNotchWhereTellsInTheOrderTheStatesWereDecided(t *testing.T) {
	w := &NotchWhere{icons: map[string][]byte{}}
	var mu sync.Mutex
	var titles []string
	entered := make(chan struct{})
	release := make(chan struct{})
	w.Use(func(p map[string]any, _ []byte) {
		if p["title"] == "First" {
			close(entered)
			<-release
		}
		mu.Lock()
		titles = append(titles, p["title"].(string))
		mu.Unlock()
	})
	var done sync.WaitGroup
	done.Add(2)
	go func() {
		defer done.Done()
		w.SetFront(notchFront{App: "notepad", Name: "Notepad", Title: "First"}, nil)
	}()
	<-entered
	go func() {
		defer done.Done()
		w.SetFront(notchFront{App: "notepad", Name: "Notepad", Title: "Second"}, nil)
	}()
	// The second is given time to be handed over ahead of the first, as it
	// was; in order, it waits for the first whatever the time.
	time.Sleep(50 * time.Millisecond)
	close(release)
	done.Wait()
	mu.Lock()
	defer mu.Unlock()
	if len(titles) == 0 || titles[len(titles)-1] != "Second" {
		t.Fatalf("the brain was last told %q, not the newer state", titles)
	}
}

// An icon goes once while the brain still keeps it, and again once it may
// have let it go: the brain keeps a few dozen, dropping the one told longest
// ago. Until December 2026 an icon went once per connection, and after 64
// others an app came with a key the brain no longer had: no icon at all.
func TestNotchWhereSendsAnIconAgainOnceTheBrainMayHaveDroppedIt(t *testing.T) {
	w := &NotchWhere{icons: map[string][]byte{}}
	bodies := map[string]int{}
	w.Use(func(p map[string]any, icon []byte) {
		if icon != nil {
			bodies[p["icon"].(string)]++
		}
	})
	show := func(i int) string {
		png := []byte(fmt.Sprintf("icon %d", i))
		w.SetFront(notchFront{App: fmt.Sprintf("app%d", i), Name: "App"}, png)
		return notchIconKey(png)
	}
	first := show(0)
	show(1)
	show(0)
	if bodies[first] != 1 {
		t.Fatalf("an icon told a moment ago went again: %d", bodies[first])
	}
	// Told again and again, it stays among those kept.
	for i := 1; i <= 3*notchIconsSentKept; i++ {
		show(i)
		if i%(notchIconsSentKept/2) == 0 {
			show(0)
		}
	}
	if bodies[first] != 1 {
		t.Errorf("an icon told often went again: %d", bodies[first])
	}
	// Not told for longer than the brain keeps: it goes again.
	for i := 1000; i < 1000+notchIconsSentKept; i++ {
		show(i)
	}
	show(0)
	if bodies[first] != 2 {
		t.Errorf("an icon the brain may have dropped was only named: %d", bodies[first])
	}
	if len(w.sent) > notchIconsSentKept {
		t.Errorf("%d icons remembered", len(w.sent))
	}
}
