package main

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestNotchSiteOfKeepsOnlyTheSite(t *testing.T) {
	for in, want := range map[string]string{
		"github.com/vierisid/jarvis":               "github.com",
		"https://www.GitHub.com/a?token=secret#x":  "github.com",
		"http://example.co.uk:8080/path":           "example.co.uk",
		"mail.google.com/mail/u/0/#inbox":          "mail.google.com",
		"https://user:pass@intranet.example.com/a": "intranet.example.com",
		"www.unicredit.it":                         "unicredit.it",
		"xn--bcher-kva.example/":                   "xn--bcher-kva.example",
		// Not a site.
		"":                           "",
		"how to open a bank account": "",
		"github":                     "",
		"localhost:3143/app":         "",
		"192.168.1.1/admin":          "",
		"chrome://settings":          "",
		"about:blank":                "",
		"file:///C:/Users/me/a.html": "",
		"mailto:sam@example.com":     "",
		"edge://newtab":              "",
		"-bad-.com":                  "",
	} {
		if got := notchSiteOf(in); got != want {
			t.Errorf("notchSiteOf(%q) = %q, want %q", in, got, want)
		}
	}
	if got := notchSiteOf("https://example.com/" + strings.Repeat("a", 5000)); got != "" {
		t.Errorf("an address too long to be one: %q", got)
	}
}

func TestNotchBankSite(t *testing.T) {
	for _, site := range []string{
		"paypal.com", "wise.com", "app.revolut.com", "unicredit.it", "intesasanpaolo.com", "bankofamerica.com", "chase.com",
		"hsbc.co.uk", "ing.it", "online.bancaintesa.rs", "sparkasse.de", "deutsche-bank.de", "dashboard.stripe.com",
		"secure.finecobank.com", "n26.com", "coinbase.com",
	} {
		if !notchBankSite(site) {
			t.Errorf("%q should be a bank", site)
		}
	}
	for _, site := range []string{
		"github.com", "wikipedia.org", "youtube.com", "stripe.com", "docs.stripe.com", "google.com", "wisewords.example.com",
		"thechase.tv", "news.example.com", "",
	} {
		if notchBankSite(site) {
			t.Errorf("%q should not be a bank", site)
		}
	}
}

func TestNotchLookForUsesTheSiteWhenItIsKnown(t *testing.T) {
	never := []string{"site:reddit.com", "steam"}
	for _, c := range []struct {
		front notchFront
		want  notchLook
		name  string
	}{
		{notchFront{App: "chrome", Site: "en.wikipedia.org", Title: "River bank - Wikipedia"}, notchLooking, "a page about river banks, on a site that is not a bank"},
		{notchFront{App: "chrome", Site: "paypal.com", Title: "Summary"}, notchLookBank, "a bank whose title says nothing"},
		{notchFront{App: "chrome", Title: "PayPal: Summary"}, notchLookBank, "no site known: the title is all there is"},
		{notchFront{App: "chrome", Site: "old.reddit.com", Title: "reddit"}, notchLookNever, "a site on the list, by a part of it"},
		{notchFront{App: "chrome", Site: "notreddit.com"}, notchLooking, "another site whose name ends the same"},
		{notchFront{App: "chrome", Site: "github.com", Password: true}, notchLookPassword, "a password on an ordinary site"},
		{notchFront{App: "steam", Site: ""}, notchLookNever, "an app on the list"},
	} {
		if got := notchLookFor(c.front, never); got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
}

func TestNotchNeverListHoldsAppsAndSites(t *testing.T) {
	got := notchNeverList([]string{"Steam.exe", "site:GitHub.com", "SITE:https://www.github.com/x", "site:cash.app", "site:not a site", "Arc.app"})
	if want := []string{"arc", "site:cash.app", "site:github.com", "steam"}; !reflect.DeepEqual(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
	w := &NotchWhere{icons: map[string][]byte{}}
	w.Use(func(map[string]any, []byte) {})
	w.SetFront(notchFront{App: "chrome", Name: "Google Chrome", Title: "GitHub", Site: "github.com"}, nil)
	if list, err := w.NeverWatch("site:github.com", false); err != nil || !reflect.DeepEqual(list, []string{"site:github.com"}) || w.Look() != notchLookNever {
		t.Errorf("never watch a site: %v, %v, Look() = %q", list, err, w.Look())
	}
	// The observer reads "chrome" and a title; the site is the one last heard for that browser.
	if !w.Refuses("chrome", "GitHub") || w.Refuses("notepad", "GitHub") {
		t.Error("an observer looking at the same browser is refused the site on the list; another app is not")
	}
	if list, err := w.NeverWatch("site:github.com", true); err != nil || len(list) != 0 || w.Look() != notchLooking {
		t.Errorf("watch it again: %v, %v, Look() = %q", list, err, w.Look())
	}
}

func TestNotchWherePayloadSaysTheSiteButNotForABankOrAPassword(t *testing.T) {
	front := notchFront{App: "chrome", Name: "Google Chrome", Title: "t", Site: "github.com"}
	if p := notchWherePayload(front, notchLooking, false, nil); p["site"] != "github.com" || p["title"] != "t" {
		t.Errorf("watching: %v", p)
	}
	for _, look := range []notchLook{notchLookBank, notchLookPassword} {
		if p := notchWherePayload(front, look, false, nil); p["site"] != "" || p["title"] != "" {
			t.Errorf("%s: %v", look, p)
		}
	}
	// A site the person put on the list is named, so that it can be taken off.
	if p := notchWherePayload(front, notchLookNever, false, []string{"site:github.com"}); p["site"] != "github.com" || p["title"] != "" {
		t.Errorf("never: %v", p)
	}
}

// ── icons ──

func pngOf(t *testing.T, size int, c color.NRGBA) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	for i := 0; i < len(img.Pix); i += 4 {
		img.Pix[i], img.Pix[i+1], img.Pix[i+2], img.Pix[i+3] = c.R, c.G, c.B, c.A
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// icoOf builds an .ico with one picture per entry given.
func icoOf(pictures ...[]byte) []byte {
	sizes := make([]int, len(pictures))
	for i, p := range pictures {
		sizes[i] = 16
		if bytes.HasPrefix(p, []byte("\x89PNG")) {
			if cfg, err := png.DecodeConfig(bytes.NewReader(p)); err == nil {
				sizes[i] = cfg.Width
			}
		} else if len(p) >= 8 {
			sizes[i] = int(binary.LittleEndian.Uint32(p[4:]))
		}
	}
	out := []byte{0, 0, 1, 0, byte(len(pictures)), 0}
	offset := 6 + 16*len(pictures)
	for i, p := range pictures {
		entry := make([]byte, 16)
		entry[0], entry[1] = byte(sizes[i]), byte(sizes[i])
		binary.LittleEndian.PutUint16(entry[4:], 1)
		binary.LittleEndian.PutUint16(entry[6:], 32)
		binary.LittleEndian.PutUint32(entry[8:], uint32(len(p)))
		binary.LittleEndian.PutUint32(entry[12:], uint32(offset))
		out = append(out, entry...)
		offset += len(p)
	}
	for _, p := range pictures {
		out = append(out, p...)
	}
	return out
}

// dibOf is the bitmap kind of icon picture: 24 bits a pixel, all one colour,
// with a mask that makes the left half see-through.
func dibOf(size int, c color.NRGBA) []byte {
	head := make([]byte, 40)
	binary.LittleEndian.PutUint32(head[0:], 40)
	binary.LittleEndian.PutUint32(head[4:], uint32(size))
	binary.LittleEndian.PutUint32(head[8:], uint32(size*2))
	binary.LittleEndian.PutUint16(head[12:], 1)
	binary.LittleEndian.PutUint16(head[14:], 24)
	row := ((size*24 + 31) / 32) * 4
	pixels := make([]byte, row*size)
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			pixels[y*row+x*3], pixels[y*row+x*3+1], pixels[y*row+x*3+2] = c.B, c.G, c.R
		}
	}
	maskRow := ((size + 31) / 32) * 4
	mask := make([]byte, maskRow*size)
	for y := 0; y < size; y++ {
		for x := 0; x < size/2; x++ {
			mask[y*maskRow+x/8] |= 0x80 >> (x % 8)
		}
	}
	return append(append(head, pixels...), mask...)
}

func decoded(t *testing.T, data []byte) *image.NRGBA {
	t.Helper()
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatalf("not a PNG: %v", err)
	}
	out := image.NewNRGBA(img.Bounds())
	for y := 0; y < img.Bounds().Dy(); y++ {
		for x := 0; x < img.Bounds().Dx(); x++ {
			out.Set(x, y, img.At(x, y))
		}
	}
	return out
}

func TestNotchSiteIconPNGDrawsWhateverASiteSendsAtOneSize(t *testing.T) {
	red := color.NRGBA{R: 220, G: 30, B: 30, A: 255}
	for name, data := range map[string][]byte{
		"a PNG":                                 pngOf(t, 64, red),
		"an .ico holding PNGs, best size taken": icoOf(pngOf(t, 16, color.NRGBA{B: 255, A: 255}), pngOf(t, 48, red)),
		"an .ico holding a bitmap":              icoOf(dibOf(32, red)),
	} {
		out, err := notchSiteIconPNG(data)
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		img := decoded(t, out)
		if img.Bounds().Dx() != notchSiteIconSize || img.Bounds().Dy() != notchSiteIconSize {
			t.Errorf("%s: drawn at %v", name, img.Bounds())
		}
		// The right half is the picture's colour in all three.
		if c := img.NRGBAAt(24, 16); c.R < 180 || c.B > 80 || c.A < 200 {
			t.Errorf("%s: the picture came out as %v", name, c)
		}
		if len(out) > notchIconMaxBytes {
			t.Errorf("%s: %d bytes is more than is sent", name, len(out))
		}
	}
	// The bitmap's mask: its left half is see-through.
	out, _ := notchSiteIconPNG(icoOf(dibOf(32, red)))
	if c := decoded(t, out).NRGBAAt(4, 16); c.A > 40 {
		t.Errorf("the masked half should be see-through, got %v", c)
	}
	for name, data := range map[string][]byte{
		"a page that says not found":         []byte("<html><body>404</body></html>"),
		"a vector drawing":                   []byte(`<svg xmlns="http://www.w3.org/2000/svg"></svg>`),
		"nothing":                            nil,
		"an .ico that points outside itself": {0, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0, 255, 255, 0, 0, 22, 0, 0, 0},
		"a picture with nothing in it":       pngOf(t, 32, color.NRGBA{}),
		"a picture of one dot":               pngOf(t, 1, red),
	} {
		if out, err := notchSiteIconPNG(data); err == nil {
			t.Errorf("%s was taken for an icon (%d bytes)", name, len(out))
		}
	}
}

func TestNotchIconLinks(t *testing.T) {
	base, _ := url.Parse("https://www.example.com/app/")
	html := []byte(`<head>
<link rel="stylesheet" href="/a.css">
<link rel="apple-touch-icon" href="/touch.png">
<link rel="mask-icon" href="/mask.svg">
<link rel="icon" type="image/svg+xml" href="/icon.svg">
<link rel="icon" type="image/svg+xml" href="/drawn">
<LINK REL='shortcut icon' HREF='fav.ico?v=2&amp;x=1'>
<link href=//cdn.example.net/i.png rel=icon>
<link href=//static.example.com/i.png rel=icon>
<link rel="icon" href="https://tracker.example.org/i.png">
<link rel="icon" href="https://example.com.evil.test/i.png">
<link rel="icon" href="http://insecure.example.com/i.png">
<link rel="icon" href="/fav.ico?v=2&x=1">
</head>`)
	// Raster first, a touch icon last. Any host over https (a CDN, another
	// domain the site keeps its icon on, protocol-relative read as https);
	// never one in the clear.
	got := notchIconLinks(html, base)
	want := []string{"https://www.example.com/app/fav.ico?v=2&x=1", "https://cdn.example.net/i.png", "https://static.example.com/i.png",
		"https://tracker.example.org/i.png", "https://example.com.evil.test/i.png", "https://www.example.com/fav.ico?v=2&x=1", "https://www.example.com/touch.png"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got  %v\nwant %v", got, want)
	}
	// A page past many other links still has its icon found.
	var many strings.Builder
	for i := 0; i < 80; i++ {
		many.WriteString(`<link rel="preload" href="/x.js">`)
	}
	many.WriteString(`<link rel=icon href=/late.png>`)
	if got := notchIconLinks([]byte(many.String()), base); !reflect.DeepEqual(got, []string{"https://www.example.com/late.png"}) {
		t.Errorf("an icon after 80 other links: %v", got)
	}
}

func TestNotchSiteIconsAsksTheSiteOnceAndKeepsWhatItGets(t *testing.T) {
	red := color.NRGBA{R: 220, G: 30, B: 30, A: 255}
	var hits atomic.Int32
	var sawCookie, sawAgent atomic.Value
	server := httptest.NewServer(http.HandlerFunc(func(res http.ResponseWriter, req *http.Request) {
		hits.Add(1)
		sawCookie.Store(req.Header.Get("Cookie"))
		sawAgent.Store(req.Header.Get("User-Agent"))
		switch req.URL.Path {
		case "/favicon.ico":
			http.NotFound(res, req)
		case "/":
			_, _ = res.Write([]byte(`<html><head><link rel="icon" href="/static/icon.png"></head></html>`))
		case "/static/icon.png":
			_, _ = res.Write(pngOf(t, 48, red))
		default:
			http.NotFound(res, req)
		}
	}))
	defer server.Close()
	dir := t.TempDir()
	icons := newNotchSiteIcons(dir)
	// The test's server answers for every site, in the clear.
	icons.scheme = "http"
	icons.proxy = nil // whatever this machine's environment says
	icons.client = server.Client()
	serverURL, _ := url.Parse(server.URL)
	icons.client.Transport = rewriteHost{to: serverURL.Host}

	if icons.Have("example.com") != nil {
		t.Fatal("nothing is known before anybody was asked")
	}
	done := make(chan struct{}, 4)
	icons.Ask("example.com", func() { done <- struct{}{} })
	icons.Ask("example.com", func() { done <- struct{}{} }) // asked while asking: once
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("the icon never came")
	}
	icon := icons.Have("example.com")
	if icon == nil || decoded(t, icon).Bounds().Dx() != notchSiteIconSize {
		t.Fatalf("no icon kept: %d bytes", len(icon))
	}
	if n := hits.Load(); n != 4 {
		t.Errorf("the site was asked %d times, want 4 (its two usual places, its page, the icon it names)", n)
	}
	if cookie, _ := sawCookie.Load().(string); cookie != "" {
		t.Errorf("a cookie was sent: %q", cookie)
	}
	if agent, _ := sawAgent.Load().(string); strings.Contains(strings.ToLower(agent), "jarvis") {
		t.Errorf("the request says who is asking: %q", agent)
	}
	// Kept in the folder, and found there by a fresh start, with nobody asked.
	if _, err := os.Stat(icons.file("example.com")); err != nil {
		t.Errorf("not kept on disk: %v", err)
	}
	// By a name that does not say the site.
	if names, _ := os.ReadDir(dir); len(names) != 2 {
		t.Errorf("the folder holds %d files, want the key and the icon", len(names))
	} else {
		for _, n := range names {
			if strings.Contains(n.Name(), "example") {
				t.Errorf("a file is named by its site: %q", n.Name())
			}
		}
	}
	again := newNotchSiteIcons(dir)
	if again.Have("example.com") == nil {
		t.Error("a fresh start did not find the kept icon")
	}
	before := hits.Load()
	icons.Ask("example.com", nil)
	time.Sleep(50 * time.Millisecond)
	if hits.Load() != before {
		t.Error("a site whose icon is known was asked again")
	}
	// A name that is not a site is never asked for anything.
	icons.Ask("192.168.1.1", nil)
	icons.Ask("localhost", nil)
	icons.Ask("", nil)
	time.Sleep(50 * time.Millisecond)
	if hits.Load() != before {
		t.Error("something that is not a site was asked for an icon")
	}
}

func TestNotchSiteIconsDoesNotKeepAskingASiteThatHasNone(t *testing.T) {
	var hits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(res http.ResponseWriter, req *http.Request) {
		hits.Add(1)
		http.NotFound(res, req)
	}))
	defer server.Close()
	icons := newNotchSiteIcons(t.TempDir())
	icons.scheme = "http"
	icons.proxy = nil // whatever this machine's environment says
	serverURL, _ := url.Parse(server.URL)
	icons.client = &http.Client{Timeout: 2 * time.Second, Transport: rewriteHost{to: serverURL.Host}}
	icons.Ask("none.example.com", func() { t.Error("it has no icon: nothing is done") })
	deadline := time.Now().Add(3 * time.Second)
	for hits.Load() < 3 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	time.Sleep(50 * time.Millisecond)
	first := hits.Load()
	icons.Ask("none.example.com", nil)
	time.Sleep(80 * time.Millisecond)
	if hits.Load() != first {
		t.Errorf("a site with no icon was asked again at once (%d then %d)", first, hits.Load())
	}
	if icons.Have("none.example.com") != nil {
		t.Error("an icon appeared from nowhere")
	}
}

// A fetch that found no icon says why in the log, once a run for each
// reason, and never which site. Without it, a site's icon that never came
// looked the same as a site that was never known (Chrome's own icon on the
// Mac run of 17 December 2026).
func TestNotchSiteIconsSayWhyThereIsNoIconOnceAndNeverTheSite(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(res http.ResponseWriter, req *http.Request) {
		if req.URL.Path == "/" {
			http.Error(res, "nope", http.StatusForbidden)
			return
		}
		http.NotFound(res, req)
	}))
	defer server.Close()
	icons := newNotchSiteIcons(t.TempDir())
	icons.scheme = "http"
	icons.proxy = nil // whatever this machine's environment says
	serverURL, _ := url.Parse(server.URL)
	icons.client = &http.Client{Timeout: 2 * time.Second, Transport: rewriteHost{to: serverURL.Host}}
	lines := make(chan string, 8)
	icons.out = func(line string) { lines <- line }
	icons.Ask("secret-clinic.example.com", nil)
	var line string
	select {
	case line = <-lines:
	case <-time.After(5 * time.Second):
		t.Fatal("no line for a site that has no icon")
	}
	if !strings.Contains(line, notchSiteIconRefused) || strings.Contains(line, "secret-clinic") || strings.Contains(line, serverURL.Host) {
		t.Fatalf("line %q", line)
	}
	icons.Ask("another-secret.example.com", nil)
	select {
	case again := <-lines:
		t.Fatalf("the same reason was written twice: %q", again)
	case <-time.After(300 * time.Millisecond):
	}
	// No answer at all is another reason. A cache of its own: the fetch
	// above may still be running, and reads its own cache's client.
	quiet := newNotchSiteIcons(t.TempDir())
	quiet.scheme = "http"
	quiet.proxy = nil // whatever this machine's environment says
	quiet.client = &http.Client{Timeout: 2 * time.Second, Transport: rewriteHost{to: "127.0.0.1:1"}}
	quiet.out = func(line string) { lines <- line }
	quiet.Ask("third.example.com", nil)
	select {
	case line = <-lines:
	case <-time.After(5 * time.Second):
		t.Fatal("no line for a site that did not answer")
	}
	if !strings.Contains(line, notchSiteIconNoAnswer) || strings.Contains(line, "third.example") || strings.Contains(line, "127.0.0.1") {
		t.Fatalf("line %q", line)
	}
}

// rewriteHost sends every request to the test's server, whatever site it names.
type rewriteHost struct{ to string }

func (r rewriteHost) RoundTrip(req *http.Request) (*http.Response, error) {
	clone := req.Clone(req.Context())
	if clone.Host == "" {
		// A redirect's request leaves Host to the address: keep the name.
		clone.Host = req.URL.Host
	}
	clone.URL.Scheme = "http"
	clone.URL.Host = r.to
	res, err := http.DefaultTransport.RoundTrip(clone)
	if res != nil {
		// As a real transport answers: for the request it was given, so a
		// page's own address is the site's, not the test server's.
		res.Request = req
	}
	return res, err
}

// A browser on the "never watch" list: "it sees nothing here" is also where
// the person is in it. Found by the audit of 1 December 2026: the title was
// held back and the site of every tab was told to the brain.
func TestNotchASiteInANeverWatchedProgramIsNotTold(t *testing.T) {
	never := []string{"firefox"}
	front := notchFront{App: "firefox", Name: "Firefox", Title: "Results - Lumen Clinic", Site: "lumen-clinic.example"}
	look := notchLookFor(front, never)
	if look != notchLookNever {
		t.Fatalf("the browser is on the list, and the look is %q", look)
	}
	if p := notchWherePayload(front, look, false, never); p["site"] != "" || p["title"] != "" {
		t.Errorf("a never-watched browser: the brain is told the site %q and the title %q", p["site"], p["title"])
	}
	// A site that is itself on the list is still told, in any browser: it has to be taken off by its name.
	listed := []string{"firefox", "site:lumen-clinic.example"}
	if p := notchWherePayload(front, notchLookFor(front, listed), false, listed); p["site"] != "lumen-clinic.example" || p["title"] != "" {
		t.Errorf("a site on the list: site %q, title %q", p["site"], p["title"])
	}
	if !notchNeverHasApp(never, "firefox") || notchNeverHasApp(never, "chrome") || notchNeverHasApp(never, "") || notchNeverHasApp([]string{"site:firefox"}, "firefox") {
		t.Error("which program is on the list by its own name is told wrongly")
	}
}

// On a Mac the program in front comes by its own name, "Safari", and the list
// holds keys, "safari". The browser is on the list whatever the case: its site
// is not asked and no icon is fetched for it.
func TestNotchANeverWatchedBrowserMatchesWhateverTheCase(t *testing.T) {
	never := notchNeverList([]string{"Safari"})
	for _, app := range []string{"Safari", "safari", "SAFARI", " Safari ", "/Applications/Safari.app"} {
		if !notchNeverHasApp(never, app) {
			t.Errorf("%q is on the list as %q and is not found there", app, never)
		}
		front := notchFront{App: app, Title: "Results - Lumen Clinic", Site: "lumen-clinic.example"}
		if look := notchLookFor(front, never); look != notchLookNever {
			t.Errorf("%q on the list: the look is %q, so its site icon is fetched", app, look)
		}
	}
	if notchNeverHasApp(never, "Chrome") || notchLookFor(notchFront{App: "Chrome", Site: "example.com"}, never) != notchLooking {
		t.Error("a browser that is not on the list is taken for one that is")
	}
}

// And through the object the platform feeds: going from tab to tab in that
// browser tells the brain nothing new.
func TestNotchTabsOfANeverWatchedBrowserAreNoNews(t *testing.T) {
	w := &NotchWhere{icons: map[string][]byte{}}
	var told []map[string]any
	w.SetNever([]string{"firefox"}, nil)
	w.Use(func(payload map[string]any, icon []byte) { told = append(told, payload) })
	w.SetFront(notchFront{App: "firefox", Name: "Firefox", Title: "one", Site: "lumen-clinic.example"}, nil)
	before := len(told)
	w.SetFront(notchFront{App: "firefox", Name: "Firefox", Title: "two", Site: "jobs.northwind.example"}, nil)
	for _, p := range told {
		if p["site"] != "" {
			t.Errorf("while it says it sees nothing here, the brain was told the site %q", p["site"])
		}
	}
	if len(told) != before {
		t.Errorf("a change of tab in a never-watched browser was told to the brain: %d events after it", len(told)-before)
	}
}

// The Mac's where cannot be built here. Its poll hands the notch an icon each
// time a password field or the title changes: that must be the site's own
// icon while the site it was read for is still in front, not the browser's
// (which replaced it at the first such change). A new app lets it go; a new
// page keeps it until its own site is read, and the icon is set with the
// site in one step, so the browser's icon never shows between the two.
func TestNotchMacWhereKeepsTheSiteIconAcrossThePoll(t *testing.T) {
	raw, err := os.ReadFile("notch_where_darwin.go")
	if err != nil {
		t.Fatal(err)
	}
	src := string(raw)
	for _, want := range []string{
		"if darwinWhereSiteIcon != nil {\n\t\t\t\ticon = darwinWhereSiteIcon",
		"siteIcon := darwinWhereAway.swap(darwinWherePid, darwinWhereSiteIcon, pid)\n\tif !notchIsBrowser(front.App) {",
		"darwinWhereFront, darwinWherePid, darwinWhereIcon = front, pid, icon\n\tdarwinWhereSiteIcon = siteIcon",
		"keep := reason == notchSiteTimeout && site == \"\" && again",
		"settled := notchMacSiteSettle(front, darwinWhereSiteIcon, said, had, site, keep, reason, never)",
		"darwinWhereFront = front\n\t\tdarwinWhereSiteIcon = siteIcon\n\t\tdarwinWhereMu.Unlock()",
		"darwinSiteIcons.Ask(site, func() { darwinWhereSiteIconCame(w, app, site) })",
		"darwinPageLines.say(kind, notchAnsweredIn(app, took, reason), time.Now())",
	} {
		if !strings.Contains(src, want) {
			t.Errorf("notch_where_darwin.go lacks %q", want)
		}
	}
	// A new title in the same browser keeps the site's icon until the
	// site is read for it: no flicker to the browser's icon, and none that
	// stays when the answer is slow.
	poll := src[strings.Index(src, "if title != front.Title {"):]
	poll = poll[:strings.Index(poll, "retitled = true")]
	if strings.Contains(poll, "darwinWhereSiteIcon = nil") {
		t.Error("a new title drops the site's icon before the site is read for it")
	}
	for _, want := range []string{
		"front.SiteOld = front.Site != \"\"",
	} {
		if !strings.Contains(src, want) {
			t.Errorf("notch_where_darwin.go lacks %q", want)
		}
	}
}
