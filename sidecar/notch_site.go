package main

// Which site, when the app in front is a browser.
//
// "Chrome" says little about where a person is. The site says it: so in a
// browser the notch shows the site's own icon, "What I see" names the site,
// a bank is known by its address and not guessed from a title, and a person
// can say "never watch this site".
//
// How the site is known: the browser's own address bar is read, the way any
// control of any program is read (notch_where_windows.go). The page is never
// entered for it. Of what the bar holds only the site is kept, "github.com":
// not the page, not what follows a "?". An address can carry a name, a search
// or a key, and none of that is needed here, so none of it leaves the function
// that reads the bar.
//
// Where the icon comes from: the site itself, asked once and kept on this
// machine (~/.jarvis/site-icons). Never a lookup service: that would tell a
// third party every site the person opens. Nothing is asked while the notch
// looks away, and nothing of a site on the "never watch" list.
//
// This file has no platform calls in it: reading an address, the rules, and
// fetching and drawing an icon. It is tested on every platform.

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"image"
	_ "image/gif" // sites serve icons in these too
	_ "image/jpeg"
	"image/png"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

// The programs that are browsers, by the name the list would hold them under.
var notchBrowsers = map[string]bool{
	"chrome": true, "msedge": true, "brave": true, "firefox": true, "vivaldi": true, "opera": true, "chromium": true,
	"arc": true, "zen": true, "librewolf": true, "waterfox": true,
	// As the Mac names them.
	"google chrome": true, "microsoft edge": true, "brave browser": true, "safari": true,
}

func notchIsBrowser(app string) bool { return notchBrowsers[notchAppKey(app)] }

var notchHostShape = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,24}$`)

// notchSiteOf is the site an address bar's text names, or "" when it names
// none: a search being typed, a page of the browser itself, a file, a machine
// on the local network by its number. Only the site is returned, never the
// rest of the address.
func notchSiteOf(address string) string {
	address = strings.TrimSpace(address)
	if address == "" || strings.ContainsAny(address, " \t\r\n") || len(address) > 4096 {
		return ""
	}
	lower := strings.ToLower(address)
	if i := strings.Index(lower, "://"); i >= 0 {
		if scheme := lower[:i]; scheme != "http" && scheme != "https" {
			return ""
		}
		lower = lower[i+3:]
	} else if regexp.MustCompile(`^[a-z][a-z0-9+.-]*:[^0-9/]`).MatchString(lower) {
		// "about:blank", "chrome:settings", "mailto:": something, but not a site.
		return ""
	}
	if i := strings.IndexAny(lower, "/?#"); i >= 0 {
		lower = lower[:i]
	}
	if i := strings.LastIndex(lower, "@"); i >= 0 {
		lower = lower[i+1:]
	}
	if host, _, err := net.SplitHostPort(lower); err == nil {
		lower = host
	}
	lower = strings.TrimSuffix(strings.TrimPrefix(lower, "www."), ".")
	if len(lower) > 253 || !notchHostShape.MatchString(lower) {
		return ""
	}
	return lower
}

// notchSiteEntry is a site as the "never watch" list holds it. Apps are held
// by their program's name; a site is told apart by this mark in front.
const notchSiteMark = "site:"

func notchSiteEntry(site string) string { return notchSiteMark + site }

// notchNeverHasSite says whether a site is on the list, itself or as part of
// a site that is: "never watch google.com" covers mail.google.com.
func notchNeverHasSite(never []string, site string) bool {
	if site == "" {
		return false
	}
	for _, entry := range never {
		if !strings.HasPrefix(entry, notchSiteMark) {
			continue
		}
		listed := entry[len(notchSiteMark):]
		if site == listed || strings.HasSuffix(site, "."+listed) {
			return true
		}
	}
	return false
}

// A bank by its address. Words that are part of a bank's own name, and the
// names of those that do not say "bank". With an address there is no guessing
// from a title, so names that are also ordinary words are safe here: "wise"
// is only wise.com.
var (
	notchBankSiteWords = regexp.MustCompile(`bank|banca|banco|banque|sparkasse|creditunion`)
	notchBankSiteNames = map[string]bool{
		"paypal": true, "revolut": true, "wise": true, "n26": true, "monzo": true, "bunq": true, "qonto": true, "hype": true,
		"intesasanpaolo": true, "unicredit": true, "fineco": true, "mediolanum": true, "bper": true, "mps": true, "widiba": true,
		"illimity": true, "credem": true, "sella": true, "poste": true, "postepay": true, "americanexpress": true,
		"chase": true, "jpmorgan": true, "wellsfargo": true, "citi": true, "capitalone": true, "hsbc": true, "barclays": true,
		"lloyds": true, "natwest": true, "santander": true, "bbva": true, "caixa": true, "ing": true, "abnamro": true,
		"bnpparibas": true, "societegenerale": true, "credit-agricole": true, "ubs": true, "credit-suisse": true, "raiffeisen": true,
		"nordea": true, "seb": true, "fidelity": true, "schwab": true, "vanguard": true, "degiro": true, "etoro": true,
		"traderepublic": true, "interactivebrokers": true, "coinbase": true, "binance": true, "kraken": true,
	}
	notchBankSiteHosts = map[string]bool{"dashboard.stripe.com": true, "pay.google.com": true, "wallet.google.com": true}
)

// notchBankSite says whether a site is a bank's.
func notchBankSite(site string) bool {
	if site == "" {
		return false
	}
	if notchBankSiteHosts[site] {
		return true
	}
	labels := strings.Split(site, ".")
	// Every part but the last, which is the country or ".com".
	for _, label := range labels[:len(labels)-1] {
		if notchBankSiteNames[label] || notchBankSiteWords.MatchString(label) {
			return true
		}
	}
	return false
}

// ── The site's icon ──────────────────────────────────────────────────

// How big an icon is drawn, the most that is read of an icon a site sends,
// and the most that is read of its front page: the icons a page names are in
// its head, at the top.
const (
	notchSiteIconSize  = 32
	notchSiteReadLimit = 400 << 10
	notchSitePageLimit = 64 << 10
)

// How long a site that gave no icon is left alone. One that answered and has
// none in a form that is read, or answered with an error, for a day, kept on
// disk so a new start does not ask it again. One that did not answer at all
// for an hour, and only in memory: the network may have been down.
const (
	notchSiteIconNoneFor  = 24 * time.Hour
	notchSiteIconQuietFor = time.Hour
)

// notchSiteIconPlatform draws what Go does not read into a PNG of size by
// size: on the Mac, NSImage, which reads vector drawings (SVG) and every kind
// of .ico and bitmap. nil where there is no such reader: there a vector
// drawing is not an icon.
var notchSiteIconPlatform func(data []byte, size int) ([]byte, error)

var errNotchSiteIconVector = errors.New("a vector drawing, and nothing here draws one")

// notchIconIsSVG says whether what a site sent is a vector drawing: an <svg>
// document, maybe behind an XML prolog, a doctype or a comment. A web page
// that has an <svg> in it is not one.
func notchIconIsSVG(data []byte) bool {
	head := data
	if len(head) > 1024 {
		head = head[:1024]
	}
	text := strings.ToLower(strings.TrimSpace(strings.TrimPrefix(string(head), "\ufeff")))
	if strings.HasPrefix(text, "<svg") {
		return true
	}
	if !strings.HasPrefix(text, "<?xml") && !strings.HasPrefix(text, "<!--") && !strings.HasPrefix(text, "<!doctype svg") {
		return false
	}
	return strings.Contains(text, "<svg") && !strings.Contains(text, "<html")
}

// notchIconLooksLikeText says whether data starts like a page or other text
// (after any spaces, a "<" or "{"): a "not found" page served as an icon.
// Such a thing is never handed to the platform's reader.
func notchIconLooksLikeText(data []byte) bool {
	trimmed := bytes.TrimLeft(bytes.TrimPrefix(data, []byte("\xef\xbb\xbf")), " \t\r\n")
	return len(trimmed) == 0 || trimmed[0] == '<' || trimmed[0] == '{'
}

// icoEntries is the pictures of an .ico file in the order to try them: the
// one nearest above the size that is drawn first, smaller ones last.
func icoEntries(data []byte) ([][]byte, error) {
	if len(data) < 6 || binary.LittleEndian.Uint16(data[0:]) != 0 || binary.LittleEndian.Uint16(data[2:]) != 1 {
		return nil, errors.New("not an icon file")
	}
	count := int(binary.LittleEndian.Uint16(data[4:]))
	if count == 0 || count > 64 || len(data) < 6+16*count {
		return nil, errors.New("an icon file with no pictures in it")
	}
	type entry struct {
		score   int
		picture []byte
	}
	var entries []entry
	for i := 0; i < count; i++ {
		head := data[6+16*i:]
		width := int(head[0])
		if width == 0 {
			width = 256
		}
		size, offset := int(binary.LittleEndian.Uint32(head[8:])), int(binary.LittleEndian.Uint32(head[12:]))
		if size <= 0 || offset < 6+16*count || offset > len(data) || size > len(data)-offset {
			continue // points outside the file
		}
		// Nearest above what is drawn is best; smaller ones count as far away.
		score := width - notchSiteIconSize
		if score < 0 {
			score = 1000 - width
		}
		entries = append(entries, entry{score, data[offset : offset+size]})
	}
	if len(entries) == 0 {
		return nil, errors.New("an icon file that points outside itself")
	}
	sort.SliceStable(entries, func(a, b int) bool { return entries[a].score < entries[b].score })
	out := make([][]byte, len(entries))
	for i, e := range entries {
		out[i] = e.picture
	}
	return out, nil
}

// decodeICO reads the best picture out of an .ico file that can be read. An
// .ico is a list of pictures, each a PNG or the inside of a Windows bitmap
// followed by a mask of what is see-through. One picture that is not read
// (a kind of bitmap that is not, a broken PNG) is passed over for the next.
func decodeICO(data []byte) (image.Image, error) {
	pictures, err := icoEntries(data)
	if err != nil {
		return nil, err
	}
	for _, picture := range pictures {
		var img image.Image
		if bytes.HasPrefix(picture, []byte("\x89PNG\r\n\x1a\n")) {
			img, err = png.Decode(bytes.NewReader(picture))
		} else {
			img, err = decodeIconBitmap(picture)
		}
		if err == nil {
			return img, nil
		}
	}
	return nil, fmt.Errorf("no picture in the icon file is read: %w", err)
}

// decodeIconBitmap reads the bitmap kind of icon picture: a bitmap's header
// that claims twice the height, the colours (for 1, 4 and 8 bits a pixel),
// the pixels from the bottom row up, then one bit a pixel for what is
// see-through.
func decodeIconBitmap(picture []byte) (image.Image, error) {
	if len(picture) < 40 {
		return nil, errors.New("an icon picture of a kind that is not read")
	}
	headSize := int(binary.LittleEndian.Uint32(picture[0:]))
	if headSize < 40 || headSize > len(picture) {
		return nil, errors.New("an icon picture of a kind that is not read")
	}
	width := int(int32(binary.LittleEndian.Uint32(picture[4:])))
	height := int(int32(binary.LittleEndian.Uint32(picture[8:]))) / 2
	bits := int(binary.LittleEndian.Uint16(picture[14:]))
	compression := binary.LittleEndian.Uint32(picture[16:])
	if width <= 0 || height <= 0 || width > 256 || height > 256 {
		return nil, errors.New("an icon picture of no size")
	}
	if compression != 0 || (bits != 1 && bits != 4 && bits != 8 && bits != 24 && bits != 32) {
		return nil, fmt.Errorf("an icon picture of %d bits a pixel, compression %d, which is not read", bits, compression)
	}
	colours := 0
	if bits <= 8 {
		colours = int(binary.LittleEndian.Uint32(picture[32:]))
		if colours == 0 || colours > 1<<bits {
			colours = 1 << bits
		}
	}
	paletteAt := headSize
	pixelsAt := paletteAt + 4*colours
	rowBytes := ((width*bits + 31) / 32) * 4
	maskRow := ((width + 31) / 32) * 4
	if pixelsAt+rowBytes*height > len(picture) {
		return nil, errors.New("an icon picture cut short")
	}
	palette := picture[paletteAt:pixelsAt]
	pixels := picture[pixelsAt:]
	out := image.NewNRGBA(image.Rect(0, 0, width, height))
	hasAlpha := false
	for y := 0; y < height; y++ {
		row := pixels[(height-1-y)*rowBytes:]
		for x := 0; x < width; x++ {
			var r, g, b, a byte
			switch bits {
			case 24:
				b, g, r = row[3*x], row[3*x+1], row[3*x+2]
			case 32:
				b, g, r, a = row[4*x], row[4*x+1], row[4*x+2], row[4*x+3]
				if a != 0 {
					hasAlpha = true
				}
			default:
				var index int
				switch bits {
				case 1:
					index = int(row[x/8]>>(7-uint(x%8))) & 1
				case 4:
					index = int(row[x/2]>>(4*uint(1-x%2))) & 0xf
				case 8:
					index = int(row[x])
				}
				if index < colours {
					b, g, r = palette[4*index], palette[4*index+1], palette[4*index+2]
				}
			}
			i := (y*width + x) * 4
			out.Pix[i], out.Pix[i+1], out.Pix[i+2], out.Pix[i+3] = r, g, b, a
		}
	}
	if hasAlpha {
		return out, nil
	}
	// No transparency of its own: solid, minus what the mask says is see-through.
	for i := 3; i < len(out.Pix); i += 4 {
		out.Pix[i] = 255
	}
	if mask := pixels[rowBytes*height:]; len(mask) >= maskRow*height {
		for y := 0; y < height; y++ {
			row := mask[(height-1-y)*maskRow:]
			for x := 0; x < width; x++ {
				if row[x/8]&(0x80>>(x%8)) != 0 {
					out.Pix[(y*width+x)*4+3] = 0
				}
			}
		}
	}
	return out, nil
}

// notchSiteIconImage reads what a site sent as its icon, and says which kind
// it was: "ico", "png", "jpeg", "gif", "webp", "svg", or "drawn by the
// system" for what only the platform reads.
// platform is notchSiteIconPlatform, or a test's own.
func notchSiteIconImage(data []byte, platform func(data []byte, size int) ([]byte, error)) (image.Image, string, error) {
	if len(data) == 0 {
		return nil, "", errors.New("nothing")
	}
	drawn := func(kind string) (image.Image, string, error) {
		drawn, err := platform(data, notchSiteIconSize)
		if err != nil {
			return nil, "", err
		}
		img, err := png.Decode(bytes.NewReader(drawn))
		return img, kind, err
	}
	if notchIconIsSVG(data) {
		if platform == nil {
			return nil, "", errNotchSiteIconVector
		}
		return drawn("svg")
	}
	var img image.Image
	var kind string
	var err error
	if len(data) >= 4 && binary.LittleEndian.Uint16(data[0:]) == 0 && binary.LittleEndian.Uint16(data[2:]) == 1 {
		img, err = decodeICO(data)
		kind = "ico"
	} else {
		img, kind, err = image.Decode(bytes.NewReader(data))
	}
	if err != nil && platform != nil && !notchIconLooksLikeText(data) {
		return drawn("drawn by the system")
	}
	return img, kind, err
}

// notchSiteIconPNG turns what a site sent as its icon into the PNG the notch
// draws: one size, whatever came. An error when it is not a picture that is
// read (a vector drawing where nothing draws one, a page saying "not found").
func notchSiteIconPNG(data []byte) ([]byte, error) {
	icon, _, err := notchSiteIconPNGKind(data, notchSiteIconPlatform)
	return icon, err
}

func notchSiteIconPNGKind(data []byte, platform func(data []byte, size int) ([]byte, error)) ([]byte, string, error) {
	img, kind, err := notchSiteIconImage(data, platform)
	if err != nil {
		return nil, "", err
	}
	bounds := img.Bounds()
	if bounds.Dx() < 8 || bounds.Dy() < 8 || bounds.Dx() > 2048 || bounds.Dy() > 2048 {
		return nil, "", fmt.Errorf("an icon of %dx%d", bounds.Dx(), bounds.Dy())
	}
	out := image.NewNRGBA(image.Rect(0, 0, notchSiteIconSize, notchSiteIconSize))
	draw.CatmullRom.Scale(out, out.Bounds(), img, bounds, draw.Src, nil)
	// A picture that came out as nothing at all is not an icon.
	blank := true
	for i := 3; i < len(out.Pix); i += 4 {
		if out.Pix[i] > 8 {
			blank = false
			break
		}
	}
	if blank {
		return nil, "", errors.New("an icon with nothing in it")
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, out); err != nil {
		return nil, "", err
	}
	return buf.Bytes(), kind, nil
}

var (
	notchLinkTag  = regexp.MustCompile(`(?is)<link\b[^>]*>`)
	notchLinkRel  = regexp.MustCompile(`(?is)\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))`)
	notchLinkHref = regexp.MustCompile(`(?is)\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))`)
	notchLinkType = regexp.MustCompile(`(?is)\btype\s*=\s*["']?image/svg`)
)

// notchSiteOwnHost says whether host is the site itself or a part of it:
// "example.com", "www.example.com", "static.example.com" for "example.com".
// An icon is only ever asked of the site: a page that names an icon on
// another site (a CDN, a tracker) is not followed, so no third party learns
// which site is open.
func notchSiteOwnHost(site, host string) bool {
	host = strings.TrimSuffix(strings.ToLower(host), ".")
	return site != "" && (host == site || strings.HasSuffix(host, "."+site))
}

// notchIconLinks finds where a page says its icon is: the addresses in its
// <link rel="icon">, "shortcut icon" and "apple-touch-icon" tags, in the
// order to try them, on the site itself only (notchSiteOwnHost). Raster
// icons come first, then vector drawings when vector is set (something here
// draws them), and a touch icon last: it is large and made for another
// purpose. A "mask-icon" is one colour and never taken.
func notchIconLinks(html []byte, base *url.URL, site string, vector bool) []string {
	var first, drawings, last []string
	seen := map[string]bool{}
	for _, tag := range notchLinkTag.FindAll(html, -1) {
		rel := notchLinkRel.FindSubmatch(tag)
		href := notchLinkHref.FindSubmatch(tag)
		if rel == nil || href == nil {
			continue
		}
		kind := strings.ToLower(string(rel[1]) + string(rel[2]) + string(rel[3]))
		if !strings.Contains(kind, "icon") || strings.Contains(kind, "mask-icon") {
			continue
		}
		raw := string(href[1]) + string(href[2]) + string(href[3])
		ref, err := url.Parse(strings.TrimSpace(strings.ReplaceAll(raw, "&amp;", "&")))
		if err != nil {
			continue
		}
		full := base.ResolveReference(ref)
		if full.Scheme != "https" && full.Scheme != base.Scheme {
			continue
		}
		if !notchSiteOwnHost(site, full.Hostname()) || seen[full.String()] {
			continue
		}
		svg := strings.HasSuffix(strings.ToLower(full.Path), ".svg") || notchLinkType.Match(tag)
		if svg && !vector {
			continue
		}
		seen[full.String()] = true
		switch {
		case strings.Contains(kind, "apple-touch"):
			last = append(last, full.String())
		case svg:
			drawings = append(drawings, full.String())
		default:
			first = append(first, full.String())
		}
	}
	return append(append(first, drawings...), last...)
}

// notchSiteIcons asks sites for their icons and keeps them.
type notchSiteIcons struct {
	dir    string
	client *http.Client
	// "https", except in a test, which has no certificate to show.
	scheme string
	now    func() time.Time
	// What draws what Go does not read: notchSiteIconPlatform, or a test's.
	draw func(data []byte, size int) ([]byte, error)

	mu      sync.Mutex
	have    map[string][]byte
	none    map[string]time.Time // asked, and it has none: not asked again until then
	asking  map[string]bool
	onceDir sync.Once
	// Why a fetch found no icon, and where and in what kind one was found,
	// each written once a run (notchSiteIconFailLine, notchSiteIconHadLine).
	// Where the lines go: nil, the log.
	failSaid map[string]bool
	hadSaid  map[string]bool
	out      func(line string)
}

func newNotchSiteIcons(dir string) *notchSiteIcons {
	return &notchSiteIcons{
		dir: dir, scheme: "https", now: time.Now, draw: notchSiteIconPlatform,
		client: &http.Client{
			Timeout:       5 * time.Second,
			CheckRedirect: notchSiteRedirect,
		},
		have: map[string][]byte{}, none: map[string]time.Time{}, asking: map[string]bool{},
	}
}

// notchSiteRedirect is which redirects an icon's request follows: a few,
// and never from https to anything else, so nothing asked over https is sent
// on in the clear.
func notchSiteRedirect(req *http.Request, via []*http.Request) error {
	if len(via) >= 4 {
		return errors.New("too many redirects")
	}
	if len(via) > 0 && via[0].URL.Scheme == "https" && req.URL.Scheme != "https" {
		return errors.New("a redirect off https")
	}
	return nil
}

// Have is the icon of a site if it is known already: from this run, or from
// the folder where they are kept. It asks nobody.
func (s *notchSiteIcons) Have(site string) []byte {
	if site == "" {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if icon, ok := s.have[site]; ok {
		return icon
	}
	if info, err := os.Stat(s.file(site)); err == nil && s.now().Sub(info.ModTime()) < 30*24*time.Hour {
		if icon, err := os.ReadFile(s.file(site)); err == nil && len(icon) > 0 && len(icon) <= notchIconMaxBytes {
			s.have[site] = icon
			return icon
		}
	}
	return nil
}

func (s *notchSiteIcons) file(site string) string { return filepath.Join(s.dir, site+".png") }

// noneFile marks, by its time, a site that was asked and had no icon.
func (s *notchSiteIcons) noneFile(site string) string { return filepath.Join(s.dir, site+".none") }

// leftAlone says whether a site that had no icon is still not to be asked.
// Under s.mu.
func (s *notchSiteIcons) leftAlone(site string) bool {
	now := s.now()
	if until, ok := s.none[site]; ok {
		if now.Before(until) {
			return true
		}
		delete(s.none, site)
	}
	if info, err := os.Stat(s.noneFile(site)); err == nil {
		if until := info.ModTime().Add(notchSiteIconNoneFor); now.Before(until) {
			s.none[site] = until
			return true
		}
	}
	return false
}

// Ask fetches a site's icon in the background, once. done is called when it
// has one. A site that has none is not asked again for a day (an hour when
// it did not answer at all).
func (s *notchSiteIcons) Ask(site string, done func()) {
	if site == "" || !notchHostShape.MatchString(site) {
		return
	}
	s.mu.Lock()
	if _, ok := s.have[site]; ok || s.asking[site] || s.leftAlone(site) {
		s.mu.Unlock()
		return
	}
	s.asking[site] = true
	s.mu.Unlock()
	go func() {
		icon, why, where := s.fetch(site)
		now := s.now()
		// On disk first, then known: whoever sees the question ended finds
		// it kept (a new start, a test).
		if icon != nil || why != notchSiteIconNoAnswer {
			s.onceDir.Do(func() { _ = os.MkdirAll(s.dir, 0o700) })
		}
		if icon != nil {
			_ = os.WriteFile(s.file(site), icon, 0o600)
			_ = os.Remove(s.noneFile(site))
		} else if why != notchSiteIconNoAnswer {
			if os.WriteFile(s.noneFile(site), nil, 0o600) == nil {
				_ = os.Chtimes(s.noneFile(site), now, now)
			}
		}
		s.mu.Lock()
		delete(s.asking, site)
		line := ""
		if icon == nil {
			lasts := notchSiteIconNoneFor
			if why == notchSiteIconNoAnswer {
				lasts = notchSiteIconQuietFor
			}
			if len(s.none) > 2000 {
				s.none = map[string]time.Time{}
			}
			s.none[site] = now.Add(lasts)
			if s.failSaid == nil {
				s.failSaid = map[string]bool{}
			}
			if !s.failSaid[why] {
				s.failSaid[why] = true
				line = notchSiteIconFailLine(why)
			}
			s.mu.Unlock()
			s.say(line)
			return
		}
		if len(s.have) > 400 {
			s.have = map[string][]byte{}
		}
		s.have[site] = icon
		delete(s.none, site)
		if s.hadSaid == nil {
			s.hadSaid = map[string]bool{}
		}
		if !s.hadSaid[where] {
			s.hadSaid[where] = true
			line = notchSiteIconHadLine(where)
		}
		s.mu.Unlock()
		s.say(line)
		if done != nil {
			done()
		}
	}()
}

func (s *notchSiteIcons) say(line string) {
	if line == "" {
		return
	}
	s.mu.Lock()
	out := s.out
	s.mu.Unlock()
	if out != nil {
		out(line)
	} else {
		log.Print(line)
	}
}

// errNotchSiteTooBig is an icon larger than any icon needs to be.
var errNotchSiteTooBig = errors.New("more than an icon is ever")

// get asks for one address. limit is the most that is read: for a page the
// top of it is enough, so whole is false and the rest is left; an icon must
// come whole (whole true), and one larger than limit is refused.
func (s *notchSiteIcons) get(address string, limit int64, whole bool) ([]byte, *url.URL, error) {
	req, err := http.NewRequest(http.MethodGet, address, nil)
	if err != nil {
		return nil, nil, err
	}
	// It says what it is and nothing about who is asking. No cookies are kept or sent.
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; icon-fetch)")
	req.Header.Set("Accept", "image/png,image/x-icon,image/svg+xml,image/*;q=0.8,text/html;q=0.5")
	res, err := s.client.Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, nil, fmt.Errorf("status %d", res.StatusCode)
	}
	read := limit
	if whole {
		read++
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, read))
	if err == nil && whole && int64(len(data)) > limit {
		return nil, nil, errNotchSiteTooBig
	}
	return data, res.Request.URL, err
}

// Why a site's icon was not had, for the log. Never the site or an address:
// what Go says of a failed request names the address, so it is not kept.
const (
	notchSiteIconNoAnswer = "the site did not answer"
	notchSiteIconRefused  = "the site answered with an error"
	notchSiteIconNoIcon   = "the site has no icon in a form that is read"
)

// notchSiteIconFailLine is the line for a fetch that found no icon.
func notchSiteIconFailLine(why string) string {
	return "[notch] where: a site's own icon could not be had (" + why + "); the browser's icon is shown for it. Said once a run for each reason, never which site"
}

// notchSiteIconHadLine is the line for a fetch that found one: where on the
// site, and in what kind ("/favicon.ico, ico"), never which site.
func notchSiteIconHadLine(where string) string {
	return "[notch] where: a site's own icon was had (" + where + "). Said once a run for each place and kind, never which site"
}

// notchSiteIconWhy sorts a failed request: no answer at all, or an answer
// that was an error.
func notchSiteIconWhy(err error) string {
	if err != nil && (strings.HasPrefix(err.Error(), "status ") || errors.Is(err, errNotchSiteTooBig)) {
		return notchSiteIconRefused
	}
	return notchSiteIconNoAnswer
}

// The places every site may keep its icon, asked in this order before its
// front page is read for where it says its icon is.
var notchSiteIconPlaces = []string{"/favicon.ico", "/apple-touch-icon.png"}

// fetch asks the site for its icon: first where sites keep one
// (notchSiteIconPlaces), then its front page, the site's root and never the
// page the person is on, for the icons it names. Only the site's own host
// and its subdomains are asked. Without an icon, why (notchSiteIcon*); with
// one, where it was had, for the log.
func (s *notchSiteIcons) fetch(site string) (icon []byte, why, where string) {
	root := s.scheme + "://" + site
	answered, quiet := false, false
	try := func(address, place string) []byte {
		data, _, err := s.get(address, notchSiteReadLimit, true)
		if err != nil {
			// No answer at all (not an error status): the site is not
			// reached, and asking it more only waits longer.
			quiet = quiet || notchSiteIconWhy(err) == notchSiteIconNoAnswer
			return nil
		}
		// It sent something, and it was not an icon that is read.
		answered = true
		icon, kind, err := notchSiteIconPNGKind(data, s.draw)
		if err != nil {
			return nil
		}
		where = place + ", " + kind
		return icon
	}
	for _, place := range notchSiteIconPlaces {
		if icon := try(root+place, place); icon != nil {
			return icon, "", where
		}
		if quiet && !answered {
			return nil, notchSiteIconNoAnswer, ""
		}
	}
	page, at, err := s.get(root+"/", notchSitePageLimit, false)
	if err != nil {
		if answered {
			return nil, notchSiteIconNoIcon, ""
		}
		return nil, notchSiteIconWhy(err), ""
	}
	for i, link := range notchIconLinks(page, at, site, s.draw != nil) {
		if i >= 4 {
			break
		}
		if icon := try(link, "an icon its front page names"); icon != nil {
			return icon, "", where
		}
	}
	return nil, notchSiteIconNoIcon, ""
}
