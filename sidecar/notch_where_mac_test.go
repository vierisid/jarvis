package main

import (
	"net/http"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"
)

// What an answer from a browser comes to on the Mac: the site and its icon,
// and the line that says which icon went up.
func TestNotchMacSiteSettle(t *testing.T) {
	own, other := []byte("own icon"), []byte("other icon")
	shown := notchFront{App: "google chrome", Name: "Google Chrome", Title: "Inbox", Site: "mail.example.com"}
	retitled := shown
	retitled.Title, retitled.SiteOld = "Another page", true

	// The site said, and this machine has its icon.
	got := notchMacSiteSettle(retitled, own, "mail.example.com", own, "mail.example.com", false, notchSiteOK, nil)
	if string(got.siteIcon) != "own icon" || got.front.Site != "mail.example.com" || got.front.SiteOld || got.ask || got.kind != "icon from cache" {
		t.Errorf("same site, icon kept: %+v", got)
	}
	// Another site, with no icon here yet: the browser's, and the site is asked.
	got = notchMacSiteSettle(retitled, own, "docs.example.com", nil, "docs.example.com", false, notchSiteOK, nil)
	if got.siteIcon != nil || !got.ask || got.front.Site != "docs.example.com" || !strings.HasPrefix(got.kind, "browser icon") {
		t.Errorf("another site: %+v", got)
	}
	// Another site whose icon is here.
	got = notchMacSiteSettle(retitled, own, "docs.example.com", other, "docs.example.com", false, notchSiteOK, nil)
	if string(got.siteIcon) != "other icon" || got.ask {
		t.Errorf("another site with its icon: %+v", got)
	}
	// Slow for a new page, and asked again: what is shown stays, the title
	// judged meanwhile. Until December 2026 the browser's icon came up here.
	got = notchMacSiteSettle(retitled, own, "", nil, "", true, notchSiteTimeout, nil)
	if string(got.siteIcon) != "own icon" || got.front != retitled || got.ask || !strings.HasPrefix(got.kind, "icon as before") {
		t.Errorf("slow for a new page: %+v", got)
	}
	// Slow, and no longer asked: the browser's icon, and no site.
	got = notchMacSiteSettle(retitled, own, "", nil, "", false, notchSiteTimeout, nil)
	if got.siteIcon != nil || got.front.Site != "" || got.ask || !strings.Contains(got.kind, "not asked again") {
		t.Errorf("slow past the tries: %+v", got)
	}
	// A page that is no site.
	got = notchMacSiteSettle(shown, own, "", nil, "", false, notchSiteOK, nil)
	if got.siteIcon != nil || got.front.Site != "" || !strings.Contains(got.kind, "not a site") {
		t.Errorf("no site: %+v", got)
	}
	// Not allowed to ask.
	got = notchMacSiteSettle(shown, own, "", nil, "", false, notchSiteDenied, nil)
	if got.siteIcon != nil || !strings.Contains(got.kind, "Automation") {
		t.Errorf("denied: %+v", got)
	}
	// Looking away (a site on the list): no icon, and nothing asked.
	got = notchMacSiteSettle(retitled, own, "mail.example.com", own, "mail.example.com", false, notchSiteOK, []string{"site:mail.example.com"})
	if got.siteIcon != nil || got.ask || got.kind != "no icon (looking away)" {
		t.Errorf("looking away: %+v", got)
	}
	// A slow answer keeps nothing it did not have.
	got = notchMacSiteSettle(notchFront{App: "google chrome", Title: "x"}, nil, "", nil, "", true, notchSiteTimeout, nil)
	if got.siteIcon != nil || got.front.Site != "" || !strings.HasPrefix(got.kind, "browser icon") {
		t.Errorf("slow with nothing shown: %+v", got)
	}
}

// The page-change lines: at most one per kind per notchPageLineEvery, with
// how many were held back, and never a site.
func TestNotchPageLinesAreBounded(t *testing.T) {
	var lines []string
	p := notchPageLines{out: func(line string) { lines = append(lines, line) }}
	at := time.Now()
	if p.say("icon from cache", notchAnsweredIn("Google Chrome", 1234*time.Millisecond, notchSiteOK), at) == "" {
		t.Fatal("the first line was not written")
	}
	if notchPageLineEvery < time.Minute {
		t.Errorf("a line of a kind every %v: thousands a day of browsing", notchPageLineEvery)
	}
	for i := 1; i <= 3; i++ {
		if line := p.say("icon from cache", "", at.Add(time.Duration(i)*15*time.Second)); line != "" {
			t.Fatalf("written again within %v: %q", notchPageLineEvery, line)
		}
	}
	if p.say("browser icon, fetch pending", "", at.Add(time.Second)) == "" {
		t.Error("another kind was held back by the first")
	}
	line := p.say("icon from cache", "", at.Add(notchPageLineEvery+time.Second))
	if !strings.Contains(line, "3 more like it") {
		t.Errorf("the held count: %q", line)
	}
	if len(lines) != 3 || !strings.Contains(lines[0], "page changed: icon from cache; Google Chrome answered in 1.2 s") {
		t.Errorf("lines %q", lines)
	}
	if got := notchAnsweredIn("Google Chrome", 3*time.Second, notchSiteTimeout); got != "Google Chrome did not answer in 3.0 s" {
		t.Errorf("timeout: %q", got)
	}
}

// What Ask says came of it, for the page-change line.
func TestNotchSiteIconsAskSaysWhatCameOfIt(t *testing.T) {
	icons := newNotchSiteIcons(t.TempDir())
	icons.proxy = nil
	if got := icons.Ask("not a site", nil); got != notchSiteAskNotSite {
		t.Errorf("not a site: %q", got)
	}
	icons.mu.Lock()
	icons.have["kept.example.com"] = []byte("x")
	icons.asking["busy.example.com"] = true
	icons.none["none.example.com"] = time.Now().Add(time.Hour)
	icons.noneWhy["none.example.com"] = notchSiteIconOnwardQuiet
	icons.mu.Unlock()
	for site, want := range map[string]string{
		"kept.example.com": notchSiteAskHave,
		"busy.example.com": notchSiteAskAlready,
		"none.example.com": "no icon (" + notchSiteIconOnwardQuiet + ")",
	} {
		if got := icons.Ask(site, nil); got != want {
			t.Errorf("%s: %q, want %q", site, got, want)
		}
	}
	proxied := newNotchSiteIcons(t.TempDir())
	proxied.out = func(string) {}
	proxied.proxy = func(*http.Request) (*url.URL, error) { return url.Parse("http://proxy.example.com:8080") }
	if got := proxied.Ask("site.example.com", nil); got != notchSiteAskProxy {
		t.Errorf("proxied: %q", got)
	}
}

// The Mac reads the title of the frontmost named window of the app: a
// browser's small unnamed windows in front of its own (a link's bubble, a
// hover card) are not a new page with no title.
func TestNotchMacTitleSkipsUnnamedWindows(t *testing.T) {
	raw, err := os.ReadFile("notch_where_darwin.go")
	if err != nil {
		t.Fatal(err)
	}
	src := string(raw)
	at := strings.Index(src, "static char *jarvis_where_title(int pid) {")
	if at < 0 {
		t.Fatal("jarvis_where_title is not there")
	}
	body := src[at:]
	body = body[:strings.Index(body, "CFRelease(list);")]
	for _, want := range []string{"if (name == nil || name.length == 0) continue;", "out = strdup(name.UTF8String);\n\t\t\tbreak;"} {
		if !strings.Contains(body, want) {
			t.Errorf("jarvis_where_title lacks %q", want)
		}
	}
}

// A browser left and come back to shows its site's icon again at once,
// until its site is read; another app shows none.
func TestNotchMacAwayKeepsTheLeftBrowsersIcon(t *testing.T) {
	var a notchMacAway
	own := []byte("own icon")
	// Chrome (pid 10, its site's icon up) left for Terminal (pid 20).
	if got := a.swap(10, own, 20); got != nil {
		t.Errorf("Terminal shows a site icon: %q", got)
	}
	// Back to Chrome.
	if got := a.swap(20, nil, 10); string(got) != "own icon" {
		t.Errorf("Chrome came back without its site icon: %q", got)
	}
	// Chrome activated again with nothing between.
	if got := a.swap(10, own, 10); string(got) != "own icon" {
		t.Errorf("Chrome said again lost its icon: %q", got)
	}
	// Chrome left with no site icon up (a page of its own): none kept.
	a.swap(10, nil, 20)
	if got := a.swap(20, nil, 30); got != nil {
		t.Errorf("another app shows Chrome's icon: %q", got)
	}
	if got := a.swap(30, nil, 0); got != nil {
		t.Errorf("no app: %q", got)
	}
}

// While looking away no icon is named to the brain, as no title is: the
// icon up can be a site's own, from the page before. And the Mac's poll
// lets go of a kept site icon once it looks away.
func TestNotchWhereNamesNoIconWhileLookingAway(t *testing.T) {
	front := notchFront{App: "google chrome", Name: "Google Chrome", Title: "UniCredit | Banca via Internet", Icon: "site-key"}
	for _, look := range []notchLook{notchLookBank, notchLookPassword, notchLookNever} {
		if p := notchWherePayload(front, look, false, nil); p["icon"] != "" || p["title"] != "" {
			t.Errorf("%s: icon %q, title %q", look, p["icon"], p["title"])
		}
	}
	if p := notchWherePayload(front, notchLooking, false, nil); p["icon"] != "site-key" {
		t.Errorf("looking: icon %q", p["icon"])
	}
	// Through the whole: a bank's title with a site icon kept up.
	w := &NotchWhere{icons: map[string][]byte{}}
	var told []map[string]any
	var pictures int
	w.Use(func(p map[string]any, icon []byte) {
		told = append(told, p)
		if icon != nil {
			pictures++
		}
	})
	w.SetFront(notchFront{App: "google chrome", Name: "Google Chrome", Title: "UniCredit | Banca via Internet", Site: "github.com", SiteOld: true}, []byte("github's icon"))
	if last := told[len(told)-1]; last["icon"] != "" || last["look"] != string(notchLookBank) || pictures != 0 {
		t.Errorf("told %v, %d pictures", last, pictures)
	}

	poll := goFunc(t, "notch_where_darwin.go", "platformNotchWhereStart")
	before(t, "the Mac's poll", poll, "if darwinWhereSiteIcon != nil {\n\t\t\t\ticon = darwinWhereSiteIcon",
		"never := w.Never()", "if notchLookFor(front, never) != notchLooking {\n\t\t\t\tdarwinWhereSiteIcon = nil")
}
