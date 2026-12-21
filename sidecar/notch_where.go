package main

// Where the person is, and whether this program is looking.
//
// The notch shows the app in front beside its eyes, turns its eyes aside when
// it is looking away, and closes them when it sees nothing. All three start
// here, on the machine itself:
//
//   - which app is in front is heard from the system the moment it changes
//     (notch_where_windows.go), not found by asking every five seconds;
//   - "never watch this app" is a list kept in this machine's own settings;
//   - looking away is decided here, BEFORE anything is captured: for an app on
//     that list, while a password is being typed, and on a bank's pages. The
//     screen and window observers ask (observers.go), so a screenshot of a
//     bank page is not taken and thrown away: it is not taken.
//
// The brain is told what was decided (the event `notch.where`). It does not
// decide, and a brain that is wrong or late cannot make this program look.
//
// None of this runs unless the brain says the notch is on. With the notch off
// the observers work exactly as before.
//
// This file has no platform calls in it: the decisions, the state and what is
// said to the brain. It is tested on every platform.

import (
	"crypto/sha1"
	"encoding/hex"
	"log"
	"regexp"
	"sort"
	"strings"
	"sync"
)

// notchWhereEvent is the event that says where the person is.
const notchWhereEvent = "notch.where"

// How long hands have to be off the keyboard and the mouse to count as still.
const notchStillMs = 4000

// Why this program is not looking. Empty: it is.
type notchLook string

const (
	notchLooking      notchLook = ""
	notchLookNever    notchLook = "never"    // the app is on the person's list
	notchLookPassword notchLook = "password" // a password field has the keyboard
	notchLookBank     notchLook = "bank"     // the window is a bank's
)

// notchFront is the app in front.
type notchFront struct {
	App      string // the program's name in small letters, no ".exe": what the list holds
	Name     string // what a person calls it
	Title    string // the window's title
	Icon     string // the key of its icon, "" when it has none
	Password bool   // a password field has the keyboard
	// The site, when the app is a browser and its address bar could be read:
	// "github.com". Only the site, never the rest of the address (notch_site.go).
	Site string
	// SiteOld: Site was read for an earlier title of the window and has not
	// been read again since. The page may be another site now, so until it
	// is read the title is judged as well (notchLookFor).
	SiteOld bool
}

// notchAppKey is a program's name as the list holds it.
func notchAppKey(name string) string {
	name = strings.ToLower(strings.TrimSpace(name))
	if i := strings.LastIndexAny(name, `\/`); i >= 0 {
		name = name[i+1:]
	}
	name = strings.TrimSuffix(name, ".exe")
	return strings.TrimSuffix(name, ".app")
}

// Words that make a window a bank's, in a title. A title is all there is to go
// by: this program cannot read the address a browser is on. So it is a list,
// and it errs towards looking away: a page about banks is not captured either.
// Whole words only, so "Banksy" and "embankment" are not banks.
var notchBankWords = regexp.MustCompile(`(?i)(^|[^\p{L}])(` + strings.Join([]string{
	// The thing itself, in the languages the product is used in.
	`bank|banking|banca|banco|banque|bancario|bancaria|home ?banking|online ?banking|internet ?banking|e-?banking|netbanking`,
	`credit union|cassa di risparmio|sparkasse|caisse d['’ ]epargne|cr[eé]dit (agricole|mutuel)`,
	// Names that do not say "bank". Only names that are not also ordinary
	// words: "wise", "chase" and "hype" are banks, and are also half the titles
	// on a video site.
	`intesa sanpaolo|unicredit|fineco|mediolanum|bper|monte dei paschi|poste ?pay|bancoposta|widiba|illimity|credem`,
	`revolut|n26|monzo|bunq|qonto|paypal|stripe dashboard|american express|amex|jpmorgan|wise\.com|chase\.com`,
	`wells fargo|citibank|capital one|hsbc|barclays|lloyds|natwest|santander|bbva|caixabank|la caixa|ing direct|rabobank|abn amro`,
	`bnp paribas|soci[eé]t[eé] g[eé]n[eé]rale|commerzbank|ubs|credit suisse|raiffeisen|nordea|swedbank|handelsbanken`,
	`fidelity investments|schwab|degiro|etoro|trade republic|interactive brokers|coinbase|binance`,
}, "|") + `)([^\p{L}]|$)`)

// notchBankTitle says whether a window's title reads as a bank's.
func notchBankTitle(title string) bool {
	return title != "" && notchBankWords.MatchString(title)
}

// notchLookFor decides whether to look, for the app in front. The person's own
// list comes first: they said never. Then a password, then a bank.
func notchLookFor(front notchFront, never []string) notchLook {
	if notchNeverHasApp(never, front.App) {
		return notchLookNever
	}
	if notchNeverHasSite(never, front.Site) {
		return notchLookNever
	}
	if front.Password {
		return notchLookPassword
	}
	// With the site known there is nothing to guess: a bank is a bank by its
	// address, and a page about river banks is not one. Without it (another
	// kind of program, or a bar that could not be read) the title is all
	// there is.
	// A site read for an earlier title still counts, but no longer clears
	// the page: the title is judged too, until the site is read again.
	if front.Site != "" {
		if notchBankSite(front.Site) {
			return notchLookBank
		}
		if !front.SiteOld {
			return notchLooking
		}
	}
	if notchBankTitle(front.Title) {
		return notchLookBank
	}
	return notchLooking
}

// notchNeverHasApp says whether a program is on the list by its own name.
// Its site is then not read at all: nothing is asked of a window the person
// said never to watch.
// The list holds keys ("safari"); the app may come by its own name ("Safari",
// on a Mac), so it is keyed the same way before the two are compared.
func notchNeverHasApp(never []string, app string) bool {
	app = notchAppKey(app)
	if app == "" {
		return false
	}
	for _, entry := range never {
		if entry == app {
			return true
		}
	}
	return false
}

// notchNeverEntry is one entry of the list as it is kept: a program's name,
// or a site with its mark in front ("site:github.com").
func notchNeverEntry(entry string) string {
	entry = strings.TrimSpace(entry)
	if strings.HasPrefix(strings.ToLower(entry), notchSiteMark) {
		if site := notchSiteOf(entry[len(notchSiteMark):]); site != "" {
			return notchSiteEntry(site)
		}
		return ""
	}
	return notchAppKey(entry)
}

// notchNeverList is a list as it is kept: keys, no doubles, in order.
func notchNeverList(list []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, app := range list {
		if key := notchNeverEntry(app); key != "" && !seen[key] {
			seen[key] = true
			out = append(out, key)
		}
	}
	sort.Strings(out)
	return out
}

// notchIconKey names an icon by what it is, so that the brain is sent each
// picture once and told its name after that.
func notchIconKey(png []byte) string {
	if len(png) == 0 {
		return ""
	}
	sum := sha1.Sum(png)
	return hex.EncodeToString(sum[:8])
}

// The most an icon may weigh to be sent. A 32 pixel icon is a few kilobytes.
const notchIconMaxBytes = 40_000

// NotchWhere holds where the person is and says it to the brain.
type NotchWhere struct {
	mu    sync.Mutex
	on    bool // a brain with the notch on is connected
	front notchFront
	still bool
	never []string
	// The connection's sender, and which icons have gone out on it, the one
	// told last at the end (sentIcon).
	send func(payload map[string]any, icon []byte)
	sent []string
	// Icons by key, for a brain that connects later. The newest few.
	icons map[string][]byte
	// What was last said, so that nothing is said twice.
	last string
	// Why it was last not looking, for the log: a change is written down.
	lastLook notchLook
	// Saves the list in this machine's settings.
	save func(list []string) error
	// One tell at a time (tell). Taken before mu, never under it.
	telling sync.Mutex
}

// The system is listened to only while a brain with the notch on is
// connected (notch_session.go).
var notchWhere = &NotchWhere{icons: map[string][]byte{}}

// Use gives it a connection whose brain has the notch on. Everything it knows
// is said at once. forget takes the connection away, and with it the looking
// away: with the notch off the observers are as they always were.
func (w *NotchWhere) Use(send func(payload map[string]any, icon []byte)) {
	w.mu.Lock()
	w.on = true
	w.send = send
	w.sent = nil
	w.last = ""
	w.mu.Unlock()
	w.tell()
}

func (w *NotchWhere) Forget() {
	w.mu.Lock()
	w.on = false
	w.send = nil
	w.sent = nil
	w.last = ""
	w.mu.Unlock()
}

// clearHeard drops what the system said, once it is no longer listened to:
// the next brain with the notch on is not told where the person was when it
// stopped (an app, its title, a password field), only what is heard after.
// The list and the icons are this machine's and stay.
func (w *NotchWhere) clearHeard() {
	w.mu.Lock()
	w.front = notchFront{}
	w.still = false
	w.last = ""
	w.mu.Unlock()
}

// On says whether a brain with the notch on is connected.
func (w *NotchWhere) On() bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.on
}

// SetNever takes the list from this machine's settings, and how to save it.
func (w *NotchWhere) SetNever(list []string, save func(list []string) error) {
	w.mu.Lock()
	w.never = notchNeverList(list)
	if save != nil {
		w.save = save
	}
	w.mu.Unlock()
	w.tell()
}

// NeverWatch puts an app or a site on the list, or takes it off, and saves the
// list. It answers with the list as it is now. If it cannot be saved nothing
// changes.
func (w *NotchWhere) NeverWatch(app string, watch bool) ([]string, error) {
	key := notchNeverEntry(app)
	w.mu.Lock()
	next := []string{}
	for _, have := range w.never {
		if have != key {
			next = append(next, have)
		}
	}
	if !watch && key != "" {
		next = append(next, key)
	}
	next = notchNeverList(next)
	save := w.save
	w.mu.Unlock()
	if save != nil {
		if err := save(next); err != nil {
			return w.Never(), err
		}
	}
	w.mu.Lock()
	w.never = next
	w.mu.Unlock()
	w.tell()
	return next, nil
}

func (w *NotchWhere) Never() []string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return append([]string{}, w.never...)
}

// SetFront is the system saying which app is in front. icon is its picture as
// a PNG, or nil when it has none or it was given before.
func (w *NotchWhere) SetFront(front notchFront, icon []byte) {
	front.App = notchAppKey(front.App)
	if len(icon) > 0 && len(icon) <= notchIconMaxBytes {
		front.Icon = notchIconKey(icon)
	}
	w.mu.Lock()
	if front.Icon != "" && len(icon) > 0 {
		if len(w.icons) >= 48 {
			// Enough for a day's apps. Start again rather than keep count.
			w.icons = map[string][]byte{}
		}
		w.icons[front.Icon] = icon
	}
	w.front = front
	w.mu.Unlock()
	w.tell()
}

// SetPassword is the system saying a password field took, or gave up, the keyboard.
func (w *NotchWhere) SetPassword(password bool) {
	w.mu.Lock()
	changed := w.front.Password != password
	w.front.Password = password
	w.mu.Unlock()
	if changed {
		w.tell()
	}
}

// SetStill is whether the person's hands have been still for notchStillMs.
func (w *NotchWhere) SetStill(still bool) {
	w.mu.Lock()
	changed := w.still != still
	w.still = still
	w.mu.Unlock()
	if changed {
		w.tell()
	}
}

// Look is why this program is not looking now, or "" when it is. Always ""
// with the notch off: then nothing here holds the observers back.
func (w *NotchWhere) Look() notchLook {
	w.mu.Lock()
	defer w.mu.Unlock()
	if !w.on {
		return notchLooking
	}
	return notchLookFor(w.front, w.never)
}

// Refuses says whether what an observer itself read (the app and the title it
// found when it looked) must not be sent. The observers read the front window
// on their own, a moment after this file last heard of it, so they are asked
// again with what they found.
func (w *NotchWhere) Refuses(app, title string) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	if !w.on {
		return false
	}
	seen := notchFront{App: notchAppKey(app), Title: title}
	// The observer does not know the site. If it is looking at the browser
	// this file last heard of, the site is the one heard then.
	if seen.App == w.front.App {
		seen.Site, seen.SiteOld = w.front.Site, w.front.SiteOld
	}
	if notchLookFor(seen, w.never) != notchLooking {
		return true
	}
	// Another window of that browser (its title is not the one heard of): the
	// site heard of is not its site. Judged by the site of the window in
	// front, a bank in a second window was looked at whenever the first one
	// showed something harmless. Its own site is not known, so its title is
	// all there is.
	if seen.Site != "" && title != w.front.Title {
		seen.Site = ""
		return notchLookFor(seen, w.never) != notchLooking
	}
	return false
}

// HasNever says whether the person's list holds anything back now: the notch
// is on and the list has an entry. Without one, nothing need be named.
func (w *NotchWhere) HasNever() bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.on && len(w.never) > 0
}

// SiteKnown says whether a window's site, as far as the list goes, is known:
// the app is not a browser, or is on the list itself, or no site is on the
// list, or the window is the one in front with that title and its site was
// read for that title (not SiteOld). Only then does NeverWatches answer for a
// listed site (review8 R1).
func (w *NotchWhere) SiteKnown(app, title string) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	if !w.on || !notchIsBrowser(app) || notchNeverHasApp(w.never, notchAppKey(app)) {
		return true
	}
	sites := false
	for _, entry := range w.never {
		if strings.HasPrefix(entry, notchSiteMark) {
			sites = true
			break
		}
	}
	if !sites {
		return true
	}
	return notchAppKey(app) == w.front.App && title == w.front.Title && !w.front.SiteOld
}

// NeverWatches says whether a window is of an app, or shows a site, that is on the
// person's list. Its site is known only for the window in front, as Refuses
// knows it; another window of that browser is judged by its program alone.
func (w *NotchWhere) NeverWatches(app, title string) bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	if !w.on {
		return false
	}
	if notchNeverHasApp(w.never, app) {
		return true
	}
	return notchAppKey(app) == w.front.App && title == w.front.Title && notchNeverHasSite(w.never, w.front.Site)
}

// oleBoolIsTrue reads a yes or no that Windows handed over in a VARIANT.
//
// A VARIANT's yes or no is 16 bits. The field it travels in is 64 bits wide,
// and the other 48 are not promised to be zero: what answers from another
// program can leave anything in them. Read whole, a "no" with stray bits
// above it came out as "yes". That is how the notch came to believe a
// password was being typed on the bare desktop and in ordinary windows, and
// turned its eyes away (the owner's machine, 15 November 2026: five times in
// four minutes, some of them for less than a second).
func oleBoolIsTrue(val int64) bool {
	return uint16(val) != 0
}

// payload is what the brain is told. While this program looks away the title
// is not said: it is text from a window nobody is to read.
func notchWherePayload(front notchFront, look notchLook, still bool, never []string) map[string]any {
	title, site, icon := front.Title, front.Site, front.Icon
	// Nor the icon: it can be a site's own, kept up through a new title or
	// from before the person left the browser, and its key would tell the
	// brain which site the person is still in (review of December 2026).
	if look != notchLooking {
		title, icon = "", ""
	}
	// Nor is the site, for a password or a bank, or in a program the person
	// said never to watch: "it sees nothing here" is also where they are in
	// it. Until 2 December 2026 the site of every tab of such a browser was
	// told (the audit of 1 December 2026). For a site that is itself on the
	// list it is told: the person put it there by its name, and has to be
	// able to take it off.
	if look == notchLookPassword || look == notchLookBank || (look == notchLookNever && !notchNeverHasSite(never, site)) {
		site = ""
	}
	return map[string]any{
		"app": front.App, "name": front.Name, "title": title, "site": site, "icon": icon,
		"look": string(look), "still": still, "never": append([]string{}, never...),
	}
}

// How many of the icons told last are taken as kept by the brain. It keeps
// more (ICONS_KEPT in src/notch/where.ts), and drops the one told longest
// ago first, so any of these is still there. One told longer ago than these
// is sent again. Until December 2026 each icon went once per connection
// whatever the brain kept: after 64 others had come, an app or a site was
// named by a key the brain had let go, and showed no icon at all.
const notchIconsSentKept = 32

// sentIcon says whether key went out among the last notchIconsSentKept
// icons told, and makes it the one told last. Under mu.
func (w *NotchWhere) sentIcon(key string) bool {
	for i, have := range w.sent {
		if have == key {
			w.sent = append(append(w.sent[:i:i], w.sent[i+1:]...), key)
			return true
		}
	}
	if len(w.sent) >= notchIconsSentKept {
		w.sent = append(w.sent[:0:0], w.sent[len(w.sent)-notchIconsSentKept+1:]...)
	}
	return false
}

// tell says the state to the brain, if it is connected and anything changed.
// One tell at a time, from deciding what is said to handing it over: two at
// once could hand the newer state over first, and the older one after it
// would then stand, with nothing left to correct it.
func (w *NotchWhere) tell() {
	w.telling.Lock()
	defer w.telling.Unlock()
	w.mu.Lock()
	if !w.on || w.send == nil {
		w.mu.Unlock()
		return
	}
	look := notchLookFor(w.front, w.never)
	payload := notchWherePayload(w.front, look, w.still, w.never)
	// While Jarvis is paused or watching is off (observers_pause.go) the
	// title and the site are not told, nor the icon, which can be the site's
	// own (owner, 10 Dec 2026). The app is. "paused" says that the rest was
	// held back: no title is not a bare desktop, and no site is not a site
	// left. Nor why it would look away (S6): "bank" or "password" says what is
	// in front as well as a title does.
	paused := screenObserversPaused.Load()
	if paused {
		payload["title"], payload["site"], payload["icon"], payload["look"], payload["paused"] = "", "", "", "", true
	}
	said := strings.Join([]string{w.front.App, w.front.Name, payload["title"].(string), payload["site"].(string), payload["icon"].(string), payload["look"].(string),
		map[bool]string{true: "still", false: "moving"}[w.still], strings.Join(w.never, ","), map[bool]string{true: "paused", false: ""}[paused]}, "\x00")
	if said == w.last {
		w.mu.Unlock()
		return
	}
	w.last = said
	// Why, and never where: a notch that turns its eyes aside for no reason
	// the person can see has to be explainable from the log afterwards.
	if look != w.lastLook {
		w.lastLook = look
		switch {
		case look == notchLooking:
			log.Printf("[notch] where: looking again")
		case look == notchLookBank && w.front.Site != "":
			log.Printf("[notch] where: looking away (bank, by the site's address)")
		case look == notchLookBank:
			log.Printf("[notch] where: looking away (bank, by a word in the window's title)")
		default:
			log.Printf("[notch] where: looking away (%s)", look)
		}
	}
	var icon []byte
	// The picture goes once per connection while the brain still keeps it,
	// and never while looking away: then no app is shown at all.
	if w.front.Icon != "" && look == notchLooking && !paused {
		if !w.sentIcon(w.front.Icon) {
			if png, ok := w.icons[w.front.Icon]; ok {
				icon = png
				w.sent = append(w.sent, w.front.Icon)
			}
		}
	}
	send := w.send
	w.mu.Unlock()
	send(payload, icon)
}
