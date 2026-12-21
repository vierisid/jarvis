package main

import (
	"bytes"
	"encoding/binary"
	"errors"
	"image"
	"image/color"
	"image/png"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"
)

// dibBits is the bitmap kind of icon picture at 1, 4, 8 or 32 bits a pixel:
// left half colour index 0 (or see-through at 32 bits), right half index 1
// (or c). The palette is index 0 white, index 1 c.
func dibBits(size, bits int, c color.NRGBA) []byte {
	colours := 0
	if bits <= 8 {
		colours = 2
	}
	head := make([]byte, 40)
	binary.LittleEndian.PutUint32(head[0:], 40)
	binary.LittleEndian.PutUint32(head[4:], uint32(size))
	binary.LittleEndian.PutUint32(head[8:], uint32(size*2))
	binary.LittleEndian.PutUint16(head[12:], 1)
	binary.LittleEndian.PutUint16(head[14:], uint16(bits))
	binary.LittleEndian.PutUint32(head[32:], uint32(colours))
	palette := []byte{}
	if colours > 0 {
		palette = []byte{255, 255, 255, 0, c.B, c.G, c.R, 0}
	}
	row := ((size*bits + 31) / 32) * 4
	pixels := make([]byte, row*size)
	for y := 0; y < size; y++ {
		for x := size / 2; x < size; x++ {
			switch bits {
			case 1:
				pixels[y*row+x/8] |= 0x80 >> (x % 8)
			case 4:
				pixels[y*row+x/2] |= 1 << (4 * (1 - x%2))
			case 8:
				pixels[y*row+x] = 1
			case 32:
				copy(pixels[y*row+4*x:], []byte{c.B, c.G, c.R, 255})
			}
		}
	}
	mask := make([]byte, ((size+31)/32)*4*size)
	return append(append(append(head, palette...), pixels...), mask...)
}

func TestNotchSiteIconICOReadsPNGAndEveryBitmapKind(t *testing.T) {
	red := color.NRGBA{R: 220, G: 30, B: 30, A: 255}
	blue := color.NRGBA{B: 255, A: 255}
	for name, data := range map[string][]byte{
		"PNG and bitmap, the bitmap the best size":  icoOf(pngOf(t, 16, blue), dibOf(48, red)),
		"bitmap and PNG, the PNG the best size":     icoOf(dibOf(16, blue), pngOf(t, 48, red)),
		"a 1 bit bitmap":                            icoOf(dibBits(32, 1, red)),
		"a 4 bit bitmap":                            icoOf(dibBits(32, 4, red)),
		"an 8 bit bitmap":                           icoOf(dibBits(32, 8, red)),
		"a 32 bit bitmap with its own transparency": icoOf(dibBits(32, 32, red)),
		// The best picture is broken: the next one is read instead.
		"a broken best picture": icoOf(pngOf(t, 16, red), append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 40)...)),
	} {
		out, err := notchSiteIconPNG(data)
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		img := decoded(t, out)
		if c := img.NRGBAAt(24, 16); c.R < 180 || c.B > 80 || c.A < 200 {
			t.Errorf("%s: the picture came out as %v", name, c)
		}
	}
	// The 32 bit one keeps its own see-through half; the paletted ones are solid.
	out, _ := notchSiteIconPNG(icoOf(dibBits(32, 32, red)))
	if c := decoded(t, out).NRGBAAt(4, 16); c.A > 40 {
		t.Errorf("a 32 bit bitmap's see-through half: %v", c)
	}
	out, _ = notchSiteIconPNG(icoOf(dibBits(32, 4, red)))
	if c := decoded(t, out).NRGBAAt(4, 16); c.A < 200 || c.R < 200 || c.G < 200 {
		t.Errorf("a 4 bit bitmap's white half: %v", c)
	}
	// The best size is the one nearest above what is drawn.
	pictures, err := icoEntries(icoOf(pngOf(t, 16, blue), pngOf(t, 256, blue), pngOf(t, 48, red), pngOf(t, 24, blue)))
	if err != nil || len(pictures) != 4 {
		t.Fatalf("%d pictures, %v", len(pictures), err)
	}
	if cfg, _ := png.DecodeConfig(bytes.NewReader(pictures[0])); cfg.Width != 48 {
		t.Errorf("tried first: %d wide, want 48", cfg.Width)
	}
	if cfg, _ := png.DecodeConfig(bytes.NewReader(pictures[3])); cfg.Width != 16 {
		t.Errorf("tried last: %d wide, want 16", cfg.Width)
	}
	// A bitmap of a kind not read (16 bits a pixel) is no icon and no panic.
	odd := dibOf(32, red)
	binary.LittleEndian.PutUint16(odd[14:], 16)
	if _, err := notchSiteIconPNG(icoOf(odd)); err == nil {
		t.Error("a 16 bit bitmap was taken for an icon")
	}
	short := dibBits(32, 8, red)[:60]
	if _, err := notchSiteIconPNG(icoOf(short)); err == nil {
		t.Error("a bitmap cut short was taken for an icon")
	}
}

func TestNotchIconIsSVG(t *testing.T) {
	for _, data := range []string{
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16"/></svg>`,
		"\ufeff  <?xml version=\"1.0\"?>\n<svg></svg>",
		"<!-- made by hand -->\n<svg></svg>",
		`<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" ""><svg></svg>`,
	} {
		if !notchIconIsSVG([]byte(data)) {
			t.Errorf("not taken for a drawing: %q", data)
		}
	}
	for _, data := range []string{
		`<html><body><svg></svg></body></html>`,
		`<!doctype html><svg></svg>`,
		"<!-- a page --><html><svg></svg>",
		"\x89PNG\r\n\x1a\n",
		"",
	} {
		if notchIconIsSVG([]byte(data)) {
			t.Errorf("taken for a drawing: %q", data)
		}
	}
}

// A vector drawing is never read, by anything: an SVG-only site shows the
// browser's icon. Nothing a site sends reaches a parser other than Go's.
func TestNotchSiteIconVectorIsNotRead(t *testing.T) {
	for _, svg := range []string{
		`<svg xmlns="http://www.w3.org/2000/svg"><rect width="16" height="16" fill="red"/></svg>`,
		"<?xml version=\"1.0\"?><svg><image href=\"file:///etc/passwd\"/></svg>",
	} {
		if _, _, err := notchSiteIconPNGKind([]byte(svg)); !errors.Is(err, errNotchSiteIconVector) {
			t.Errorf("a drawing: %v", err)
		}
	}
	src, err := os.ReadFile("notch_site.go")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat("notch_site_icon_darwin.go"); err == nil || strings.Contains(string(src), "notchSiteIconPlatform") {
		t.Error("a platform reader for site icons is back")
	}
}

// iconServer is a test site. Each path it is asked is written down, with the
// host it was asked for; paths not in give are not found.
type iconServer struct {
	mu    sync.Mutex
	asked []string
	give  map[string]func() []byte
}

func (s *iconServer) ServeHTTP(res http.ResponseWriter, req *http.Request) {
	s.mu.Lock()
	s.asked = append(s.asked, req.Host+req.URL.Path)
	give := s.give[req.URL.Path]
	s.mu.Unlock()
	if give == nil {
		http.NotFound(res, req)
		return
	}
	_, _ = res.Write(give())
}

func (s *iconServer) list() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string{}, s.asked...)
}

func testIcons(t *testing.T, site *iconServer, dir string) *notchSiteIcons {
	t.Helper()
	server := httptest.NewServer(site)
	t.Cleanup(server.Close)
	serverURL, _ := url.Parse(server.URL)
	icons := newNotchSiteIcons(dir)
	icons.scheme = "http"
	icons.proxy = nil // whatever this machine's environment says
	icons.client = &http.Client{Timeout: 2 * time.Second, Transport: rewriteHost{to: serverURL.Host}}
	icons.out = func(string) {}
	return icons
}

// waitAsked waits for a site's question to end: no longer being asked.
func waitAsked(t *testing.T, icons *notchSiteIcons, site string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		icons.mu.Lock()
		asking := icons.asking[site]
		icons.mu.Unlock()
		if !asking {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("the question never ended")
}

// The order: /favicon.ico, /apple-touch-icon.png, then the site's front page
// (its root, never the page the person is on) for the icons it names, in
// the order it names them, on any host over https (here a CDN, first).
func TestNotchSiteIconsLookupOrder(t *testing.T) {
	red := color.NRGBA{R: 220, G: 30, B: 30, A: 255}
	site := &iconServer{give: map[string]func() []byte{
		"/": func() []byte {
			return []byte(`<html><head>
<link rel="icon" href="https://cdn.other.test/icon.png">
<link rel="icon" type="image/svg+xml" href="/icon.svg">
<link rel="icon" href="//static.example.com/icon.png">
</head></html>`)
		},
		"/icon.png": func() []byte { return pngOf(t, 48, red) },
	}}
	icons := testIcons(t, site, t.TempDir())
	icons.Ask("example.com", nil)
	waitAsked(t, icons, "example.com")
	want := []string{"example.com/favicon.ico", "example.com/apple-touch-icon.png", "example.com/", "cdn.other.test/icon.png"}
	if got := site.list(); !reflect.DeepEqual(got, want) {
		t.Errorf("asked\n got  %v\n want %v", got, want)
	}
	if icons.Have("example.com") == nil {
		t.Error("no icon kept")
	}

	// The touch icon, when there is one, is enough: the page is not read.
	touch := &iconServer{give: map[string]func() []byte{"/apple-touch-icon.png": func() []byte { return pngOf(t, 180, red) }}}
	icons = testIcons(t, touch, t.TempDir())
	icons.Ask("example.com", nil)
	waitAsked(t, icons, "example.com")
	if got := touch.list(); !reflect.DeepEqual(got, []string{"example.com/favicon.ico", "example.com/apple-touch-icon.png"}) {
		t.Errorf("asked %v", got)
	}

	// A vector drawing is never followed.
	drawn := &iconServer{give: map[string]func() []byte{
		"/": func() []byte {
			return []byte(`<link rel="icon" href="/icon.svg"><link rel="icon" type="image/svg+xml" href="/i">`)
		},
		"/icon.svg": func() []byte { return []byte(`<svg xmlns="http://www.w3.org/2000/svg"></svg>`) },
	}}
	icons = testIcons(t, drawn, t.TempDir())
	icons.Ask("drawn.example.com", nil)
	waitAsked(t, icons, "drawn.example.com")
	if got := drawn.list(); len(got) != 3 || icons.Have("drawn.example.com") != nil {
		t.Errorf("asked %v", got)
	}
}

// A redirect from https to anything else is not followed; one to another
// host over https is (mail.google.com sends its icon to gstatic.com), and
// a fifth is not.
func TestNotchSiteRedirectStaysOnHTTPS(t *testing.T) {
	req := func(raw string) *http.Request {
		r, _ := http.NewRequest(http.MethodGet, raw, nil)
		return r
	}
	start := []*http.Request{req("https://example.com/favicon.ico")}
	for _, to := range []string{"https://www.example.com/favicon.ico", "https://ssl.gstatic.com/ui/v1/icons/mail/favicon.ico", "https://cdn.other.test/i.png"} {
		next := req(to)
		next.Header.Set("Referer", "https://example.com/favicon.ico")
		if err := notchSiteRedirect(next, start); err != nil {
			t.Errorf("a redirect to %s was refused: %v", to, err)
		}
		if got := next.Header.Get("Referer"); got != "" {
			t.Errorf("a redirect to %s says where it came from: %q", to, got)
		}
	}
	for _, to := range []string{"http://example.com/favicon.ico", "http://cdn.other.test/i.png", "ftp://cdn.other.test/i.png"} {
		if !errors.Is(notchSiteRedirect(req(to), start), errNotchSiteOffHTTPS) {
			t.Errorf("a redirect from https to %s was followed", to)
		}
	}
	// Off https at any hop, not only the first.
	two := []*http.Request{start[0], req("https://cdn.other.test/a")}
	if !errors.Is(notchSiteRedirect(req("http://cdn.other.test/b"), two), errNotchSiteOffHTTPS) {
		t.Error("a second hop off https was followed")
	}
	four := []*http.Request{start[0], start[0], start[0], start[0]}
	if notchSiteRedirect(req("https://example.com/x"), four[:3]) != nil {
		t.Error("a fourth redirect was refused")
	}
	if !errors.Is(notchSiteRedirect(req("https://example.com/x"), four), errNotchSiteTooManyHops) {
		t.Error("a fifth redirect was followed")
	}
}

// A site that has no icon is left alone for a day, across a new start, and
// asked again after. One that did not answer at all, for an hour, and a new
// start asks it again.
func TestNotchSiteIconsNoneIsKeptForADay(t *testing.T) {
	dir := t.TempDir()
	site := &iconServer{}
	icons := testIcons(t, site, dir)
	clock := time.Now()
	var clockMu sync.Mutex
	now := func() time.Time { clockMu.Lock(); defer clockMu.Unlock(); return clock }
	advance := func(d time.Duration) { clockMu.Lock(); clock = clock.Add(d); clockMu.Unlock() }
	icons.now = now
	icons.Ask("none.example.com", nil)
	waitAsked(t, icons, "none.example.com")
	first := len(site.list())
	if first != 3 {
		t.Fatalf("asked %v", site.list())
	}
	if _, err := os.Stat(icons.noneFile("none.example.com")); err != nil {
		t.Fatalf("no mark on disk: %v", err)
	}
	advance(23 * time.Hour)
	icons.Ask("none.example.com", nil)
	waitAsked(t, icons, "none.example.com")
	// A new start reads the mark.
	fresh := testIcons(t, site, dir)
	fresh.now = now
	fresh.Ask("none.example.com", nil)
	waitAsked(t, fresh, "none.example.com")
	if n := len(site.list()); n != first {
		t.Fatalf("asked again within the day: %d questions after %d", n, first)
	}
	advance(2 * time.Hour)
	icons.Ask("none.example.com", nil)
	waitAsked(t, icons, "none.example.com")
	if n := len(site.list()); n != 2*first {
		t.Fatalf("not asked again after a day: %d questions", n)
	}

	// No answer: an hour, in memory only.
	quiet := testIcons(t, site, dir)
	quiet.now = now
	quiet.client = &http.Client{Timeout: time.Second, Transport: rewriteHost{to: "127.0.0.1:1"}}
	quiet.Ask("quiet.example.com", nil)
	waitAsked(t, quiet, "quiet.example.com")
	quiet.mu.Lock()
	until := quiet.none["quiet.example.com"]
	quiet.mu.Unlock()
	if d := until.Sub(now()); d != notchSiteIconQuietFor {
		t.Errorf("a site that did not answer is left alone for %v", d)
	}
	if _, err := os.Stat(quiet.noneFile("quiet.example.com")); err == nil {
		t.Error("a site that did not answer is marked on disk")
	}
}

// A site that once had no icon and now has one: the mark goes.
func TestNotchSiteIconsAnIconClearsTheMark(t *testing.T) {
	dir := t.TempDir()
	red := color.NRGBA{R: 220, G: 30, B: 30, A: 255}
	site := &iconServer{give: map[string]func() []byte{"/favicon.ico": func() []byte { return icoOf(pngOf(t, 32, red)) }}}
	icons := testIcons(t, site, dir)
	icons.tidy()
	if err := os.WriteFile(icons.noneFile("back.example.com"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-2 * notchSiteIconNoneFor)
	_ = os.Chtimes(icons.noneFile("back.example.com"), old, old)
	done := make(chan struct{}, 1)
	icons.Ask("back.example.com", func() { done <- struct{}{} })
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("no icon")
	}
	if _, err := os.Stat(icons.noneFile("back.example.com")); err == nil {
		t.Error("the old mark stayed")
	}
}

// Where an icon was had is written once for each place and kind, and never
// the site.
func TestNotchSiteIconsSayWhereTheIconWasHadNeverTheSite(t *testing.T) {
	red := color.NRGBA{R: 220, G: 30, B: 30, A: 255}
	site := &iconServer{give: map[string]func() []byte{"/favicon.ico": func() []byte { return icoOf(dibOf(32, red)) }}}
	server := httptest.NewServer(site)
	defer server.Close()
	serverURL, _ := url.Parse(server.URL)
	icons := newNotchSiteIcons(t.TempDir())
	icons.scheme = "http"
	icons.proxy = nil // whatever this machine's environment says
	icons.client = &http.Client{Timeout: 2 * time.Second, Transport: rewriteHost{to: serverURL.Host}}
	var mu sync.Mutex
	var lines []string
	icons.out = func(line string) { mu.Lock(); lines = append(lines, line); mu.Unlock() }
	for _, s := range []string{"private-clinic.example.com", "second.example.com"} {
		done := make(chan struct{}, 1)
		icons.Ask(s, func() { done <- struct{}{} })
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			t.Fatal("no icon")
		}
	}
	mu.Lock()
	defer mu.Unlock()
	if len(lines) != 1 || !strings.Contains(lines[0], "/favicon.ico, ico") {
		t.Fatalf("lines %q", lines)
	}
	for _, line := range lines {
		if strings.Contains(line, "clinic") || strings.Contains(line, "example") || strings.Contains(line, serverURL.Host) {
			t.Errorf("a line names the site: %q", line)
		}
	}
}

// image.Decode reads what sites serve: WebP among them, not only PNG.
func TestNotchSiteIconFormatsAreRegistered(t *testing.T) {
	// The smallest WebP there is: a lossless 1x1. Too small for an icon,
	// so the error must be about its size, not "unknown format".
	webp := []byte("RIFF\x1a\x00\x00\x00WEBPVP8L\x0d\x00\x00\x00\x2f\x00\x00\x00\x10\x07\x10\x11\x11\x88\x88\xfe\x07\x00")
	_, format, err := image.Decode(bytes.NewReader(webp))
	if err != nil || format != "webp" {
		t.Fatalf("a WebP: %q, %v", format, err)
	}
	if _, err := notchSiteIconPNG(webp); err == nil || !strings.Contains(err.Error(), "1x1") {
		t.Errorf("a 1x1 WebP: %v", err)
	}
}

func TestNotchSiteBlockedIP(t *testing.T) {
	for _, ip := range []string{"127.0.0.1", "127.8.9.1", "::1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254",
		"100.64.0.1", "100.127.255.255", "0.0.0.0", "0.1.2.3", "::", "fc00::1", "fd12:3456::1", "fe80::1", "224.0.0.1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "192.0.0.8"} {
		if !notchSiteBlockedIP(net.ParseIP(ip)) {
			t.Errorf("%s is asked", ip)
		}
	}
	for _, ip := range []string{"93.184.215.14", "1.1.1.1", "100.128.0.1", "172.32.0.1", "2606:4700::1111"} {
		if notchSiteBlockedIP(net.ParseIP(ip)) {
			t.Errorf("%s is refused", ip)
		}
	}
	if notchSiteDialControl("tcp4", "127.0.0.1:443", nil) == nil || notchSiteDialControl("tcp6", "[fd00::1]:443", nil) == nil {
		t.Error("the dial check lets a local address through")
	}
	if notchSiteDialControl("tcp4", "93.184.215.14:443", nil) != nil {
		t.Error("the dial check refuses a public address")
	}
}

// The client an icon is fetched with never reaches this machine, whatever a
// name resolves to: the check is on the address dialled.
func TestNotchSiteIconsClientNeverDialsThisMachine(t *testing.T) {
	var hits int
	var mu sync.Mutex
	server := httptest.NewServer(http.HandlerFunc(func(res http.ResponseWriter, req *http.Request) {
		mu.Lock()
		hits++
		mu.Unlock()
	}))
	defer server.Close()
	icons := newNotchSiteIcons(t.TempDir())
	_, port, _ := net.SplitHostPort(strings.TrimPrefix(server.URL, "http://"))
	// "localhost" resolves to this machine as a hostile name would.
	for _, address := range []string{server.URL + "/favicon.ico", "http://localhost:" + port + "/favicon.ico"} {
		if _, _, err := icons.get(address, notchSiteReadLimit, true); err == nil {
			t.Errorf("%s was fetched", address)
		}
	}
	mu.Lock()
	defer mu.Unlock()
	if hits != 0 {
		t.Errorf("this machine was asked %d times", hits)
	}
}

// The folder of an older Jarvis named its files by the site. At the first
// look they are renamed by the hash (an icon) or removed (a mark of none),
// and anything a month old goes.
func TestNotchSiteIconsTidyTheFolder(t *testing.T) {
	dir := t.TempDir()
	red := color.NRGBA{R: 220, G: 30, B: 30, A: 255}
	icon, err := notchSiteIconPNG(pngOf(t, 32, red))
	if err != nil {
		t.Fatal(err)
	}
	write := func(name string, data []byte, age time.Duration) {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, data, 0o600); err != nil {
			t.Fatal(err)
		}
		at := time.Now().Add(-age)
		_ = os.Chtimes(path, at, at)
	}
	write("old-clinic.example.com.png", icon, time.Hour)
	write("stale.example.com.png", icon, 40*24*time.Hour)
	write("gone.example.com.none", nil, time.Hour)
	write("notes.txt", []byte("x"), time.Hour)
	icons := newNotchSiteIcons(dir)
	icons.tidy()
	write(icons.name("month.example.com")+".png", icon, 31*24*time.Hour)
	write(icons.name("fresh.example.com")+".none", nil, time.Hour)
	// A second instance on the same folder: the same key, and it tidies.
	again := newNotchSiteIcons(dir)
	if again.Have("old-clinic.example.com") == nil {
		t.Error("an icon kept by its site's name was lost")
	}
	if again.name("x.example.com") != icons.name("x.example.com") {
		t.Error("the key changed between starts")
	}
	names := map[string]bool{}
	entries, _ := os.ReadDir(dir)
	for _, e := range entries {
		names[e.Name()] = true
		if strings.Contains(e.Name(), "example") {
			t.Errorf("still named by its site: %q", e.Name())
		}
	}
	want := map[string]bool{"key": true, "notes.txt": true, icons.name("old-clinic.example.com") + ".png": true, icons.name("fresh.example.com") + ".none": true}
	if !reflect.DeepEqual(names, want) {
		t.Errorf("the folder holds %v\nwant %v", names, want)
	}
	info, err := os.Stat(filepath.Join(dir, "key"))
	if err != nil || info.Size() != 32 {
		t.Fatalf("the key: %v %v", info, err)
	}
	// Windows has no POSIX modes: Go says 0666 for any file there.
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Errorf("the key's mode: %v", info.Mode().Perm())
	}
}

// While a proxy is set no site icon is fetched at all: never around the
// proxy (a person on Tor or a VPN would show every site their own address),
// and never through it. Said once a run, never the site.
func TestNotchSiteIconsAreNotFetchedWhileAProxyIsSet(t *testing.T) {
	red := color.NRGBA{R: 220, G: 30, B: 30, A: 255}
	site := &iconServer{give: map[string]func() []byte{"/favicon.ico": func() []byte { return icoOf(pngOf(t, 32, red)) }}}
	icons := testIcons(t, site, t.TempDir())
	var mu sync.Mutex
	var lines []string
	icons.out = func(line string) { mu.Lock(); lines = append(lines, line); mu.Unlock() }
	proxy, _ := url.Parse("socks5://127.0.0.1:9050")
	var asked []string
	icons.proxy = func(req *http.Request) (*url.URL, error) {
		mu.Lock()
		asked = append(asked, req.URL.Host)
		mu.Unlock()
		return proxy, nil
	}
	for _, s := range []string{"hidden-clinic.example.com", "second.example.com"} {
		icons.Ask(s, func() { t.Error("an icon was fetched while a proxy is set") })
		waitAsked(t, icons, s)
	}
	time.Sleep(50 * time.Millisecond)
	if got := site.list(); len(got) != 0 {
		t.Errorf("the site was asked while a proxy is set: %v", got)
	}
	mu.Lock()
	if len(asked) != 2 || asked[0] != "hidden-clinic.example.com" {
		t.Errorf("the proxy was asked about %v", asked)
	}
	if len(lines) != 1 || lines[0] != notchSiteIconProxyLine || strings.Contains(lines[0], "example") {
		t.Errorf("lines %q", lines)
	}
	mu.Unlock()
	// A proxy that cannot be read counts as one.
	icons.proxy = func(*http.Request) (*url.URL, error) { return nil, errors.New("bad proxy setting") }
	icons.Ask("third.example.com", nil)
	waitAsked(t, icons, "third.example.com")
	// No proxy: fetched.
	icons.proxy = func(*http.Request) (*url.URL, error) { return nil, nil }
	done := make(chan struct{}, 1)
	icons.Ask("fourth.example.com", func() { done <- struct{}{} })
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("no proxy, and no icon")
	}
	if got := site.list(); len(got) != 1 || got[0] != "fourth.example.com/favicon.ico" {
		t.Errorf("asked %v", got)
	}
	// The real one reads the environment.
	if reflect.ValueOf(newNotchSiteIcons(t.TempDir()).proxy).Pointer() != reflect.ValueOf(http.ProxyFromEnvironment).Pointer() {
		t.Error("the proxy is not read from the environment")
	}
}

// A site may keep its icon on another domain: a redirect from /favicon.ico
// (mail.google.com sends it to gstatic.com), or a <link> on its front page
// to a CDN. Both are followed over https, and that domain is asked. A
// redirect into the clear is not, and counts as the site answering with an
// error, never as no answer.
func TestNotchSiteIconsAnotherDomainTheSitePointsToIsAsked(t *testing.T) {
	red := color.NRGBA{R: 220, G: 30, B: 30, A: 255}
	cases := []struct {
		name  string
		route func(t *testing.T, res http.ResponseWriter, req *http.Request) bool
		want  string // why there is none, "" for an icon
		where string
		asked []string
	}{
		{"a gmail-like redirect to another host", func(t *testing.T, res http.ResponseWriter, req *http.Request) bool {
			if req.Host == "mail.example.com" && req.URL.Path == "/favicon.ico" {
				http.Redirect(res, req, "https://ssl.static.test/mail/favicon.ico", http.StatusMovedPermanently)
				return true
			}
			if req.Host == "ssl.static.test" && req.URL.Path == "/mail/favicon.ico" {
				_, _ = res.Write(pngOf(t, 32, red))
				return true
			}
			return false
		}, "", "/favicon.ico, png", []string{"mail.example.com/favicon.ico", "ssl.static.test/mail/favicon.ico"}},
		{"a CDN icon its front page names", func(t *testing.T, res http.ResponseWriter, req *http.Request) bool {
			if req.Host == "shop.example.com" && req.URL.Path == "/" {
				_, _ = res.Write([]byte(`<link rel="icon" href="//cdn.other.test/shop/i.png"><link rel="icon" href="http://plain.other.test/i.png">`))
				return true
			}
			if req.Host == "cdn.other.test" && req.URL.Path == "/shop/i.png" {
				_, _ = res.Write(pngOf(t, 64, red))
				return true
			}
			return false
		}, "", "an icon its front page names, png", []string{"shop.example.com/favicon.ico", "shop.example.com/apple-touch-icon.png", "shop.example.com/", "cdn.other.test/shop/i.png"}},
		{"a redirect into the clear", func(t *testing.T, res http.ResponseWriter, req *http.Request) bool {
			if req.Host == "plain.example.com" {
				http.Redirect(res, req, "http://cdn.other.test"+req.URL.Path, http.StatusFound)
				return true
			}
			return false
		}, notchSiteIconRefused, "", []string{"plain.example.com/favicon.ico", "plain.example.com/apple-touch-icon.png", "plain.example.com/"}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			var mu sync.Mutex
			var asked []string
			server := httptest.NewServer(http.HandlerFunc(func(res http.ResponseWriter, req *http.Request) {
				mu.Lock()
				asked = append(asked, req.Host+req.URL.Path)
				mu.Unlock()
				if ref := req.Header.Get("Referer"); ref != "" {
					t.Errorf("%s%s was told where the request came from: %q", req.Host, req.URL.Path, ref)
				}
				if !c.route(t, res, req) {
					http.NotFound(res, req)
				}
			}))
			defer server.Close()
			serverURL, _ := url.Parse(server.URL)
			icons := newNotchSiteIcons(t.TempDir())
			// Asked over https as a real site is; the test's transport
			// carries it to the server in the clear.
			icons.proxy = nil
			// The real client, redirect rule and all; only where it connects is the test's.
			icons.client.Transport = rewriteHost{to: serverURL.Host}
			site := strings.SplitN(c.asked[0], "/", 2)[0]
			icon, why, where := icons.fetch(site)
			if why != c.want || (c.want == "") != (icon != nil) || where != c.where {
				t.Errorf("fetch: icon %d bytes, why %q want %q, where %q want %q", len(icon), why, c.want, where, c.where)
			}
			mu.Lock()
			defer mu.Unlock()
			if !reflect.DeepEqual(asked, c.asked) {
				t.Errorf("asked\n got  %v\n want %v", asked, c.asked)
			}
		})
	}
	// Error statuses before a front page that does not answer: the site
	// answered, with errors.
	server := httptest.NewServer(http.HandlerFunc(func(res http.ResponseWriter, req *http.Request) {
		if req.URL.Path == "/" {
			hj, ok := res.(http.Hijacker)
			if ok {
				conn, _, _ := hj.Hijack()
				_ = conn.Close()
			}
			return
		}
		http.NotFound(res, req)
	}))
	defer server.Close()
	serverURL, _ := url.Parse(server.URL)
	icons := newNotchSiteIcons(t.TempDir())
	icons.scheme = "http"
	icons.proxy = nil
	icons.client = &http.Client{Timeout: 2 * time.Second, CheckRedirect: notchSiteRedirect, Transport: rewriteHost{to: serverURL.Host}}
	if _, why, _ := icons.fetch("errors.example.com"); why != notchSiteIconRefused {
		t.Errorf("404s then a cut front page: why %q, want %q", why, notchSiteIconRefused)
	}
}

// Every hop of a redirect is checked at connect time, on the address
// dialled, whatever host it names: one to a name that resolves to this
// machine or the local network is never dialled, and the site counts as
// having answered (it sent the redirect), never as silent.
func TestNotchSiteIconsARedirectNeverReachesThisMachine(t *testing.T) {
	red := color.NRGBA{R: 220, G: 30, B: 30, A: 255}
	var mu sync.Mutex
	var inside int
	local := httptest.NewServer(http.HandlerFunc(func(res http.ResponseWriter, req *http.Request) {
		mu.Lock()
		inside++
		mu.Unlock()
		_, _ = res.Write(pngOf(t, 32, red))
	}))
	defer local.Close()
	_, localPort, _ := net.SplitHostPort(strings.TrimPrefix(local.URL, "http://"))
	site := httptest.NewServer(http.HandlerFunc(func(res http.ResponseWriter, req *http.Request) {
		host, port, _ := net.SplitHostPort(req.Host)
		switch host {
		case "loop.example.com":
			http.Redirect(res, req, "http://inside.test:"+localPort+"/icon.png", http.StatusFound)
		case "lan.example.com":
			http.Redirect(res, req, "http://router.test/icon.png", http.StatusFound)
		case "ok.example.com":
			http.Redirect(res, req, "http://cdn.test:"+port+"/icon.png", http.StatusFound)
		case "cdn.test":
			_, _ = res.Write(pngOf(t, 32, red))
		default:
			http.NotFound(res, req)
		}
	}))
	defer site.Close()
	siteAddr := strings.TrimPrefix(site.URL, "http://")
	_, sitePort, _ := net.SplitHostPort(siteAddr)
	// A stand-in for DNS: the sites and the CDN are the test's server (the one
	// address let through), inside.test is this machine on another port, and
	// router.test a private address on the local network.
	names := map[string]string{"loop.example.com": "127.0.0.1", "lan.example.com": "127.0.0.1", "ok.example.com": "127.0.0.1", "cdn.test": "127.0.0.1",
		"inside.test": "127.0.0.1", "router.test": "192.168.1.1"}
	transport := notchSiteTransportWith(notchSiteDialSeam{
		resolve: func(host string) string { return names[host] },
		allow:   net.JoinHostPort("127.0.0.1", sitePort),
	})
	defer transport.CloseIdleConnections()
	icons := newNotchSiteIcons(t.TempDir())
	icons.scheme = "http" // the test's server has no certificate
	icons.proxy = nil
	icons.client = &http.Client{Timeout: 2 * time.Second, CheckRedirect: notchSiteRedirect, Transport: transport}
	at := func(host string) string { return "http://" + host + ":" + sitePort + "/favicon.ico" }
	for _, host := range []string{"loop.example.com", "lan.example.com"} {
		_, _, err := icons.get(at(host), notchSiteReadLimit, true)
		if err == nil || notchSiteIconWhy(err) != notchSiteIconOnwardQuiet {
			t.Errorf("%s: a redirect to this machine or the local network: %v (%q)", host, err, notchSiteIconWhy(err))
		}
	}
	if data, _, err := icons.get(at("ok.example.com"), notchSiteReadLimit, true); err != nil || len(data) == 0 {
		t.Errorf("a redirect to a public host was not followed: %v", err)
	}
	mu.Lock()
	defer mu.Unlock()
	if inside != 0 {
		t.Errorf("this machine was asked %d times", inside)
	}
}

// The proxy rule is asked for every place, not only the site. With NO_PROXY
// exempting the site but not the CDN it points to, the CDN is never asked
// directly (that would go around the proxy the environment names for it):
// neither by a redirect nor by a link. The site is, and the reason is kept
// in memory only, as a new start may have no proxy.
func TestNotchSiteIconsAPlaceBehindAProxyIsNotAsked(t *testing.T) {
	cases := []struct {
		name  string
		site  string
		route func(res http.ResponseWriter, req *http.Request) bool
		asked []string
	}{
		{"a redirect to the CDN", "intranet.example.com", func(res http.ResponseWriter, req *http.Request) bool {
			if req.Host == "intranet.example.com" && req.URL.Path == "/favicon.ico" {
				http.Redirect(res, req, "https://cdn.other.test/favicon.ico", http.StatusFound)
				return true
			}
			return false
		}, []string{"intranet.example.com/favicon.ico", "intranet.example.com/apple-touch-icon.png", "intranet.example.com/"}},
		{"a link to the CDN", "wiki.example.com", func(res http.ResponseWriter, req *http.Request) bool {
			if req.Host == "wiki.example.com" && req.URL.Path == "/" {
				_, _ = res.Write([]byte(`<link rel="icon" href="https://cdn.other.test/i.png">`))
				return true
			}
			return false
		}, []string{"wiki.example.com/favicon.ico", "wiki.example.com/apple-touch-icon.png", "wiki.example.com/"}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			var mu sync.Mutex
			var asked, lines []string
			server := httptest.NewServer(http.HandlerFunc(func(res http.ResponseWriter, req *http.Request) {
				mu.Lock()
				asked = append(asked, req.Host+req.URL.Path)
				mu.Unlock()
				if !c.route(res, req) {
					http.NotFound(res, req)
				}
			}))
			defer server.Close()
			serverURL, _ := url.Parse(server.URL)
			dir := t.TempDir()
			icons := newNotchSiteIcons(dir)
			icons.client.Transport = rewriteHost{to: serverURL.Host}
			icons.out = func(line string) { mu.Lock(); lines = append(lines, line); mu.Unlock() }
			proxy, _ := url.Parse("http://proxy.corp.test:3128")
			// HTTPS_PROXY set, NO_PROXY=<the site>.
			icons.proxy = func(req *http.Request) (*url.URL, error) {
				if req.URL.Hostname() == c.site {
					return nil, nil
				}
				return proxy, nil
			}
			done := make(chan struct{}, 1)
			if got := icons.Ask(c.site, func() { done <- struct{}{} }); got != notchSiteAskStarted {
				t.Fatalf("ask: %q", got)
			}
			waitAsked(t, icons, c.site)
			select {
			case <-done:
				t.Fatal("an icon was had around the proxy")
			default:
			}
			mu.Lock()
			defer mu.Unlock()
			if !reflect.DeepEqual(asked, c.asked) {
				t.Errorf("asked\n got  %v\n want %v", asked, c.asked)
			}
			if got := icons.Ask(c.site, nil); got != "no icon ("+notchSiteIconProxied+")" {
				t.Errorf("asked again: %q", got)
			}
			if len(lines) == 0 || lines[0] != notchSiteIconProxyLine {
				t.Errorf("lines %q", lines)
			}
			for _, line := range lines {
				if strings.Contains(line, "example") || strings.Contains(line, "other.test") {
					t.Errorf("a line names a host: %q", line)
				}
			}
			if marks, _ := filepath.Glob(filepath.Join(dir, "*.none")); len(marks) != 0 {
				t.Errorf("kept on disk: %v", marks)
			}
		})
	}
}
