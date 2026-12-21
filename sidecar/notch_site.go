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
// third party every site the person opens. A site may keep its icon on
// another domain, by a redirect (mail.google.com sends /favicon.ico to
// gstatic.com) or by a <link> on its front page (a CDN). That domain is
// asked too, so its server learns that the site was opened: decided by the
// owner on 18 December 2026. Nothing is asked while the notch looks away,
// and nothing of a site on the "never watch" list.
//
// This file has no platform calls in it: reading an address, the rules, and
// fetching and drawing an icon. It is tested on every platform. What a site
// sends is read by Go alone, never by the system's image parsers.

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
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
	"syscall"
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
	// The most pixels a side of an icon may claim. Checked from the header,
	// before anything is decoded: Go's decoders make the whole canvas the
	// header claims first, so a few hundred bytes saying 16000x16000 cost
	// gigabytes and the sidecar its life.
	notchSiteIconMaxSide = 1024
)

// notchSiteIconFits says whether a picture of w by h may be decoded.
func notchSiteIconFits(w, h int) error {
	if w <= 0 || h <= 0 || w > notchSiteIconMaxSide || h > notchSiteIconMaxSide {
		return fmt.Errorf("an icon that says it is %dx%d", w, h)
	}
	return nil
}

// How long a site that gave no icon is left alone. One that answered and has
// none in a form that is read, or answered with an error, for a day, kept on
// disk so a new start does not ask it again. One that did not answer at all
// for an hour, and only in memory: the network may have been down.
const (
	notchSiteIconNoneFor  = 24 * time.Hour
	notchSiteIconQuietFor = time.Hour
)

// A vector drawing is not read: drawing one would hand what any site sends to
// a far larger parser (on the Mac, AppKit's, in a process that holds the
// Accessibility, Screen Recording, microphone and Automation permissions).
// A site with only a drawing for an icon shows the browser's. Everything a
// site sends is read by Go's own decoders and the .ico reader here, nothing
// else.
var errNotchSiteIconVector = errors.New("a vector drawing, which is not read")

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
			var cfg image.Config
			if cfg, err = png.DecodeConfig(bytes.NewReader(picture)); err == nil {
				if err = notchSiteIconFits(cfg.Width, cfg.Height); err == nil {
					img, err = png.Decode(bytes.NewReader(picture))
				}
			}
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
// it was: "ico", "png", "jpeg", "gif" or "webp".
func notchSiteIconImage(data []byte) (image.Image, string, error) {
	if len(data) == 0 {
		return nil, "", errors.New("nothing")
	}
	if notchIconIsSVG(data) {
		return nil, "", errNotchSiteIconVector
	}
	if len(data) >= 4 && binary.LittleEndian.Uint16(data[0:]) == 0 && binary.LittleEndian.Uint16(data[2:]) == 1 {
		img, err := decodeICO(data)
		return img, "ico", err
	}
	// Its size from the header first, then the picture (notchSiteIconMaxSide).
	// A GIF is decoded to its first frame only.
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return nil, "", err
	}
	if err := notchSiteIconFits(cfg.Width, cfg.Height); err != nil {
		return nil, "", err
	}
	return image.Decode(bytes.NewReader(data))
}

// notchSiteIconPNG turns what a site sent as its icon into the PNG the notch
// draws: one size, whatever came. An error when it is not a picture that is
// read (a vector drawing, a page saying "not found").
func notchSiteIconPNG(data []byte) ([]byte, error) {
	icon, _, err := notchSiteIconPNGKind(data)
	return icon, err
}

func notchSiteIconPNGKind(data []byte) ([]byte, string, error) {
	img, kind, err := notchSiteIconImage(data)
	if err != nil {
		return nil, "", err
	}
	bounds := img.Bounds()
	if bounds.Dx() < 8 || bounds.Dy() < 8 || bounds.Dx() > notchSiteIconMaxSide || bounds.Dy() > notchSiteIconMaxSide {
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

// notchIconLinks finds where a page says its icon is: the addresses in its
// <link rel="icon">, "shortcut icon" and "apple-touch-icon" tags, in the
// order to try them. A touch icon comes last: it is large and made for
// another purpose. Vector drawings are left out (they are not read,
// errNotchSiteIconVector), and a "mask-icon" is one colour and never taken.
//
// A link may name any host over https: the site's own, or another domain it
// keeps its icon on (a CDN), whose server then learns the site was opened.
// "//cdn.example.net/i.png" is read on the page's own scheme, https. A link
// in the clear (http) is never asked, and whatever host is asked passes the
// address check at connect time (notchSiteDialControl).
func notchIconLinks(html []byte, base *url.URL) []string {
	var first, last []string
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
		// https, or a test's page in the clear naming its own kind of link.
		if (full.Scheme != "https" && full.Scheme != base.Scheme) || full.Hostname() == "" || seen[full.String()] {
			continue
		}
		if strings.HasSuffix(strings.ToLower(full.Path), ".svg") || notchLinkType.Match(tag) {
			continue
		}
		seen[full.String()] = true
		if strings.Contains(kind, "apple-touch") {
			last = append(last, full.String())
		} else {
			first = append(first, full.String())
		}
	}
	return append(first, last...)
}

// notchSiteIcons asks sites for their icons and keeps them.
type notchSiteIcons struct {
	dir    string
	client *http.Client
	// "https", except in a test, which has no certificate to show.
	scheme string
	now    func() time.Time

	mu      sync.Mutex
	have    map[string][]byte
	none    map[string]time.Time // asked, and it has none: not asked again until then
	noneWhy map[string]string    // why it has none, for the page-change line
	asking  map[string]bool
	onceDir sync.Once
	// The folder is tidied once, before it is first read (tidy); key names
	// the files in it (name).
	onceTidy sync.Once
	key      []byte
	// Why a fetch found no icon, and where and in what kind one was found,
	// each written once a run (notchSiteIconFailLine, notchSiteIconHadLine).
	// Where the lines go: nil, the log.
	failSaid map[string]bool
	hadSaid  map[string]bool
	// The proxy a request to a site would go through (http.ProxyFromEnvironment,
	// or a test's), and whether "not fetched while a proxy is set" was said.
	proxy     func(*http.Request) (*url.URL, error)
	proxySaid bool
	out       func(line string)
}

func newNotchSiteIcons(dir string) *notchSiteIcons {
	s := &notchSiteIcons{
		dir: dir, scheme: "https", now: time.Now, proxy: http.ProxyFromEnvironment,
		have: map[string][]byte{}, none: map[string]time.Time{}, noneWhy: map[string]string{}, asking: map[string]bool{},
	}
	s.client = &http.Client{
		Timeout:       5 * time.Second,
		CheckRedirect: s.redirect,
		Transport:     notchSiteTransport(),
	}
	return s
}

// redirect is notchSiteRedirect, and then the proxy rule for where the hop
// goes: a host the environment would send through a proxy is not asked
// directly (proxiedURL), whatever the site's own host is exempt from.
func (s *notchSiteIcons) redirect(req *http.Request, via []*http.Request) error {
	if err := notchSiteRedirect(req, via); err != nil {
		return err
	}
	if s.proxiedURL(req.URL) {
		return errNotchSiteProxied
	}
	return nil
}

// notchSiteRedirect is which redirects an icon's request follows: at most
// 4, to any host, and never from https to anything else, so nothing asked
// over https is sent on in the clear. A redirect to another domain is
// followed (mail.google.com keeps its icon on gstatic.com), and that
// domain's server learns the site was opened. Every hop is still checked at
// connect time (notchSiteDialControl): a redirect never reaches this
// machine or the local network.
//
// The next place is not told where the request came from: Go sets a
// Referer on a followed redirect (https://mail.google.com/favicon.ico), and
// it is taken off. The icon fetch never needs one.
func notchSiteRedirect(req *http.Request, via []*http.Request) error {
	if len(via) >= 4 {
		return errNotchSiteTooManyHops
	}
	if len(via) > 0 && via[0].URL.Scheme == "https" && req.URL.Scheme != "https" {
		return errNotchSiteOffHTTPS
	}
	req.Header.Del("Referer")
	return nil
}

// A redirect that is not followed: the site answered, and sent the icon's
// request somewhere it is not asked (notchSiteRedirect).
var (
	errNotchSiteOffHTTPS    = errors.New("a redirect off https")
	errNotchSiteTooManyHops = errors.New("too many redirects")
	// A place the environment would send through a proxy (proxiedURL): not
	// asked, the request neither sent nor followed.
	errNotchSiteProxied = errors.New("a place behind a proxy")
)

// errNotchSiteOnwardQuiet is a request the site answered with a redirect,
// whose next place did not answer (or is an address never asked).
var errNotchSiteOnwardQuiet = errors.New("a redirect to a place that did not answer")

// notchSiteBlockedIP says whether an address is one an icon is never asked
// of: this machine, the local network, link-local, carrier-grade NAT, and the
// unspecified and multicast ones. A site's name may resolve to any of these
// (a hostile domain, or rebinding after the browser's own visit).
func notchSiteBlockedIP(ip net.IP) bool {
	if ip == nil {
		return true
	}
	if v4 := ip.To4(); v4 != nil {
		ip = v4
		if v4[0] == 0 || (v4[0] == 100 && v4[1]&0xc0 == 64) || (v4[0] == 192 && v4[1] == 0 && v4[2] == 0) {
			return true // 0.0.0.0/8, 100.64.0.0/10, 192.0.0.0/24
		}
	}
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() ||
		ip.IsInterfaceLocalMulticast() || ip.IsMulticast() || ip.IsUnspecified()
}

// notchSiteDialControl refuses a connection to a blocked address. It runs
// at connect time on the address actually dialled, after the name was
// resolved, so a name that resolves elsewhere the second time is caught too.
func notchSiteDialControl(network, address string, _ syscall.RawConn) error {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return err
	}
	if notchSiteBlockedIP(net.ParseIP(host)) {
		return errors.New("an address on this machine or the local network")
	}
	return nil
}

// notchSiteTransport is how icons are fetched: never through a proxy (a
// place the environment would send through one is not asked at all,
// notchSiteIcons.proxiedURL, for every request and redirect), every
// connection checked by notchSiteDialControl, and no cookies (none are ever
// set on the client).
func notchSiteTransport() *http.Transport {
	return notchSiteTransportWith(notchSiteDialSeam{})
}

// notchSiteDialSeam is what a test changes in how icons are dialled; the
// zero value is the real one. resolve stands in for DNS: it turns a name
// into the address to dial, as a hostile name would. allow is the one
// address (host:port, a test's own server) the address check lets through.
// The check itself is never replaced.
type notchSiteDialSeam struct {
	resolve func(host string) string
	allow   string
}

func notchSiteTransportWith(seam notchSiteDialSeam) *http.Transport {
	control := notchSiteDialControl
	if seam.allow != "" {
		control = func(network, address string, conn syscall.RawConn) error {
			if address == seam.allow {
				return nil
			}
			return notchSiteDialControl(network, address, conn)
		}
	}
	dialer := &net.Dialer{Timeout: 5 * time.Second, Control: control}
	dial := dialer.DialContext
	if seam.resolve != nil {
		dial = func(ctx context.Context, network, address string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(address)
			if err != nil {
				return nil, err
			}
			return dialer.DialContext(ctx, network, net.JoinHostPort(seam.resolve(host), port))
		}
	}
	return &http.Transport{
		Proxy:                 nil,
		DialContext:           dial,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          8,
		IdleConnTimeout:       30 * time.Second,
		TLSHandshakeTimeout:   5 * time.Second,
		ResponseHeaderTimeout: 5 * time.Second,
	}
}

// Have is the icon of a site if it is known already: from this run, or from
// the folder where they are kept. It asks nobody.
func (s *notchSiteIcons) Have(site string) []byte {
	if site == "" {
		return nil
	}
	s.tidy()
	s.mu.Lock()
	defer s.mu.Unlock()
	if icon, ok := s.have[site]; ok {
		return icon
	}
	if info, err := os.Stat(s.file(site)); err == nil && s.now().Sub(info.ModTime()) < notchSiteIconKeptFor {
		if icon, err := os.ReadFile(s.file(site)); err == nil && len(icon) > 0 && len(icon) <= notchIconMaxBytes {
			s.have[site] = icon
			return icon
		}
	}
	return nil
}

// How long a kept icon, or a mark of none, stays in the folder at all.
const notchSiteIconKeptFor = 30 * 24 * time.Hour

// The folder's files are named by a keyed hash of the site, not the site, so
// a plain listing of the folder does not read as a list of where the person
// has been. That is all it does. The key is the "key" file beside them,
// readable by whoever can read the folder, so a guess can still be tested;
// and the icons kept are the sites' own logos, which a thumbnail view of the
// folder shows as they are. It is no protection against someone who can read
// this folder.
var notchSiteIconName = regexp.MustCompile(`^[0-9a-f]{32}\.(png|none)$`)

func (s *notchSiteIcons) name(site string) string {
	mac := hmac.New(sha256.New, s.key)
	mac.Write([]byte(site))
	return hex.EncodeToString(mac.Sum(nil)[:16])
}

func (s *notchSiteIcons) file(site string) string {
	return filepath.Join(s.dir, s.name(site)+".png")
}

// noneFile marks, by its time, a site that was asked and had no icon.
func (s *notchSiteIcons) noneFile(site string) string {
	return filepath.Join(s.dir, s.name(site)+".none")
}

// tidy readies the folder, once, before it is first read: the key that names
// its files, made when there is none; files named by their site (as an
// older Jarvis kept them) renamed by the hash, a mark of none among them
// simply removed; and anything older than notchSiteIconKeptFor removed.
func (s *notchSiteIcons) tidy() {
	s.onceTidy.Do(func() {
		keyFile := filepath.Join(s.dir, "key")
		if key, err := os.ReadFile(keyFile); err == nil && len(key) == 32 {
			s.key = key
		} else {
			key = make([]byte, 32)
			_, _ = rand.Read(key)
			s.key = key
			// When it cannot be written, the names hold for this run only.
			if os.MkdirAll(s.dir, 0o700) == nil {
				_ = os.WriteFile(keyFile, key, 0o600)
			}
		}
		entries, err := os.ReadDir(s.dir)
		if err != nil {
			return
		}
		now := s.now()
		for _, entry := range entries {
			name := entry.Name()
			if entry.IsDir() || name == "key" {
				continue
			}
			path := filepath.Join(s.dir, name)
			if !notchSiteIconName.MatchString(name) {
				site, ok := strings.CutSuffix(name, ".png")
				if ok && notchHostShape.MatchString(site) {
					if info, err := entry.Info(); err == nil && now.Sub(info.ModTime()) < notchSiteIconKeptFor {
						if os.Rename(path, s.file(site)) == nil {
							continue
						}
					}
				}
				if strings.HasSuffix(name, ".png") || strings.HasSuffix(name, ".none") {
					_ = os.Remove(path)
				}
				continue
			}
			if info, err := entry.Info(); err == nil && now.Sub(info.ModTime()) >= notchSiteIconKeptFor {
				_ = os.Remove(path)
			}
		}
	})
}

// leftAlone says whether a site that had no icon is still not to be asked.
// Under s.mu.
func (s *notchSiteIcons) leftAlone(site string) bool {
	now := s.now()
	if until, ok := s.none[site]; ok {
		if now.Before(until) {
			return true
		}
		delete(s.none, site)
		delete(s.noneWhy, site)
	}
	if info, err := os.Stat(s.noneFile(site)); err == nil {
		if until := info.ModTime().Add(notchSiteIconNoneFor); now.Before(until) {
			s.none[site] = until
			s.noneWhy[site] = "marked on this machine as having none, for a day"
			return true
		}
	}
	return false
}

// What Ask says came of it, for the page-change line (notch_where_mac.go).
const (
	notchSiteAskStarted = "fetch pending"
	notchSiteAskAlready = "fetch pending (asked already)"
	notchSiteAskHave    = "icon from cache"
	notchSiteAskProxy   = "no icon (not fetched while a proxy is set)"
	notchSiteAskNotSite = "no icon (not a site name)"
)

// Ask fetches a site's icon in the background, once. done is called when it
// has one. A site that has none is not asked again for a day (an hour when
// it did not answer at all). It says what came of the asking, for the log
// (notchSiteAsk*, or "no icon (why)"), never naming the site.
func (s *notchSiteIcons) Ask(site string, done func()) string {
	if site == "" || !notchHostShape.MatchString(site) {
		return notchSiteAskNotSite
	}
	if s.proxied(site) {
		return notchSiteAskProxy
	}
	s.tidy()
	s.mu.Lock()
	if _, ok := s.have[site]; ok {
		s.mu.Unlock()
		return notchSiteAskHave
	}
	if s.asking[site] {
		s.mu.Unlock()
		return notchSiteAskAlready
	}
	if s.leftAlone(site) {
		why := s.noneWhy[site]
		s.mu.Unlock()
		if why == "" {
			why = "asked before"
		}
		return "no icon (" + why + ")"
	}
	s.asking[site] = true
	s.mu.Unlock()
	go func() {
		icon, why, where := s.fetch(site)
		now := s.now()
		// On disk first, then known: whoever sees the question ended finds
		// it kept (a new start, a test).
		keep := why != notchSiteIconNoAnswer && why != notchSiteIconProxied
		if icon != nil || keep {
			s.onceDir.Do(func() { _ = os.MkdirAll(s.dir, 0o700) })
		}
		if icon != nil {
			_ = os.WriteFile(s.file(site), icon, 0o600)
			_ = os.Remove(s.noneFile(site))
		} else if keep {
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
				s.none, s.noneWhy = map[string]time.Time{}, map[string]string{}
			}
			s.none[site] = now.Add(lasts)
			s.noneWhy[site] = why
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
		delete(s.noneWhy, site)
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
	return notchSiteAskStarted
}

// notchSiteIconProxyLine is said once a run when icons are not fetched
// because a proxy is set.
const notchSiteIconProxyLine = "[notch] where: site icons are not fetched while a proxy is set (HTTPS_PROXY, HTTP_PROXY or ALL_PROXY): the browser's icon is shown instead. Said once a run"

// proxied says whether a request to site would be sent through a proxy the
// environment names. Then no icon is fetched at all: icons are never fetched
// through a proxy (one on this machine would be refused at the dial,
// notchSiteDialControl), and asking the site directly would go around a
// proxy the person chose on purpose (Tor, a VPN), showing every site they
// open their own address. A proxy set only in macOS's network settings is
// not read here.
func (s *notchSiteIcons) proxied(site string) bool {
	u, err := url.Parse(s.scheme + "://" + site + "/favicon.ico")
	if err != nil {
		return true
	}
	return s.proxiedURL(u)
}

// proxiedURL is the same rule for one place. It is asked again for every
// request and every redirect (get, redirect): a site that NO_PROXY exempts
// may point to a CDN it does not, and that CDN is then not asked directly.
func (s *notchSiteIcons) proxiedURL(u *url.URL) bool {
	if s.proxy == nil {
		return false
	}
	proxy, err := s.proxy(&http.Request{Method: http.MethodGet, URL: u, Header: http.Header{}, Host: u.Host})
	if err == nil && proxy == nil {
		return false
	}
	s.mu.Lock()
	said := s.proxySaid
	s.proxySaid = true
	s.mu.Unlock()
	if !said {
		s.say(notchSiteIconProxyLine)
	}
	return true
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
	req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, address, nil)
	if err != nil {
		return nil, nil, err
	}
	// It says what it is and nothing about who is asking. No cookies are kept or sent.
	req.Header.Set("User-Agent", "Mozilla/5.0 (compatible; icon-fetch)")
	req.Header.Set("Accept", "image/png,image/x-icon,image/svg+xml,image/*;q=0.8,text/html;q=0.5")
	if s.proxiedURL(req.URL) {
		return nil, nil, errNotchSiteProxied
	}
	res, err := s.client.Do(req)
	if err != nil {
		// The site answered with a redirect, and the next place did not
		// answer: the site was heard. A refused redirect (off https, too
		// many) says so itself.
		var hop *url.Error
		if errors.As(err, &hop) && hop.URL != req.URL.String() && !errors.Is(err, errNotchSiteOffHTTPS) &&
			!errors.Is(err, errNotchSiteTooManyHops) && !errors.Is(err, errNotchSiteProxied) {
			return nil, nil, fmt.Errorf("%w: %w", errNotchSiteOnwardQuiet, err)
		}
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
	// It answered by sending the icon's request on (a redirect), and where
	// it was sent did not answer, or is on this machine or the local
	// network, which is never asked. The site itself was heard.
	notchSiteIconOnwardQuiet = "the site sent the icon's request on, and there it had no answer"
	// A place it was sent to or names would go through a proxy the
	// environment sets, and icons are never fetched through one or around
	// one (proxiedURL). Not kept on disk: a new start may have no proxy.
	notchSiteIconProxied = "not fetched while a proxy is set"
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

// notchSiteIconWhy sorts a failed request: no answer at all, an answer that
// was an error (an error status, too large, a redirect that is not followed:
// in the clear or one too many), or a redirect whose next place did not
// answer.
func notchSiteIconWhy(err error) string {
	switch {
	case err == nil:
		return notchSiteIconNoAnswer
	case errors.Is(err, errNotchSiteProxied):
		return notchSiteIconProxied
	case errors.Is(err, errNotchSiteOffHTTPS), errors.Is(err, errNotchSiteTooManyHops),
		strings.HasPrefix(err.Error(), "status "), errors.Is(err, errNotchSiteTooBig):
		return notchSiteIconRefused
	case errors.Is(err, errNotchSiteOnwardQuiet):
		return notchSiteIconOnwardQuiet
	}
	return notchSiteIconNoAnswer
}

// The places every site may keep its icon, asked in this order before its
// front page is read for where it says its icon is.
var notchSiteIconPlaces = []string{"/favicon.ico", "/apple-touch-icon.png"}

// fetch asks the site for its icon: first where sites keep one
// (notchSiteIconPlaces), then its front page, the site's root and never the
// page the person is on, for the icons it names. Another domain the site
// points to (a redirect, a link) is asked too (notchSiteRedirect,
// notchIconLinks). Without an icon, why (notchSiteIcon*); with one, where
// it was had, for the log.
func (s *notchSiteIcons) fetch(site string) (icon []byte, why, where string) {
	root := s.scheme + "://" + site
	// answered: something came that was not an icon that is read. heard: the
	// site answered at all (an error status, a redirect). quiet: a request
	// had no answer. onward: a redirect whose next place had no answer.
	// proxied: a place was not asked, as it would go through a proxy.
	answered, heard, quiet, onward, proxied := false, false, false, false, false
	failed := func(err error) {
		switch notchSiteIconWhy(err) {
		case notchSiteIconNoAnswer:
			quiet = true
		case notchSiteIconProxied:
			proxied = true
			if errors.As(err, new(*url.Error)) {
				heard = true // the site answered, with a redirect to it
			}
		case notchSiteIconOnwardQuiet:
			heard, onward = true, true
		default:
			heard = true
		}
	}
	try := func(address, place string) []byte {
		data, _, err := s.get(address, notchSiteReadLimit, true)
		if err != nil {
			failed(err)
			return nil
		}
		// It sent something, and it was not an icon that is read.
		answered, heard = true, true
		icon, kind, err := notchSiteIconPNGKind(data)
		if err != nil {
			return nil
		}
		where = place + ", " + kind
		return icon
	}
	// Why there is none, from all that was heard.
	none := func() string {
		switch {
		case proxied:
			return notchSiteIconProxied
		case answered:
			return notchSiteIconNoIcon
		case onward:
			return notchSiteIconOnwardQuiet
		case heard:
			return notchSiteIconRefused
		}
		return notchSiteIconNoAnswer
	}
	for _, place := range notchSiteIconPlaces {
		if icon := try(root+place, place); icon != nil {
			return icon, "", where
		}
		// No answer at all (not an error status, not a redirect): the site
		// is not reached, and asking it more only waits longer.
		if quiet && !heard {
			return nil, notchSiteIconNoAnswer, ""
		}
	}
	page, at, err := s.get(root+"/", notchSitePageLimit, false)
	if err != nil {
		failed(err)
		return nil, none(), ""
	}
	for i, link := range notchIconLinks(page, at) {
		if i >= 4 {
			break
		}
		if icon := try(link, "an icon its front page names"); icon != nil {
			return icon, "", where
		}
	}
	// The front page came: whatever it names, the site has no icon that is read.
	if proxied {
		return nil, notchSiteIconProxied, ""
	}
	return nil, notchSiteIconNoIcon, ""
}
