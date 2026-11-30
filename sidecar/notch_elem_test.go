package main

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
)

// The look's reading of what a program says about itself, as tables: what a
// place or a line is taken to mean (settle), what is read of it (describe),
// what a line holds (things in, siblings) and the names round a place
// (around).
//
// The rows are Windows and the Mac as they are on notch/main (9e7baec27):
// notch_look_windows.go and notch_look_darwin.go. winThen* and macThen* below
// are that code written out again over a fake desktop: the same calls in the
// same order, with UI Automation and the accessibility interface swapped for
// the fake. Every table runs against both copies, so a row that does not hold
// there is a row that is wrong about today.
//
// The fake's reads, by platform:
//   - Windows reads each property when it is asked, and names and values come
//     back as the program wrote them (the look tidies them). A child the
//     program gives that is not an element still takes its place in the list.
//   - The Mac reads a thing whole when it is fetched, tidied. A light read
//     gives no value; a full read gives the name a field's label lends it
//     (full) and the value. A secure field gives no value either way. A
//     child that is not an element is passed over and takes no place.

// ---------------------------------------------------------------------------
// The fake desktop
// ---------------------------------------------------------------------------

type elemFake struct {
	role, local string
	rect        lookRect
	name, value string
	// The name a Mac full read gives ("" is the same as name).
	full   string
	secure bool
	// Not an element: Windows gives nil in its place, the Mac passes it over.
	hole bool
	// Where the node is found by a place, when not its whole rect.
	hit  *lookRect
	kids []*elemFake
	up   *elemFake
}

func ef(role, local string, r lookRect, name string, kids ...*elemFake) *elemFake {
	n := &elemFake{role: role, local: local, rect: r, name: name, kids: kids}
	for _, k := range kids {
		k.up = n
	}
	return n
}

func (n *elemFake) val(v string) *elemFake       { n.value = v; return n }
func (n *elemFake) fullName(v string) *elemFake  { n.full = v; return n }
func (n *elemFake) secret() *elemFake            { n.secure = true; return n }
func (n *elemFake) notElem() *elemFake           { n.hole = true; return n }
func (n *elemFake) foundIn(r lookRect) *elemFake { n.hit = &r; return n }

// A handle on an element, as the system hands one over: it must be given
// back once.
type elemHandle struct {
	n        *elemFake
	released bool
	d        *elemDesk
}

func (h *elemHandle) release() {
	if h.released {
		h.d.double++
		return
	}
	h.released = true
	h.d.open--
}

type elemDesk struct {
	root   *elemFake
	open   int
	double int
	taken  int
	// How often a secure field's value was asked for, and how often no
	// children at all were asked for (the shared reading).
	secretRead int
	wasted     int
}

func (d *elemDesk) take(n *elemFake) *elemHandle {
	d.open++
	d.taken++
	return &elemHandle{n: n, d: d}
}

// elemDeepest is the deepest element at a place: the children are asked
// first, in order, even where the parent does not hold the place.
func elemDeepest(n *elemFake, p lookPoint) *elemFake {
	for _, k := range n.kids {
		if k.hole {
			continue
		}
		if found := elemDeepest(k, p); found != nil {
			return found
		}
	}
	area := n.rect
	if n.hit != nil {
		area = *n.hit
	}
	if area.holds(p.X, p.Y) {
		return n
	}
	return nil
}

func (d *elemDesk) at(p lookPoint) *elemFake {
	if d.root == nil || !d.root.rect.holds(p.X, p.Y) {
		return nil
	}
	return elemDeepest(d.root, p)
}

// ---- Windows' calls (uia_windows.go), over the fake ----

func (d *elemDesk) uiaFromPoint(p lookPoint) (*elemHandle, error) {
	n := d.at(p)
	if n == nil {
		return nil, fmt.Errorf("nothing")
	}
	return d.take(n), nil
}

func (d *elemDesk) uiaParent(h *elemHandle) (*elemHandle, error) {
	if h.n.up == nil {
		return nil, nil
	}
	return d.take(h.n.up), nil
}

func (d *elemDesk) uiaRole(h *elemHandle) string         { return h.n.role }
func (d *elemDesk) uiaLocal(h *elemHandle) string        { return h.n.local }
func (d *elemDesk) uiaRect(h *elemHandle) lookRect       { return h.n.rect }
func (d *elemDesk) uiaName(h *elemHandle) string         { return h.n.name }
func (d *elemDesk) uiaValue(h *elemHandle) string        { return h.n.value }
func (d *elemDesk) uiaPassword(h *elemHandle) bool       { return h.n.secure }
func (d *elemDesk) uiaFindAll(h *elemHandle) []*elemFake { return h.n.kids }
func (d *elemDesk) uiaGet(arr []*elemFake, i int) *elemHandle {
	if arr[i].hole {
		return nil
	}
	return d.take(arr[i])
}
func (d *elemDesk) uiaSame(a, b *elemHandle) bool { return a.n == b.n }

// ---- the Mac's calls (notch_mac_darwin.go), over the fake ----

type macThenElem struct {
	h      *elemHandle
	kind   string
	local  string
	name   string
	value  string
	rect   lookRect
	secure bool
}

func (e *macThenElem) release() {
	if e.h != nil {
		e.h.release()
		e.h = nil
	}
}

func (e macThenElem) held() bool { return e.h != nil }

func (d *elemDesk) macRead(h *elemHandle, light bool) macThenElem {
	n := h.n
	e := macThenElem{h: h, kind: n.role, local: n.local, rect: n.rect, secure: n.secure, name: lookClean(n.name)}
	if !light {
		if n.full != "" {
			e.name = lookClean(n.full)
		}
		if !n.secure {
			e.value = lookClean(n.value)
		}
	}
	return e
}

func (d *elemDesk) macElemAt(p lookPoint, light bool) (macThenElem, bool) {
	// macWinAt: no window there, nothing to ask.
	n := d.at(p)
	if n == nil {
		return macThenElem{}, false
	}
	return d.macRead(d.take(n), light), true
}

func (d *elemDesk) macParent(e macThenElem, light bool) (macThenElem, bool) {
	if !e.held() || e.h.n.up == nil {
		return macThenElem{}, false
	}
	return d.macRead(d.take(e.h.n.up), light), true
}

func (d *elemDesk) macChildren(e macThenElem, most int, light bool) []macThenElem {
	if !e.held() || most <= 0 {
		return nil
	}
	var out []macThenElem
	for _, k := range e.h.n.kids {
		if len(out) >= most {
			break
		}
		if k.hole {
			continue
		}
		out = append(out, d.macRead(d.take(k), light))
	}
	return out
}

func (d *elemDesk) macSame(a, b macThenElem) bool {
	return a.held() && b.held() && a.h.n == b.h.n
}

// macOf reads again a thing already held: no new hold.
func (d *elemDesk) macOf(h *elemHandle, light bool) (macThenElem, bool) {
	if h == nil {
		return macThenElem{}, false
	}
	return d.macRead(h, light), true
}

// ---------------------------------------------------------------------------
// Windows as it is (notch_look_windows.go, lookSettle .. lookSiblings, Around)
// ---------------------------------------------------------------------------

type winThenFound struct {
	elem  *elemHandle
	role  string
	local string
	rect  lookRect
}

func winThenRowLike(role, local string, r lookRect) bool {
	local = strings.ToLower(strings.TrimSpace(local))
	if local == "row" || role == "ListItem" || role == "TreeItem" {
		return true
	}
	return role == "DataItem" && lookKindOf(role, local, r) == "row"
}

func (d *elemDesk) winThenSettle(elem *elemHandle) winThenFound {
	read := func(e *elemHandle) winThenFound {
		return winThenFound{elem: e, role: d.uiaRole(e), local: d.uiaLocal(e), rect: d.uiaRect(e)}
	}
	leaf := read(elem)
	var item *winThenFound
	chain := []*elemHandle{elem}
	keep := func(found winThenFound) winThenFound {
		for _, e := range chain {
			if e != found.elem {
				e.release()
			}
		}
		return found
	}
	cur := leaf
	for climb := 0; ; climb++ {
		if winThenRowLike(cur.role, cur.local, cur.rect) && (climb == 0 || lookRowOf(cur.rect, leaf.rect)) {
			return keep(cur)
		}
		if item == nil && (lookItemRoles[cur.role] || lookKindOf(cur.role, cur.local, cur.rect) != "thing") && cur.role != "Text" {
			found := cur
			item = &found
		}
		if climb >= notchLookClimb {
			break
		}
		parent, err := d.uiaParent(cur.elem)
		if err != nil || parent == nil {
			break
		}
		chain = append(chain, parent)
		next := read(parent)
		if lookEdgeRoles[next.role] && !winThenRowLike(next.role, next.local, next.rect) {
			break
		}
		cur = next
	}
	if item != nil {
		return keep(*item)
	}
	return keep(leaf)
}

func (d *elemDesk) winThenDescribe(found winThenFound, light bool) lookThing {
	thing := lookThing{
		Kind: lookKindOf(found.role, found.local, found.rect),
		Role: found.role,
		Name: lookClean(d.uiaName(found.elem)),
		Rect: found.rect,
	}
	secret := d.uiaPassword(found.elem)
	if light || secret {
		return thing
	}
	if value := lookClean(d.uiaValue(found.elem)); value != thing.Name {
		thing.Value = value
	}
	if thing.Kind != "row" && thing.Kind != "item" {
		return thing
	}
	children := d.uiaFindAll(found.elem)
	count := min(len(children), notchLookMaxParts)
	for i := 0; i < count; i++ {
		child := d.uiaGet(children, i)
		if child == nil {
			continue
		}
		if !d.uiaPassword(child) {
			text := lookClean(d.uiaValue(child))
			if text == "" {
				text = lookClean(d.uiaName(child))
			}
			if text != "" {
				thing.Parts = append(thing.Parts, truncateRunes(text, notchLookPartRunes))
			}
		}
		child.release()
	}
	if len(thing.Parts) == 1 && thing.Parts[0] == thing.Name {
		thing.Parts = nil
	}
	return thing
}

func (d *elemDesk) winThenThingAt(at lookPoint, light bool) (lookThing, bool) {
	elem, err := d.uiaFromPoint(at)
	if err != nil || elem == nil {
		return lookThing{}, false
	}
	found := d.winThenSettle(elem)
	defer found.elem.release()
	thing := d.winThenDescribe(found, light)
	return thing, !thing.Rect.empty()
}

func (d *elemDesk) winThenThingsIn(line []lookPoint, light bool) []lookThing {
	var found []winThenFound
	defer func() {
		for _, f := range found {
			f.elem.release()
		}
	}()
	seen := map[string]bool{}
	for _, p := range lookSamplePoints(line, notchLookSamples) {
		elem, err := d.uiaFromPoint(p)
		if err != nil || elem == nil {
			continue
		}
		f := d.winThenSettle(elem)
		key := fmt.Sprintf("%s|%d|%d|%d|%d", f.role, f.rect.X, f.rect.Y, f.rect.W, f.rect.H)
		if seen[key] || f.rect.empty() {
			f.elem.release()
			continue
		}
		seen[key] = true
		found = append(found, f)
	}
	if len(found) == 0 {
		return []lookThing{}
	}
	if len(found) >= 2 {
		if things, ok := d.winThenSiblings(found, line, light); ok {
			return things
		}
	}
	things := make([]lookThing, 0, len(found))
	for _, f := range found {
		if lookCovers(line, f.rect) {
			things = append(things, d.winThenDescribe(f, light))
		}
	}
	if len(things) == 0 {
		for _, f := range found {
			things = append(things, d.winThenDescribe(f, light))
		}
	}
	return things
}

func (d *elemDesk) winThenSiblings(found []winThenFound, line []lookPoint, light bool) ([]lookThing, bool) {
	parent, err := d.uiaParent(found[0].elem)
	if err != nil || parent == nil {
		return nil, false
	}
	defer parent.release()
	for _, f := range found[1:] {
		other, err := d.uiaParent(f.elem)
		if err != nil || other == nil {
			return nil, false
		}
		same := d.uiaSame(parent, other)
		other.release()
		if !same {
			return nil, false
		}
	}
	children := d.uiaFindAll(parent)
	var things []lookThing
	count := min(len(children), notchLookMaxSiblings)
	for i := 0; i < count && len(things) < notchLookMaxThings; i++ {
		child := d.uiaGet(children, i)
		if child == nil {
			continue
		}
		rect := d.uiaRect(child)
		if lookCovers(line, rect) {
			things = append(things, d.winThenDescribe(winThenFound{
				elem: child, role: d.uiaRole(child), local: d.uiaLocal(child), rect: rect,
			}, light))
		}
		child.release()
	}
	return things, len(things) > 0
}

func (d *elemDesk) winThenAround(at lookPoint) []string {
	elem, err := d.uiaFromPoint(at)
	if err != nil || elem == nil {
		return []string{}
	}
	var names []string
	cur := elem
	for climb := 0; climb < 14 && cur != nil; climb++ {
		role := d.uiaRole(cur)
		if !d.uiaPassword(cur) {
			if name := d.uiaName(cur); name != "" {
				names = append(names, name)
			}
		}
		parent, perr := d.uiaParent(cur)
		cur.release()
		cur = nil
		if perr != nil || parent == nil || role == "Window" {
			if parent != nil {
				parent.release()
			}
			break
		}
		cur = parent
	}
	if cur != nil {
		cur.release()
	}
	return names
}

// ---------------------------------------------------------------------------
// The Mac as it is (notch_look_darwin.go, macRowLike .. macSiblings, Around)
// ---------------------------------------------------------------------------

func macThenRowLike(e macThenElem) bool {
	if e.local == "row" || e.kind == "ListItem" || e.kind == "TreeItem" {
		return true
	}
	return e.kind == "DataItem" && lookKindOf(e.kind, e.local, e.rect) == "row"
}

func (d *elemDesk) macThenSettle(leaf macThenElem) macThenElem {
	chain := []macThenElem{leaf}
	keep := func(found macThenElem) macThenElem {
		for i := range chain {
			if chain[i].h != found.h {
				chain[i].release()
			}
		}
		return found
	}
	var item *macThenElem
	cur := leaf
	for climb := 0; ; climb++ {
		if macThenRowLike(cur) && (climb == 0 || lookRowOf(cur.rect, leaf.rect)) {
			return keep(cur)
		}
		if item == nil && (lookItemRoles[cur.kind] || lookKindOf(cur.kind, cur.local, cur.rect) != "thing") && cur.kind != "Text" {
			found := cur
			item = &found
		}
		if climb >= notchLookClimb {
			break
		}
		parent, ok := d.macParent(cur, true)
		if !ok {
			break
		}
		chain = append(chain, parent)
		if lookEdgeRoles[parent.kind] && !macThenRowLike(parent) {
			break
		}
		cur = parent
	}
	if item != nil {
		return keep(*item)
	}
	return keep(leaf)
}

func macThenSays(e macThenElem) string {
	if e.secure {
		return ""
	}
	if e.value != "" {
		return e.value
	}
	return e.name
}

func (d *elemDesk) macThenDescribe(found macThenElem, light bool) lookThing {
	thing := lookThing{Kind: lookKindOf(found.kind, found.local, found.rect), Role: found.kind, Name: found.name, Rect: found.rect}
	if light || found.secure || !found.held() {
		return thing
	}
	if full, ok := d.macOf(found.h, false); ok {
		if full.name != "" {
			thing.Name = full.name
		}
		if full.value != thing.Name {
			thing.Value = full.value
		}
	}
	if thing.Kind != "row" && thing.Kind != "item" {
		return thing
	}
	for _, cell := range d.macChildren(found, notchLookMaxParts, false) {
		text := macThenSays(cell)
		if text == "" && !cell.secure {
			for _, inner := range d.macChildren(cell, 3, false) {
				if text == "" {
					text = macThenSays(inner)
				}
				inner.release()
			}
		}
		if text != "" {
			thing.Parts = append(thing.Parts, truncateRunes(text, notchLookPartRunes))
		}
		cell.release()
	}
	if len(thing.Parts) == 1 && thing.Parts[0] == thing.Name {
		thing.Parts = nil
	}
	return thing
}

func (d *elemDesk) macThenFound(at lookPoint) (macThenElem, bool) {
	leaf, ok := d.macElemAt(at, true)
	if !ok {
		return macThenElem{}, false
	}
	return d.macThenSettle(leaf), true
}

func (d *elemDesk) macThenThingAt(at lookPoint, light bool) (lookThing, bool) {
	found, ok := d.macThenFound(at)
	if !ok {
		return lookThing{}, false
	}
	defer found.release()
	thing := d.macThenDescribe(found, light)
	return thing, !thing.Rect.empty()
}

func (d *elemDesk) macThenThingsIn(line []lookPoint, light bool) []lookThing {
	var found []macThenElem
	defer func() {
		for i := range found {
			found[i].release()
		}
	}()
	seen := map[string]bool{}
	for _, p := range lookSamplePoints(line, notchLookSamples) {
		f, ok := d.macThenFound(p)
		if !ok {
			continue
		}
		key := fmt.Sprintf("%s|%d|%d|%d|%d", f.kind, f.rect.X, f.rect.Y, f.rect.W, f.rect.H)
		if seen[key] || f.rect.empty() {
			f.release()
			continue
		}
		seen[key] = true
		found = append(found, f)
	}
	if len(found) == 0 {
		return []lookThing{}
	}
	if len(found) >= 2 {
		if things, ok := d.macThenSiblings(found, line, light); ok {
			return things
		}
	}
	things := make([]lookThing, 0, len(found))
	for _, f := range found {
		if lookCovers(line, f.rect) {
			things = append(things, d.macThenDescribe(f, light))
		}
	}
	if len(things) == 0 {
		for _, f := range found {
			things = append(things, d.macThenDescribe(f, light))
		}
	}
	return things
}

func (d *elemDesk) macThenSiblings(found []macThenElem, line []lookPoint, light bool) ([]lookThing, bool) {
	parent, ok := d.macParent(found[0], true)
	if !ok {
		return nil, false
	}
	defer parent.release()
	for _, f := range found[1:] {
		other, ok := d.macParent(f, true)
		if !ok {
			return nil, false
		}
		same := d.macSame(parent, other)
		other.release()
		if !same {
			return nil, false
		}
	}
	var things []lookThing
	for _, child := range d.macChildren(parent, notchLookMaxSiblings, true) {
		if len(things) < notchLookMaxThings && lookCovers(line, child.rect) {
			things = append(things, d.macThenDescribe(child, light))
		}
		child.release()
	}
	return things, len(things) > 0
}

func (d *elemDesk) macThenAround(at lookPoint) []string {
	cur, ok := d.macElemAt(at, true)
	if !ok {
		return nil
	}
	var names []string
	for climb := 0; climb < 14; climb++ {
		if !cur.secure && cur.name != "" {
			names = append(names, cur.name)
		}
		if cur.kind == "Window" {
			break
		}
		parent, ok := d.macParent(cur, true)
		if !ok {
			break
		}
		cur.release()
		cur = parent
	}
	cur.release()
	return names
}

// ---------------------------------------------------------------------------
// The readers the tables run against
// ---------------------------------------------------------------------------

// elemReader is one way of reading the fake desktop: one of the copies of
// today, or (once there is one) the shared reading over a platform's fake.
type elemReader struct {
	name     string
	mac      bool
	thingAt  func(d *elemDesk, at lookPoint, light bool) (lookThing, bool)
	thingsIn func(d *elemDesk, line []lookPoint, light bool) []lookThing
	around   func(d *elemDesk, at lookPoint) []string
}

var elemReaders = []elemReader{
	{
		name:     "windows then",
		thingAt:  (*elemDesk).winThenThingAt,
		thingsIn: (*elemDesk).winThenThingsIn,
		around:   (*elemDesk).winThenAround,
	},
	{
		name:     "mac then",
		mac:      true,
		thingAt:  (*elemDesk).macThenThingAt,
		thingsIn: (*elemDesk).macThenThingsIn,
		around:   (*elemDesk).macThenAround,
	},
	{
		name: "windows shared",
		thingAt: func(d *elemDesk, at lookPoint, light bool) (lookThing, bool) {
			return lookThingAt(elemWinElems{d}, at, light, 0)
		},
		thingsIn: func(d *elemDesk, line []lookPoint, light bool) []lookThing {
			return lookThingsIn(elemWinElems{d}, line, light, 0)
		},
		around: func(d *elemDesk, at lookPoint) []string { return lookAroundOf(elemWinElems{d}, at) },
	},
	{
		name: "mac shared",
		mac:  true,
		thingAt: func(d *elemDesk, at lookPoint, light bool) (lookThing, bool) {
			return lookThingAt(elemMacElems{d}, at, light, 3)
		},
		thingsIn: func(d *elemDesk, line []lookPoint, light bool) []lookThing {
			return lookThingsIn(elemMacElems{d}, line, light, 3)
		},
		around: func(d *elemDesk, at lookPoint) []string { return lookAroundOf(elemMacElems{d}, at) },
	},
}

// ---------------------------------------------------------------------------
// The shared reading (notch_elem.go) over each platform's way of fetching:
// what lookUIAElem (notch_look_windows.go) and macLookElem
// (notch_look_darwin.go) do, over the fake.
// ---------------------------------------------------------------------------

type elemWinElems struct{ d *elemDesk }

func (w elemWinElems) Read(read func(at lookElemAt)) bool {
	read(func(p lookPoint) (lookElem, bool) {
		h, err := w.d.uiaFromPoint(p)
		if err != nil || h == nil {
			return nil, false
		}
		return &elemWin{d: w.d, h: h}, true
	})
	return true
}

// elemWin reads a property when it is asked, each once, and counts the reads.
type elemWin struct {
	d     *elemDesk
	h     *elemHandle
	reads map[string]int
}

func (e *elemWin) count(what string) {
	if e.reads == nil {
		e.reads = map[string]int{}
	}
	e.reads[what]++
}
func (e *elemWin) Role() string   { e.count("role"); return e.d.uiaRole(e.h) }
func (e *elemWin) Local() string  { e.count("local"); return e.d.uiaLocal(e.h) }
func (e *elemWin) Rect() lookRect { e.count("rect"); return e.d.uiaRect(e.h) }
func (e *elemWin) Name() string   { e.count("name"); return lookClean(e.d.uiaName(e.h)) }
func (e *elemWin) Value() string {
	e.count("value")
	if e.d.uiaPassword(e.h) {
		// The look never asks a secure field for its value.
		e.d.secretRead++
	}
	return lookClean(e.d.uiaValue(e.h))
}
func (e *elemWin) Secure() bool { e.count("secure"); return e.d.uiaPassword(e.h) }
func (e *elemWin) Full() (string, string, bool) {
	return e.Name(), e.Value(), true
}
func (e *elemWin) Parent() (lookElem, bool) {
	p, err := e.d.uiaParent(e.h)
	if err != nil || p == nil {
		return nil, false
	}
	return &elemWin{d: e.d, h: p}, true
}
func (e *elemWin) Children(most int, light bool) []lookElem {
	if most <= 0 {
		// A call across to the program for nothing.
		e.d.wasted++
	}
	arr := e.d.uiaFindAll(e.h)
	var out []lookElem
	for i := 0; i < min(len(arr), most); i++ {
		if c := e.d.uiaGet(arr, i); c != nil {
			out = append(out, &elemWin{d: e.d, h: c})
		}
	}
	return out
}
func (e *elemWin) Same(other lookElem) bool {
	o, ok := other.(*elemWin)
	return ok && e.d.uiaSame(e.h, o.h)
}
func (e *elemWin) Release() { e.h.release() }

type elemMacElems struct{ d *elemDesk }

func (m elemMacElems) Read(read func(at lookElemAt)) bool {
	read(func(p lookPoint) (lookElem, bool) {
		e, ok := m.d.macElemAt(p, true)
		if !ok {
			return nil, false
		}
		return &elemMac{d: m.d, e: e}, true
	})
	return true
}

type elemMac struct {
	d *elemDesk
	e macThenElem
}

func (m *elemMac) Role() string   { return m.e.kind }
func (m *elemMac) Local() string  { return m.e.local }
func (m *elemMac) Rect() lookRect { return m.e.rect }
func (m *elemMac) Name() string   { return m.e.name }
func (m *elemMac) Value() string  { return m.e.value }
func (m *elemMac) Secure() bool   { return m.e.secure }
func (m *elemMac) Full() (string, string, bool) {
	if !m.e.held() {
		return "", "", false
	}
	full, ok := m.d.macOf(m.e.h, false)
	if !ok {
		return "", "", false
	}
	return full.name, full.value, true
}
func (m *elemMac) Parent() (lookElem, bool) {
	p, ok := m.d.macParent(m.e, true)
	if !ok {
		return nil, false
	}
	return &elemMac{d: m.d, e: p}, true
}
func (m *elemMac) Children(most int, light bool) []lookElem {
	var out []lookElem
	for _, c := range m.d.macChildren(m.e, most, light) {
		out = append(out, &elemMac{d: m.d, e: c})
	}
	return out
}
func (m *elemMac) Same(other lookElem) bool {
	o, ok := other.(*elemMac)
	return ok && m.d.macSame(m.e, o.e)
}
func (m *elemMac) Release() { m.e.release() }

// A reading that cannot begin (Windows: no walker, or the COM thread failed)
// gives nothing: no thing, nil for a line, no names.
type elemNoElems struct{}

func (elemNoElems) Read(read func(at lookElemAt)) bool { return false }

func TestLookElemSharedReadingThatCannotBegin(t *testing.T) {
	if thing, ok := lookThingAt(elemNoElems{}, lookPoint{1, 1}, false, 0); ok || !reflect.DeepEqual(thing, lookThing{}) {
		t.Fatalf("thing at: %+v %v", thing, ok)
	}
	if things := lookThingsIn(elemNoElems{}, elemBox(0, 0, 50, 50), false, 0); things != nil {
		t.Fatalf("things in: %+v, want nil", things)
	}
	if names := lookAroundOf(elemNoElems{}, lookPoint{1, 1}); names != nil {
		t.Fatalf("around: %q", names)
	}
}

// What is typed into a password field is never asked for, by any reading,
// and a secure cell is not looked inside.
func TestLookElemSharedNeverReadsASecret(t *testing.T) {
	for _, scene := range []func() *elemFake{elemForm, elemOddRows} {
		d := &elemDesk{root: scene()}
		for y := 0; y < 600; y += 5 {
			for x := 0; x < 800; x += 25 {
				lookThingAt(elemWinElems{d}, lookPoint{x, y}, false, 3)
				lookAroundOf(elemWinElems{d}, lookPoint{x, y})
			}
		}
		lookThingsIn(elemWinElems{d}, elemBox(0, 0, 800, 600), false, 3)
		if d.secretRead != 0 {
			t.Fatalf("a secure field's value was asked for %d times", d.secretRead)
		}
		d.settled(t, "secrets")
	}
}

// Windows reads a property only when the reading needs it: past the sixty
// things a line may hold, the rest of a container's children are not
// measured. (They are fetched, as handles, which on notch/main they were not:
// no property of one is read.)
func TestLookElemSharedReadsNoMoreThanItKeeps(t *testing.T) {
	d := &elemDesk{root: elemManyRows(80)}
	var kids []*elemWin
	elems := elemSpyElems{d: d, made: &kids}
	things := lookThingsIn(elems, elemBox(-5, -2, 300, 804), true, 0)
	if len(things) != notchLookMaxThings {
		t.Fatalf("%d things, want %d", len(things), notchLookMaxThings)
	}
	// Every child of the list is fetched; only those up to the sixtieth
	// that is kept are measured.
	read := 0
	for _, k := range kids {
		if k.reads["rect"] > 0 {
			read++
			if k.h.n.rect.Y >= 10*notchLookMaxThings {
				t.Fatalf("row at %d was measured after the line was full", k.h.n.rect.Y)
			}
		}
	}
	if len(kids) != 80 || read != notchLookMaxThings {
		t.Fatalf("%d children fetched, %d measured", len(kids), read)
	}
	d.settled(t, "spy")
}

type elemSpyElems struct {
	d    *elemDesk
	made *[]*elemWin
}

func (s elemSpyElems) Read(read func(at lookElemAt)) bool {
	read(func(p lookPoint) (lookElem, bool) {
		h, err := s.d.uiaFromPoint(p)
		if err != nil || h == nil {
			return nil, false
		}
		return &elemSpy{elemWin: elemWin{d: s.d, h: h}, made: s.made}, true
	})
	return true
}

type elemSpy struct {
	elemWin
	made *[]*elemWin
}

func (e *elemSpy) Parent() (lookElem, bool) {
	p, err := e.d.uiaParent(e.h)
	if err != nil || p == nil {
		return nil, false
	}
	return &elemSpy{elemWin: elemWin{d: e.d, h: p}, made: e.made}, true
}

func (e *elemSpy) Children(most int, light bool) []lookElem {
	arr := e.d.uiaFindAll(e.h)
	var out []lookElem
	for i := 0; i < min(len(arr), most); i++ {
		if c := e.d.uiaGet(arr, i); c != nil {
			n := &elemSpy{elemWin: elemWin{d: e.d, h: c}, made: e.made}
			*e.made = append(*e.made, &n.elemWin)
			out = append(out, n)
		}
	}
	return out
}

func (e *elemSpy) Same(other lookElem) bool {
	o, ok := other.(*elemSpy)
	return ok && e.d.uiaSame(e.h, o.h)
}

func (d *elemDesk) settled(t *testing.T, how string) {
	t.Helper()
	if d.open != 0 || d.double != 0 {
		t.Fatalf("%s: %d handles not given back, %d given back twice (of %d taken)", how, d.open, d.double, d.taken)
	}
	if d.wasted != 0 {
		t.Fatalf("%s: no children were asked for %d times", how, d.wasted)
	}
}

// A rectangle drawn as a line round it.
func elemBox(x, y, w, h int) []lookPoint {
	return []lookPoint{{x, y}, {x + w, y}, {x + w, y + h}, {x, y + h}}
}

// ---------------------------------------------------------------------------
// The scenes
// ---------------------------------------------------------------------------

// Explorer's list: rows whose cells keep the words in their value and the
// column's name in their name.
func elemExplorer(rows int) *elemFake {
	var items []*elemFake
	files := []string{" report.pdf ", "notes.txt", "photo.jpg", "plan\t2027.xlsx", "song.mp3"}
	for i := 0; i < rows; i++ {
		y := 60 + 22*i
		file := files[i%len(files)]
		items = append(items, ef("ListItem", "", lookRect{0, y, 600, 22}, file,
			ef("Edit", "", lookRect{0, y, 200, 22}, "Name").val(file),
			ef("Edit", "", lookRect{200, y, 200, 22}, "Date modified").val(fmt.Sprintf("1/%d/2026", i+1)),
			ef("Edit", "", lookRect{400, y, 200, 22}, "Size").val(fmt.Sprintf("%d KB", 10+i)),
		))
	}
	return ef("Window", "", lookRect{0, 0, 800, 600}, "Downloads  -  File Explorer",
		ef("Pane", "", lookRect{0, 40, 800, 560}, "Shell Folder View",
			ef("List", "", lookRect{0, 40, 800, 560}, "Items View", items...)))
}

// A web page's row: cells with no words of their own; the words are one or
// two steps further in.
func elemWebRow() *elemFake {
	return ef("Window", "", lookRect{0, 0, 800, 600}, "Inbox - Mail",
		ef("Document", "", lookRect{0, 0, 800, 600}, "Inbox",
			ef("Group", "", lookRect{0, 0, 800, 600}, "",
				ef("Custom", "row", lookRect{0, 100, 700, 30}, "",
					ef("Custom", "cell", lookRect{0, 100, 200, 30}, "",
						ef("Text", "", lookRect{10, 105, 80, 20}, "Alice")),
					ef("Custom", "cell", lookRect{200, 100, 200, 30}, "",
						ef("Group", "", lookRect{200, 100, 200, 30}, "",
							ef("Text", "", lookRect{210, 105, 80, 20}, "deep"))),
					ef("Custom", "Cell ", lookRect{400, 100, 300, 30}, "Lunch on Friday"),
				))))
}

func elemToolbar() *elemFake {
	return ef("Window", "", lookRect{0, 0, 800, 600}, "Editor",
		ef("ToolBar", "", lookRect{0, 0, 800, 40}, "Main",
			ef("Button", "", lookRect{10, 5, 60, 30}, "Save",
				ef("Text", "", lookRect{20, 10, 40, 20}, "Save")),
			ef("Button", "", lookRect{80, 5, 60, 30}, "Open"),
		),
		ef("ToolBar", "", lookRect{0, 40, 800, 40}, "Format",
			ef("Button", "", lookRect{10, 45, 60, 30}, "Bold"),
		),
		ef("Pane", "", lookRect{0, 80, 800, 520}, "Body",
			ef("Edit", "", lookRect{10, 90, 700, 500}, "Text editor").val("Dear Bob,"),
		))
}

func elemTallItem() *elemFake {
	return ef("Window", "", lookRect{0, 0, 800, 600}, "News",
		ef("Document", "", lookRect{0, 0, 800, 600}, "Front page",
			ef("ListItem", "", lookRect{0, 0, 800, 500}, "Section",
				ef("Text", "", lookRect{10, 10, 50, 16}, "word"))))
}

func elemDeepGroups() *elemFake {
	leaf := ef("Text", "", lookRect{100, 100, 30, 16}, "x")
	cur := leaf
	for i := 0; i < notchLookClimb; i++ {
		cur = ef("Group", "", lookRect{0, 0, 800, 600}, fmt.Sprintf("g%d", i), cur)
	}
	// A button one step past where the climb stops.
	cur = ef("Button", "", lookRect{0, 0, 800, 600}, "Far", cur)
	return ef("Window", "", lookRect{0, 0, 800, 600}, "Deep", ef("Pane", "", lookRect{0, 0, 800, 600}, "", cur))
}

func elemForm() *elemFake {
	return ef("Window", "", lookRect{0, 0, 800, 600}, "Sign in",
		ef("Pane", "", lookRect{0, 0, 800, 600}, "Account",
			ef("Edit", "", lookRect{100, 100, 300, 30}, "Password").val("hunter2").secret(),
			ef("Edit", "", lookRect{100, 150, 300, 30}, "").fullName("Email").val("a@b.c"),
			ef("Edit", "", lookRect{100, 200, 300, 30}, "Search").val(" Search"),
			// A full read that gives no name (a control character only).
			ef("Edit", "", lookRect{100, 250, 300, 30}, "Shown").fullName("\x01"),
			ef("Button", "", lookRect{0, 0, 0, 0}, "Ghost",
				ef("Text", "", lookRect{500, 500, 50, 20}, "Ghost")),
		))
}

// Rows whose cells are odd: one that names the row again, holes that are not
// elements, a secure cell, and more cells than are read.
func elemOddRows() *elemFake {
	var many []*elemFake
	for i := 0; i < 16; i++ {
		c := ef("Text", "", lookRect{i * 40, 200, 40, 20}, fmt.Sprintf("c%d", i))
		if i == 2 || i == 5 {
			c.notElem()
		}
		many = append(many, c)
	}
	return ef("Window", "", lookRect{0, 0, 800, 600}, "Odd",
		ef("List", "", lookRect{0, 0, 800, 600}, "Odd list",
			ef("ListItem", "", lookRect{0, 100, 600, 20}, "Only",
				ef("Text", "", lookRect{0, 100, 100, 20}, "Only")),
			ef("ListItem", "", lookRect{0, 140, 600, 20}, "Card",
				ef("Text", "", lookRect{0, 140, 100, 20}, "Visa"),
				ef("Edit", "", lookRect{100, 140, 100, 20}, "Number").val("4111").secret(),
				ef("Custom", "cell", lookRect{200, 140, 100, 20}, "",
					ef("Edit", "", lookRect{200, 140, 100, 20}, "PIN").val("1234").secret()),
				ef("Edit", "", lookRect{300, 140, 50, 20}, "",
					ef("Text", "", lookRect{300, 140, 50, 20}, "eye")).secret(),
				ef("Custom", "cell", lookRect{350, 140, 50, 20}, "",
					ef("Text", "", lookRect{350, 140, 25, 20}, "first"),
					ef("Text", "", lookRect{375, 140, 25, 20}, "second")),
				ef("Text", "", lookRect{400, 140, 200, 20}, elemLong),
			),
			ef("ListItem", "", lookRect{0, 200, 700, 20}, "Wide", many...),
		))
}

// A cell longer than a part may be.
var elemLong = strings.Repeat("abcdefghij", 15)

// Above the word: a button inside a section too tall to be its row; a link
// inside a button; a list inside a button.
func elemNested() *elemFake {
	return ef("Window", "", lookRect{0, 0, 800, 600}, "Nested",
		ef("Document", "", lookRect{0, 0, 800, 600}, "Page",
			ef("ListItem", "", lookRect{0, 0, 300, 500}, "Section",
				ef("Button", "", lookRect{10, 10, 80, 30}, "Reply",
					ef("Text", "", lookRect{20, 15, 40, 16}, "Reply"))),
			ef("Button", "", lookRect{300, 0, 200, 100}, "Card",
				ef("Hyperlink", "", lookRect{310, 10, 60, 20}, "More",
					ef("Text", "", lookRect{312, 12, 40, 16}, "More"))),
			ef("Button", "", lookRect{500, 0, 300, 100}, "Combo",
				ef("List", "", lookRect{500, 0, 300, 100}, "Inner",
					ef("Text", "", lookRect{510, 10, 40, 16}, "word"))),
		))
}

// Fields named only by their labels, which only the Mac's full read gives.
func elemLabels() *elemFake {
	return ef("Window", "", lookRect{0, 0, 800, 600}, "Form",
		ef("List", "", lookRect{0, 0, 800, 600}, "Fields",
			ef("Edit", "", lookRect{0, 0, 300, 30}, "").fullName("Email"),
			ef("Edit", "", lookRect{0, 30, 300, 30}, "").fullName("Phone"),
			ef("Edit", "", lookRect{0, 60, 300, 30}, "").fullName("Fax"),
		))
}

// Things that call themselves rows or say what they are in other ways: a
// row in a word with capitals, a pane that is a row, a wide data item, a
// heading.
func elemRowish() *elemFake {
	return ef("Window", "", lookRect{0, 0, 800, 600}, "Rowish",
		ef("Document", "", lookRect{0, 0, 800, 600}, "Doc",
			ef("Custom", " Row ", lookRect{0, 0, 600, 20}, "capital row",
				ef("Button", "", lookRect{10, 0, 40, 20}, "b1",
					ef("Text", "", lookRect{12, 2, 30, 16}, "b1"))),
			ef("Pane", "row", lookRect{0, 40, 600, 20}, "pane row",
				ef("Text", "", lookRect{10, 42, 50, 16}, "inside")),
			ef("DataItem", "", lookRect{0, 80, 800, 20}, "wide",
				ef("Button", "", lookRect{10, 80, 40, 20}, "b2",
					ef("Text", "", lookRect{12, 82, 30, 16}, "b2"))),
			ef("Custom", "heading", lookRect{0, 120, 400, 30}, "Title",
				ef("Text", "", lookRect{10, 125, 50, 20}, "Title")),
		))
}

// A big button with a small one on top of it that no place finds; and a link
// and a button that stand in the same rectangle, each found on its half.
func elemOverlap() *elemFake {
	return ef("Window", "", lookRect{0, 0, 800, 600}, "Overlap",
		ef("Pane", "", lookRect{0, 0, 800, 600}, "P",
			ef("Button", "", lookRect{0, 0, 100, 80}, "A"),
			ef("Button", "", lookRect{40, 30, 20, 20}, "B"),
			ef("Hyperlink", "", lookRect{200, 0, 100, 40}, "L").foundIn(lookRect{200, 0, 50, 40}),
			ef("Button", "", lookRect{200, 0, 100, 40}, "R").foundIn(lookRect{250, 0, 50, 40}),
		))
}

func elemManyRows(n int) *elemFake {
	var rows []*elemFake
	for i := 0; i < n; i++ {
		rows = append(rows, ef("ListItem", "", lookRect{0, 10 * i, 400, 10}, fmt.Sprintf("r%d", i)))
	}
	return ef("Window", "", lookRect{0, 0, 800, 1000}, "Many", ef("List", "", lookRect{0, 0, 800, 1000}, "", rows...))
}

// ---------------------------------------------------------------------------
// The tables
// ---------------------------------------------------------------------------

// What a tall line down the left of the toolbars holds: the two buttons, not
// the bars, the editor or the pane it only runs into.
var elemToolbarHeld = []lookThing{
	{Kind: "button", Role: "Button", Name: "Save", Rect: lookRect{10, 5, 60, 30}},
	{Kind: "button", Role: "Button", Name: "Bold", Rect: lookRect{10, 45, 60, 30}},
}

func elemRow(y int, file, date, size string) lookThing {
	return lookThing{Kind: "row", Role: "ListItem", Name: file, Parts: []string{file, date, size}, Rect: lookRect{0, y, 600, 22}}
}

func TestLookElemThingAtTable(t *testing.T) {
	type want struct {
		thing lookThing
		ok    bool
	}
	rows := []struct {
		name  string
		scene func() *elemFake
		at    lookPoint
		light bool
		// What Windows gives, and what the Mac gives where it is not the same.
		win want
		mac *want
		// Only Windows can say it: the Mac's own words are always lower case
		// (macRole), and its copy of today never tidies them.
		winOnly bool
	}{
		{
			name:  "a row whose own word for itself has capitals and spaces is the row",
			scene: elemRowish, at: lookPoint{20, 8}, light: true, winOnly: true,
			win: want{lookThing{Kind: "row", Role: "Custom", Name: "capital row", Rect: lookRect{0, 0, 600, 20}}, true},
		},
		{
			name:  "a pane that calls itself a row is gone into and is the row",
			scene: elemRowish, at: lookPoint{20, 48}, light: true,
			win: want{lookThing{Kind: "row", Role: "Pane", Name: "pane row", Rect: lookRect{0, 40, 600, 20}}, true},
		},
		{
			name:  "a wide data item is a row, over the button in it",
			scene: elemRowish, at: lookPoint{20, 88}, light: true,
			win: want{lookThing{Kind: "row", Role: "DataItem", Name: "wide", Rect: lookRect{0, 80, 800, 20}}, true},
		},
		{
			name:  "a heading is a thing by its own word, not by its kind",
			scene: elemRowish, at: lookPoint{20, 130}, light: true,
			win: want{lookThing{Kind: "heading", Role: "Custom", Name: "Title", Rect: lookRect{0, 120, 400, 30}}, true},
		},
		{
			name:  "a word in Explorer's row is the row, with its cells",
			scene: func() *elemFake { return elemExplorer(3) }, at: lookPoint{100, 70},
			win: want{elemRow(60, "report.pdf", "1/1/2026", "10 KB"), true},
		},
		{
			name:  "light: the row and its name, nothing inside",
			scene: func() *elemFake { return elemExplorer(3) }, at: lookPoint{300, 90}, light: true,
			win: want{lookThing{Kind: "row", Role: "ListItem", Name: "notes.txt", Rect: lookRect{0, 82, 600, 22}}, true},
		},
		{
			name:  "a word in a web row: the Mac reads a cell one step further in",
			scene: elemWebRow, at: lookPoint{20, 110},
			win: want{lookThing{Kind: "row", Role: "Custom", Parts: []string{"Lunch on Friday"}, Rect: lookRect{0, 100, 700, 30}}, true},
			mac: &want{lookThing{Kind: "row", Role: "Custom", Parts: []string{"Alice", "Lunch on Friday"}, Rect: lookRect{0, 100, 700, 30}}, true},
		},
		{
			name:  "words on a button are the button; the toolbar stops the climb",
			scene: elemToolbar, at: lookPoint{30, 15},
			win: want{lookThing{Kind: "button", Role: "Button", Name: "Save", Rect: lookRect{10, 5, 60, 30}}, true},
		},
		{
			name:  "a section that calls itself a list item is too tall to be the word's row",
			scene: elemTallItem, at: lookPoint{20, 15},
			win: want{lookThing{Kind: "item", Role: "ListItem", Name: "Section", Parts: []string{"word"}, Rect: lookRect{0, 0, 800, 500}}, true},
		},
		{
			name:  "past the climb's limit the word is what is meant",
			scene: elemDeepGroups, at: lookPoint{110, 105},
			win: want{lookThing{Kind: "text", Role: "Text", Name: "x", Rect: lookRect{100, 100, 30, 16}}, true},
		},
		{
			name:  "a password field is named, and what is in it is never read",
			scene: elemForm, at: lookPoint{150, 110},
			win: want{lookThing{Kind: "field", Role: "Edit", Name: "Password", Rect: lookRect{100, 100, 300, 30}}, true},
		},
		{
			name:  "a field named by its label: only the Mac's full read gives the name",
			scene: elemForm, at: lookPoint{150, 160},
			win: want{lookThing{Kind: "field", Role: "Edit", Value: "a@b.c", Rect: lookRect{100, 150, 300, 30}}, true},
			mac: &want{lookThing{Kind: "field", Role: "Edit", Name: "Email", Value: "a@b.c", Rect: lookRect{100, 150, 300, 30}}, true},
		},
		{
			name:  "a value that only says the name again is not a value",
			scene: elemForm, at: lookPoint{150, 210},
			win: want{lookThing{Kind: "field", Role: "Edit", Name: "Search", Rect: lookRect{100, 200, 300, 30}}, true},
		},
		{
			name:  "a full read with no name keeps the name read before",
			scene: elemForm, at: lookPoint{150, 260},
			win: want{lookThing{Kind: "field", Role: "Edit", Name: "Shown", Rect: lookRect{100, 250, 300, 30}}, true},
		},
		{
			name:  "a section too tall to be the row leaves the button inside it",
			scene: elemNested, at: lookPoint{25, 20},
			win: want{lookThing{Kind: "button", Role: "Button", Name: "Reply", Rect: lookRect{10, 10, 80, 30}}, true},
		},
		{
			name:  "the nearest thing that is one by itself, not the one round it",
			scene: elemNested, at: lookPoint{315, 15},
			win: want{lookThing{Kind: "link", Role: "Hyperlink", Name: "More", Rect: lookRect{310, 10, 60, 20}}, true},
		},
		{
			name:  "a list is where things are: the climb stops at it",
			scene: elemNested, at: lookPoint{515, 15},
			win: want{lookThing{Kind: "text", Role: "Text", Name: "word", Rect: lookRect{510, 10, 40, 16}}, true},
		},
		{
			name:  "a thing with no place is not a thing",
			scene: elemForm, at: lookPoint{510, 510},
			win: want{lookThing{Kind: "button", Role: "Button", Name: "Ghost"}, false},
		},
		{
			name:  "nothing at the place",
			scene: elemForm, at: lookPoint{900, 900},
			win: want{lookThing{}, false},
		},
		{
			name:  "a row whose only cell is its name has no parts",
			scene: elemOddRows, at: lookPoint{50, 105},
			win: want{lookThing{Kind: "row", Role: "ListItem", Name: "Only", Rect: lookRect{0, 100, 600, 20}}, true},
		},
		{
			name:  "secure cells are passed over, and the Mac does not look inside one; a part is cut short",
			scene: elemOddRows, at: lookPoint{50, 145},
			win: want{lookThing{Kind: "row", Role: "ListItem", Name: "Card", Parts: []string{"Visa", elemLong[:notchLookPartRunes]}, Rect: lookRect{0, 140, 600, 20}}, true},
			mac: &want{lookThing{Kind: "row", Role: "ListItem", Name: "Card", Parts: []string{"Visa", "first", elemLong[:notchLookPartRunes]}, Rect: lookRect{0, 140, 600, 20}}, true},
		},
		{
			name:  "at most twelve cells: on Windows a hole takes a place, on the Mac it does not",
			scene: elemOddRows, at: lookPoint{10, 205},
			win: want{lookThing{Kind: "row", Role: "ListItem", Name: "Wide",
				Parts: []string{"c0", "c1", "c3", "c4", "c6", "c7", "c8", "c9", "c10", "c11"}, Rect: lookRect{0, 200, 700, 20}}, true},
			mac: &want{lookThing{Kind: "row", Role: "ListItem", Name: "Wide",
				Parts: []string{"c0", "c1", "c3", "c4", "c6", "c7", "c8", "c9", "c10", "c11", "c12", "c13"}, Rect: lookRect{0, 200, 700, 20}}, true},
		},
	}
	for _, r := range elemReaders {
		for _, row := range rows {
			if r.mac && row.winOnly {
				continue
			}
			w := row.win
			if r.mac && row.mac != nil {
				w = *row.mac
			}
			d := &elemDesk{root: row.scene()}
			thing, ok := r.thingAt(d, row.at, row.light)
			if ok != w.ok || !reflect.DeepEqual(thing, w.thing) {
				t.Errorf("%s: %s:\n got %+v %v\nwant %+v %v", r.name, row.name, thing, ok, w.thing, w.ok)
			}
			d.settled(t, r.name+": "+row.name)
		}
	}
}

func TestLookElemThingsInTable(t *testing.T) {
	explorer3 := []lookThing{
		elemRow(60, "report.pdf", "1/1/2026", "10 KB"),
		elemRow(82, "notes.txt", "1/2/2026", "11 KB"),
		elemRow(104, "photo.jpg", "1/3/2026", "12 KB"),
	}
	files := []string{"report.pdf", "notes.txt", "photo.jpg", "plan 2027.xlsx", "song.mp3"}
	var explorer10 []lookThing
	for i := 0; i < 10; i++ {
		explorer10 = append(explorer10, elemRow(60+22*i, files[i%5], fmt.Sprintf("1/%d/2026", i+1), fmt.Sprintf("%d KB", 10+i)))
	}
	var many []lookThing
	for i := 0; i < notchLookMaxThings; i++ {
		many = append(many, lookThing{Kind: "row", Role: "ListItem", Name: fmt.Sprintf("r%d", i), Rect: lookRect{0, 10 * i, 400, 10}})
	}
	rows := []struct {
		name  string
		scene func() *elemFake
		line  []lookPoint
		light bool
		win   []lookThing
		mac   []lookThing
	}{
		{
			name:  "three rows of a list, through their container",
			scene: func() *elemFake { return elemExplorer(5) }, line: elemBox(20, 62, 240, 62),
			win: explorer3,
		},
		{
			name:  "light: the same rows, nothing inside",
			scene: func() *elemFake { return elemExplorer(5) }, line: elemBox(20, 62, 240, 62), light: true,
			win: []lookThing{
				{Kind: "row", Role: "ListItem", Name: "report.pdf", Rect: lookRect{0, 60, 600, 22}},
				{Kind: "row", Role: "ListItem", Name: "notes.txt", Rect: lookRect{0, 82, 600, 22}},
				{Kind: "row", Role: "ListItem", Name: "photo.jpg", Rect: lookRect{0, 104, 600, 22}},
			},
		},
		{
			name: "rows between those that were asked about are not left out",
			// Eight heights are asked about in ten rows: the third and the
			// eighth row are under no sample.
			scene: func() *elemFake { return elemExplorer(12) }, line: elemBox(20, 60, 240, 220),
			win: explorer10,
		},
		{
			name:  "buttons in two toolbars do not share a container; the bar a sample fell on is a thing too",
			scene: elemToolbar, line: elemBox(5, 3, 70, 74),
			win: []lookThing{
				{Kind: "button", Role: "Button", Name: "Save", Rect: lookRect{10, 5, 60, 30}},
				{Kind: "thing", Role: "ToolBar", Name: "Main", Rect: lookRect{0, 0, 800, 40}},
				{Kind: "button", Role: "Button", Name: "Bold", Rect: lookRect{10, 45, 60, 30}},
			},
		},
		{
			name:  "a line inside one large thing means that thing",
			scene: elemToolbar, line: elemBox(100, 100, 50, 50),
			win: []lookThing{{Kind: "field", Role: "Edit", Name: "Text editor", Value: "Dear Bob,", Rect: lookRect{10, 90, 700, 500}}},
		},
		{
			name:  "a thing with no place is not taken",
			scene: elemForm, line: elemBox(505, 505, 40, 10),
			win: []lookThing{},
		},
		{
			name:  "light: siblings are read light",
			scene: elemLabels, line: elemBox(10, 5, 100, 80), light: true,
			win: []lookThing{
				{Kind: "field", Role: "Edit", Rect: lookRect{0, 0, 300, 30}},
				{Kind: "field", Role: "Edit", Rect: lookRect{0, 30, 300, 30}},
				{Kind: "field", Role: "Edit", Rect: lookRect{0, 60, 300, 30}},
			},
		},
		{
			name:  "siblings read in full take the labels' names on the Mac",
			scene: elemLabels, line: elemBox(10, 5, 100, 80),
			win: []lookThing{
				{Kind: "field", Role: "Edit", Rect: lookRect{0, 0, 300, 30}},
				{Kind: "field", Role: "Edit", Rect: lookRect{0, 30, 300, 30}},
				{Kind: "field", Role: "Edit", Rect: lookRect{0, 60, 300, 30}},
			},
			mac: []lookThing{
				{Kind: "field", Role: "Edit", Name: "Email", Rect: lookRect{0, 0, 300, 30}},
				{Kind: "field", Role: "Edit", Name: "Phone", Rect: lookRect{0, 30, 300, 30}},
				{Kind: "field", Role: "Edit", Name: "Fax", Rect: lookRect{0, 60, 300, 30}},
			},
		},
		{
			name:  "one thing found is not gone round: a thing no place found is left out",
			scene: elemOverlap, line: elemBox(0, 0, 100, 80), light: true,
			win: []lookThing{{Kind: "button", Role: "Button", Name: "A", Rect: lookRect{0, 0, 100, 80}}},
		},
		{
			name:  "two things in one rectangle are two things",
			scene: elemOverlap, line: elemBox(205, 2, 90, 36), light: true,
			win: []lookThing{
				{Kind: "link", Role: "Hyperlink", Name: "L", Rect: lookRect{200, 0, 100, 40}},
				{Kind: "button", Role: "Button", Name: "R", Rect: lookRect{200, 0, 100, 40}},
			},
		},
		{
			name:  "what the line does not hold is left out when something is held",
			scene: elemToolbar, line: elemBox(5, 3, 70, 140), light: true,
			win: elemToolbarHeld,
		},
		{
			name: "a container whose children the line does not hold: what was found",
			// A stroke with no inside, down two rows.
			scene: func() *elemFake { return elemExplorer(5) }, line: []lookPoint{{30, 64}, {30, 120}, {31, 120}, {31, 64}}, light: true,
			win: []lookThing{
				{Kind: "row", Role: "ListItem", Name: "report.pdf", Rect: lookRect{0, 60, 600, 22}},
				{Kind: "row", Role: "ListItem", Name: "photo.jpg", Rect: lookRect{0, 104, 600, 22}},
			},
		},
		{
			name:  "nothing there is an empty list, not none",
			scene: elemToolbar, line: elemBox(900, 900, 50, 50),
			win: []lookThing{},
		},
		{
			name:  "at most sixty things",
			scene: func() *elemFake { return elemManyRows(80) }, line: elemBox(-5, -2, 300, 804), light: true,
			win: many,
		},
		{
			name:  "web rows: the Mac reads further into the cells",
			scene: elemWebRow, line: elemBox(5, 102, 100, 26),
			win: []lookThing{{Kind: "row", Role: "Custom", Parts: []string{"Lunch on Friday"}, Rect: lookRect{0, 100, 700, 30}}},
			mac: []lookThing{{Kind: "row", Role: "Custom", Parts: []string{"Alice", "Lunch on Friday"}, Rect: lookRect{0, 100, 700, 30}}},
		},
	}
	for _, r := range elemReaders {
		for _, row := range rows {
			w := row.win
			if r.mac && row.mac != nil {
				w = row.mac
			}
			d := &elemDesk{root: row.scene()}
			got := r.thingsIn(d, row.line, row.light)
			if got == nil || !reflect.DeepEqual(got, w) {
				t.Errorf("%s: %s:\n got %+v\nwant %+v", r.name, row.name, got, w)
			}
			d.settled(t, r.name+": "+row.name)
		}
	}
}

// The names round a place, as the look keeps them (lookAroundNames): Windows
// hands them over as written and the Mac tidied, which comes to the same once
// they are kept.
func TestLookElemAroundTable(t *testing.T) {
	deep := func() *elemFake {
		cur := ef("Text", "", lookRect{10, 10, 10, 10}, "n0")
		for i := 1; i < 20; i++ {
			cur = ef("Group", "", lookRect{0, 0, 800, 600}, fmt.Sprintf("n%d", i), cur)
		}
		return ef("Window", "", lookRect{0, 0, 800, 600}, "Top", cur)
	}
	rows := []struct {
		name  string
		scene func() *elemFake
		at    lookPoint
		// Every name read, tidied, in order; and as the look keeps them.
		all  []string
		kept []string
	}{
		{
			name:  "from the cell up to the window, the window's name too",
			scene: func() *elemFake { return elemExplorer(2) }, at: lookPoint{100, 70},
			all:  []string{"Name", "report.pdf", "Items View", "Shell Folder View", "Downloads - File Explorer"},
			kept: []string{"Name", "report.pdf", "Items View", "Shell Folder View", "Downloads - File Explorer"},
		},
		{
			name: "the window is as far as it goes, whatever stands above it",
			scene: func() *elemFake {
				return ef("Pane", "", lookRect{0, 0, 1000, 1000}, "Desktop",
					ef("Window", "", lookRect{0, 0, 800, 600}, "App",
						ef("Button", "", lookRect{10, 10, 50, 20}, "Go")))
			}, at: lookPoint{20, 15},
			all:  []string{"Go", "App"},
			kept: []string{"Go", "App"},
		},
		{
			name:  "a password field's name is not read; nameless steps say nothing",
			scene: elemForm, at: lookPoint{150, 110},
			all:  []string{"Account", "Sign in"},
			kept: []string{"Account", "Sign in"},
		},
		{
			name:  "at most fourteen steps up",
			scene: deep, at: lookPoint{12, 12},
			all:  []string{"n0", "n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8", "n9", "n10", "n11", "n12", "n13"},
			kept: []string{"n0", "n1", "n2", "n3", "n4"},
		},
		{
			name:  "nothing at the place",
			scene: elemForm, at: lookPoint{900, 900},
		},
	}
	for _, r := range elemReaders {
		for _, row := range rows {
			d := &elemDesk{root: row.scene()}
			names := r.around(d, row.at)
			var all []string
			for _, n := range names {
				if c := lookClean(n); c != "" {
					all = append(all, c)
				}
			}
			kept := lookAroundNames(names, "", "")
			if !reflect.DeepEqual(all, row.all) || !reflect.DeepEqual(kept, row.kept) {
				t.Errorf("%s: %s:\n got %q kept %q\nwant %q kept %q", r.name, row.name, all, kept, row.all, row.kept)
			}
			d.settled(t, r.name+": "+row.name)
		}
	}
}
