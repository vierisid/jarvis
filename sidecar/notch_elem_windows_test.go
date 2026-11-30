//go:build windows

package main

import (
	"fmt"
	"os"
	"reflect"
	"runtime"
	"strings"
	"syscall"
	"testing"
	"time"
	"unsafe"

	ole "github.com/go-ole/go-ole"
)

// The look's reading on a real Windows desktop, read twice at each place:
// once by the shared reading (notch_elem.go over lookUIA) and once by a copy
// of notch_look_windows.go as it was on notch/main (9e7baec27), below, under
// names ending in Then. Whatever the two read on a window this test owns (a
// list, buttons, a field, a password field and a list view with cells) must
// be the same; the rest of the screen only when asked (JARVIS_LOOK_SCREEN).
// Nothing is clicked, focused or typed into, and no failure prints what was
// read. The Windows element is also held to each field it reads, on the same
// window.

// lookThenFound is an element the reading settled on, with what was read of it.
type lookThenFound struct {
	elem  *ole.IDispatch
	role  string
	local string
	rect  lookRect
}

func lookThenRowLike(role, local string, r lookRect) bool {
	local = strings.ToLower(strings.TrimSpace(local))
	if local == "row" || role == "ListItem" || role == "TreeItem" {
		return true
	}
	return role == "DataItem" && lookKindOf(role, local, r) == "row"
}

// lookThenSettle goes from the element under a place up to the thing a person
// means there: the row a word is in; failing that the nearest thing that is
// one by itself (a button, a link, a field); failing that the element as it
// is. It takes over elem, and what it returns is the caller's to release.
func lookThenSettle(walker *ole.IDispatch, elem *ole.IDispatch) lookThenFound {
	read := func(e *ole.IDispatch) lookThenFound {
		return lookThenFound{
			elem:  e,
			role:  controlTypeName(uiaElementGetPropertyInt(e, UIA_ControlTypePropertyId)),
			local: uiaElementGetPropertyStr(e, uiaLocalizedTypeID),
			rect:  lookRectOf(e),
		}
	}
	leaf := read(elem)
	var item *lookThenFound
	chain := []*ole.IDispatch{elem}
	keep := func(found lookThenFound) lookThenFound {
		for _, e := range chain {
			if e != found.elem {
				e.Release()
			}
		}
		return found
	}
	cur := leaf
	for climb := 0; ; climb++ {
		if lookThenRowLike(cur.role, cur.local, cur.rect) && (climb == 0 || lookRowOf(cur.rect, leaf.rect)) {
			return keep(cur)
		}
		if item == nil && (lookItemRoles[cur.role] || lookKindOf(cur.role, cur.local, cur.rect) != "thing") && cur.role != "Text" {
			found := cur
			item = &found
		}
		if climb >= notchLookClimb {
			break
		}
		parent, err := uiaWalkerGetParent(walker, cur.elem)
		if err != nil || parent == nil {
			break
		}
		chain = append(chain, parent)
		next := read(parent)
		// The place the things are in is not a thing; it is only gone into
		// when it calls itself a row.
		if lookEdgeRoles[next.role] && !lookThenRowLike(next.role, next.local, next.rect) {
			break
		}
		cur = next
	}
	if item != nil {
		return keep(*item)
	}
	return keep(leaf)
}

// lookThenDescribe reads a settled element into a thing. light: only what the tag
// needs.
func lookThenDescribe(state *uiaState, found lookThenFound, light bool) lookThing {
	thing := lookThing{
		Kind: lookKindOf(found.role, found.local, found.rect),
		Role: found.role,
		Name: lookClean(uiaElementGetPropertyStr(found.elem, UIA_NamePropertyId)),
		Rect: found.rect,
	}
	// What is typed into a password field is never read, here or anywhere.
	secret := uiaElementGetPropertyBool(found.elem, UIA_IsPasswordPropertyId)
	if light || secret {
		return thing
	}
	if value := lookClean(uiaElementGetPropertyStr(found.elem, uiaValueValueID)); value != thing.Name {
		thing.Value = value
	}
	if thing.Kind != "row" && thing.Kind != "item" {
		return thing
	}
	// The cells of a row: what each one says. Explorer keeps the cell's words
	// in its value and the column's name in its name; a web page keeps the
	// words in the name.
	trueCond, err := uiaCreateTrueCondition(state.automation)
	if err != nil {
		return thing
	}
	defer trueCond.Release()
	children, err := uiaElementFindAll(found.elem, TreeScope_Children, trueCond)
	if err != nil || children == nil {
		return thing
	}
	defer children.Release()
	count := min(uiaArrayLength(children), notchLookMaxParts)
	for i := 0; i < count; i++ {
		child := uiaArrayGetElement(children, i)
		if child == nil {
			continue
		}
		if !uiaElementGetPropertyBool(child, UIA_IsPasswordPropertyId) {
			text := lookClean(uiaElementGetPropertyStr(child, uiaValueValueID))
			if text == "" {
				text = lookClean(uiaElementGetPropertyStr(child, UIA_NamePropertyId))
			}
			if text != "" {
				thing.Parts = append(thing.Parts, truncateRunes(text, notchLookPartRunes))
			}
		}
		child.Release()
	}
	// A row whose only cell says what the row is called says nothing new.
	if len(thing.Parts) == 1 && thing.Parts[0] == thing.Name {
		thing.Parts = nil
	}
	return thing
}

func lookThenThingAt(at lookPoint, light bool) (lookThing, bool) {
	result, err := comThread.call(func(state *uiaState) (any, error) {
		walker, err := uiaRawViewWalker(state.automation)
		if err != nil {
			return nil, err
		}
		defer walker.Release()
		elem, err := uiaElementFromPoint(state.automation, at.X, at.Y)
		if err != nil || elem == nil {
			return nil, fmt.Errorf("nothing at the place")
		}
		found := lookThenSettle(walker, elem)
		defer found.elem.Release()
		return lookThenDescribe(state, found, light), nil
	})
	if err != nil {
		return lookThing{}, false
	}
	thing, ok := result.(lookThing)
	return thing, ok && !thing.Rect.empty()
}

func lookThenThingsIn(line []lookPoint, light bool) []lookThing {
	result, err := comThread.call(func(state *uiaState) (any, error) {
		walker, err := uiaRawViewWalker(state.automation)
		if err != nil {
			return nil, err
		}
		defer walker.Release()
		// What is at a few places inside the line.
		var found []lookThenFound
		defer func() {
			for _, f := range found {
				f.elem.Release()
			}
		}()
		seen := map[string]bool{}
		for _, p := range lookSamplePoints(line, notchLookSamples) {
			elem, err := uiaElementFromPoint(state.automation, p.X, p.Y)
			if err != nil || elem == nil {
				continue
			}
			f := lookThenSettle(walker, elem)
			key := fmt.Sprintf("%s|%d|%d|%d|%d", f.role, f.rect.X, f.rect.Y, f.rect.W, f.rect.H)
			if seen[key] || f.rect.empty() {
				f.elem.Release()
				continue
			}
			seen[key] = true
			found = append(found, f)
		}
		if len(found) == 0 {
			return []lookThing{}, nil
		}
		// Things that stand side by side in one container: the container is
		// gone through, so that a row between two places that were asked
		// about is not left out.
		if len(found) >= 2 {
			if things, ok := lookThenSiblings(state, walker, found, line, light); ok {
				return things, nil
			}
		}
		things := make([]lookThing, 0, len(found))
		for _, f := range found {
			if lookCovers(line, f.rect) {
				things = append(things, lookThenDescribe(state, f, light))
			}
		}
		if len(things) == 0 {
			// A line with no inside, or one that holds only part of one large
			// thing: what it runs over is what is meant.
			for _, f := range found {
				things = append(things, lookThenDescribe(state, f, light))
			}
		}
		return things, nil
	})
	if err != nil {
		return nil
	}
	things, _ := result.([]lookThing)
	return things
}

// lookThenSiblings reads the children of the one container every found thing
// stands in, and keeps those the line holds. ok is false when they do not
// share a container.
func lookThenSiblings(state *uiaState, walker *ole.IDispatch, found []lookThenFound, line []lookPoint, light bool) ([]lookThing, bool) {
	parent, err := uiaWalkerGetParent(walker, found[0].elem)
	if err != nil || parent == nil {
		return nil, false
	}
	defer parent.Release()
	for _, f := range found[1:] {
		other, err := uiaWalkerGetParent(walker, f.elem)
		if err != nil || other == nil {
			return nil, false
		}
		same := uiaCompareElements(state.automation, parent, other)
		other.Release()
		if !same {
			return nil, false
		}
	}
	trueCond, err := uiaCreateTrueCondition(state.automation)
	if err != nil {
		return nil, false
	}
	defer trueCond.Release()
	children, err := uiaElementFindAll(parent, TreeScope_Children, trueCond)
	if err != nil || children == nil {
		return nil, false
	}
	defer children.Release()
	var things []lookThing
	count := min(uiaArrayLength(children), notchLookMaxSiblings)
	for i := 0; i < count && len(things) < notchLookMaxThings; i++ {
		child := uiaArrayGetElement(children, i)
		if child == nil {
			continue
		}
		rect := lookRectOf(child)
		if lookCovers(line, rect) {
			things = append(things, lookThenDescribe(state, lookThenFound{
				elem:  child,
				role:  controlTypeName(uiaElementGetPropertyInt(child, UIA_ControlTypePropertyId)),
				local: uiaElementGetPropertyStr(child, uiaLocalizedTypeID),
				rect:  rect,
			}, light))
		}
		child.Release()
	}
	return things, len(things) > 0
}

// Around reads the names of what stands round a place: from the element
// there up through what holds it, as far as the window.
func lookThenAround(at lookPoint) []string {
	result, err := comThread.call(func(state *uiaState) (any, error) {
		walker, err := uiaRawViewWalker(state.automation)
		if err != nil {
			return nil, err
		}
		defer walker.Release()
		elem, err := uiaElementFromPoint(state.automation, at.X, at.Y)
		if err != nil || elem == nil {
			return []string{}, nil
		}
		var names []string
		cur := elem
		for climb := 0; climb < 14 && cur != nil; climb++ {
			role := controlTypeName(uiaElementGetPropertyInt(cur, UIA_ControlTypePropertyId))
			// What is typed into a password field is never read; nor is its name needed.
			if !uiaElementGetPropertyBool(cur, UIA_IsPasswordPropertyId) {
				if name := uiaElementGetPropertyStr(cur, UIA_NamePropertyId); name != "" {
					names = append(names, name)
				}
			}
			parent, perr := uiaWalkerGetParent(walker, cur)
			cur.Release()
			cur = nil
			if perr != nil || parent == nil || role == "Window" {
				if parent != nil {
					parent.Release()
				}
				break
			}
			cur = parent
		}
		if cur != nil {
			cur.Release()
		}
		return names, nil
	})
	if err != nil {
		return nil
	}
	names, _ := result.([]string)
	return names
}

// ---------------------------------------------------------------------------
// The test window, and the two readings side by side
// ---------------------------------------------------------------------------

var (
	tProcSendMessageElem    = testUser32.NewProc("SendMessageW")
	tProcClientToScreenElem = testUser32.NewProc("ClientToScreen")
	tProcInitCommonControls = syscall.NewLazyDLL("comctl32.dll").NewProc("InitCommonControlsEx")
)

// The list view's column and item, as comctl32 reads them (LVCOLUMNW,
// LVITEMW); Go lays these out as C does.
type elemLvColumn struct {
	mask      uint32
	fmt       int32
	cx        int32
	text      *uint16
	textMax   int32
	subItem   int32
	image     int32
	order     int32
	cxMin     int32
	cxDefault int32
	cxIdeal   int32
}

type elemLvItem struct {
	mask      uint32
	item      int32
	subItem   int32
	state     uint32
	stateMask uint32
	text      *uint16
	textMax   int32
	image     int32
	lParam    uintptr
	indent    int32
	groupID   int32
	columns   uint32
	puColumns uintptr
	colFmt    uintptr
	group     int32
}

// elemTestWin is the window the test opens: its place on the screen and its
// controls by name.
type elemTestWin struct {
	rect lookRect
	hwnd map[string]uintptr
}

// The rows of the list view: name, size, kind.
var elemLvRows = [][3]string{
	{"alpha.txt", "12 KB", "Text"},
	{"beta.png", "40 KB", "Picture"},
	{"gamma.pdf", "7 KB", "Document"},
}

// openElemTestWindow opens a window that is not activated and stays on top:
// a list of six, two buttons, a field, a password field and a list view in
// report view whose rows have cells.
func openElemTestWindow(t *testing.T) elemTestWin {
	t.Helper()
	done := make(chan struct{})
	ready := make(chan error, 1)
	var top, tid uintptr
	hwnd := map[string]uintptr{}
	go func() {
		runtime.LockOSThread()
		defer close(done)
		tid, _, _ = procGetCurrentThread.Call()
		icc := [2]uint32{8, 0x1 /* ICC_LISTVIEW_CLASSES */}
		tProcInitCommonControls.Call(uintptr(unsafe.Pointer(&icc)))
		inst, cls := registerTestWindowClass()
		title, _ := syscall.UTF16PtrFromString("Jarvis look reading test")
		const wsOverlapped, wsVisible, wsChild, wsBorder, wsVScroll = 0x00CF0000, 0x10000000, 0x40000000, 0x00800000, 0x00200000
		const exToolWindow, exNoActivate, exTopmost = 0x00000080, 0x08000000, 0x00000008
		top, _, _ = tProcCreateWindowExW.Call(exToolWindow|exNoActivate|exTopmost, uintptr(unsafe.Pointer(cls)), uintptr(unsafe.Pointer(title)),
			wsOverlapped|wsVisible, 60, 60, 470, 340, 0, 0, inst, 0)
		if top == 0 {
			ready <- fmt.Errorf("CreateWindowExW failed for the test window")
			return
		}
		hwnd["top"] = top
		mk := func(name, class, text string, style, x, y, w, h, id uintptr) uintptr {
			c, _ := syscall.UTF16PtrFromString(class)
			s, _ := syscall.UTF16PtrFromString(text)
			h2, _, _ := tProcCreateWindowExW.Call(0, uintptr(unsafe.Pointer(c)), uintptr(unsafe.Pointer(s)),
				wsChild|wsVisible|wsBorder|style, x, y, w, h, top, id, inst, 0)
			hwnd[name] = h2
			return h2
		}
		list := mk("list", "LISTBOX", "", wsVScroll, 10, 10, 180, 150, 201)
		for _, item := range []string{"one", "two", "three", "four", "five", "six"} {
			s, _ := syscall.UTF16PtrFromString(item)
			tProcSendMessageElem.Call(list, 0x0180 /* LB_ADDSTRING */, 0, uintptr(unsafe.Pointer(s)))
		}
		mk("send", "BUTTON", "Send", 0, 200, 10, 120, 30, 202)
		mk("cancel", "BUTTON", "Cancel", 0, 200, 50, 120, 30, 203)
		mk("field", "EDIT", "hello", 0, 200, 90, 180, 26, 204)
		mk("password", "EDIT", "secret", 0x20 /* ES_PASSWORD */, 200, 130, 180, 26, 205)
		lv := mk("rows", "SysListView32", "", 0x1 /* LVS_REPORT */, 10, 170, 430, 120, 206)
		if lv == 0 {
			ready <- fmt.Errorf("no list view")
			return
		}
		for i, col := range []string{"Name", "Size", "Kind"} {
			s, _ := syscall.UTF16PtrFromString(col)
			c := elemLvColumn{mask: 0x2 | 0x4 | 0x8 /* WIDTH TEXT SUBITEM */, cx: 140, text: s, subItem: int32(i)}
			tProcSendMessageElem.Call(lv, 0x1061 /* LVM_INSERTCOLUMNW */, uintptr(i), uintptr(unsafe.Pointer(&c)))
		}
		for i, row := range elemLvRows {
			s, _ := syscall.UTF16PtrFromString(row[0])
			it := elemLvItem{mask: 0x1 /* LVIF_TEXT */, item: int32(i), text: s}
			tProcSendMessageElem.Call(lv, 0x104D /* LVM_INSERTITEMW */, 0, uintptr(unsafe.Pointer(&it)))
			for j := 1; j < 3; j++ {
				s, _ := syscall.UTF16PtrFromString(row[j])
				sub := elemLvItem{subItem: int32(j), text: s}
				tProcSendMessageElem.Call(lv, 0x1074 /* LVM_SETITEMTEXTW */, uintptr(i), uintptr(unsafe.Pointer(&sub)))
			}
		}
		ready <- nil
		// Waits in GetMessage, so that UI Automation's questions to the
		// window are answered at once.
		var m testMsg
		for {
			r, _, _ := procGetMessageW.Call(uintptr(unsafe.Pointer(&m)), 0, 0, 0)
			if int32(r) <= 0 {
				break
			}
			tProcTranslateMessage.Call(uintptr(unsafe.Pointer(&m)))
			tProcDispatchMessageW.Call(uintptr(unsafe.Pointer(&m)))
		}
		tProcDestroyWindow.Call(top)
	}()
	if err := <-ready; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		procPostThreadMsg.Call(tid, 0x0012 /* WM_QUIT */, 0, 0)
		<-done
	})
	time.Sleep(400 * time.Millisecond)
	return elemTestWin{rect: elemWindowRect(top), hwnd: hwnd}
}

func elemWindowRect(hwnd uintptr) lookRect {
	var rc w32Rect
	tProcGetWindowRect.Call(hwnd, uintptr(unsafe.Pointer(&rc)))
	return lookRect{int(rc.Left), int(rc.Top), int(rc.Right - rc.Left), int(rc.Bottom - rc.Top)}
}

func elemMiddle(r lookRect) lookPoint { return lookPoint{r.X + r.W/2, r.Y + r.H/2} }

// elemRowRect is a list view row's place on the screen.
func elemRowRect(lv uintptr, row int) lookRect {
	var rc w32Rect // LVIR_BOUNDS is 0, the rect's left on the way in
	tProcSendMessageElem.Call(lv, 0x100E /* LVM_GETITEMRECT */, uintptr(row), uintptr(unsafe.Pointer(&rc)))
	pt := [2]int32{rc.Left, rc.Top}
	tProcClientToScreenElem.Call(lv, uintptr(unsafe.Pointer(&pt)))
	return lookRect{int(pt[0]), int(pt[1]), int(rc.Right - rc.Left), int(rc.Bottom - rc.Top)}
}

// elemShow says what was read without a word of it: kinds, roles, places and
// lengths. A failure may come from whatever is on the person's screen.
func elemShow(v any) string {
	thing := func(t lookThing) string {
		return fmt.Sprintf("%s/%s at %v name %d value %d parts %d", t.Kind, t.Role, t.Rect,
			len([]rune(t.Name)), len([]rune(t.Value)), len(t.Parts))
	}
	switch v := v.(type) {
	case elemAt:
		return fmt.Sprintf("ok %v: %s", v.Ok, thing(v.Thing))
	case []lookThing:
		if v == nil {
			return "none"
		}
		out := make([]string, 0, len(v))
		for _, t := range v {
			out = append(out, thing(t))
		}
		return fmt.Sprintf("%d: [%s]", len(v), strings.Join(out, "; "))
	case []string:
		lens := make([]int, 0, len(v))
		for _, s := range v {
			lens = append(lens, len([]rune(s)))
		}
		return fmt.Sprintf("%d names of %v runes", len(v), lens)
	}
	return fmt.Sprintf("%T", v)
}

// elemTwice reads with the copy of today and with the shared reading. When
// they differ, both read again once: something on the screen may have
// changed between the two (a clock). Only a difference that stays fails.
func elemTwice[T any](t *testing.T, what string, read func() (then, now T)) T {
	t.Helper()
	then, now := read()
	if reflect.DeepEqual(then, now) {
		return now
	}
	then, now = read()
	if !reflect.DeepEqual(then, now) {
		t.Errorf("%s:\nthen %s\n now %s", what, elemShow(then), elemShow(now))
	}
	return now
}

type elemAt struct {
	Thing lookThing
	Ok    bool
}

func elemCompareAt(t *testing.T, p lookPoint, seen func(lookThing)) {
	t.Helper()
	w := &lookWindows{}
	for _, light := range []bool{true, false} {
		got := elemTwice(t, fmt.Sprintf("thing at %v light %v", p, light), func() (elemAt, elemAt) {
			a, aok := lookThenThingAt(p, light)
			b, bok := w.ThingAt(p, light)
			return elemAt{a, aok}, elemAt{b, bok}
		})
		if got.Ok {
			seen(got.Thing)
		}
	}
	elemTwice(t, fmt.Sprintf("around %v", p), func() ([]string, []string) {
		return lookAroundNames(lookThenAround(p), "", ""), lookAroundNames(w.Around(p), "", "")
	})
}

func elemCompareIn(t *testing.T, line []lookPoint, seen func(lookThing)) []lookThing {
	t.Helper()
	w := &lookWindows{}
	var last []lookThing
	for _, light := range []bool{true, false} {
		last = elemTwice(t, fmt.Sprintf("things in %v light %v", lookBounds(line), light), func() ([]lookThing, []lookThing) {
			return lookThenThingsIn(line, light), w.ThingsIn(line, light)
		})
		for _, thing := range last {
			seen(thing)
		}
	}
	return last
}

// The test window, read by both: points on a grid, lines of two sizes, and
// the middle of each control and of each list view cell. Set
// JARVIS_LOOK_SCREEN=1 to read the rest of the screen as well (it is never
// read otherwise, and what it says is never printed).
func TestLookElemWindowsSharedReadsAsBefore(t *testing.T) {
	tw := openElemTestWindow(t)
	win := tw.rect
	var listItems, buttons, fields, rows int
	noSecret := func(thing lookThing) {
		if strings.Contains(thing.Value, "secret") || strings.Contains(strings.Join(thing.Parts, " "), "secret") {
			t.Errorf("the password field was read: %s", elemShow([]lookThing{thing}))
		}
		switch {
		case thing.Kind == "row" && len(thing.Parts) >= 2:
			rows++
		case thing.Role == "ListItem":
			listItems++
		case thing.Role == "Button":
			buttons++
		case thing.Role == "Edit":
			fields++
		}
	}
	var points []lookPoint
	for y := win.Y + 4; y < win.Y+win.H; y += 28 {
		for x := win.X + 4; x < win.X+win.W; x += 28 {
			points = append(points, lookPoint{x, y})
		}
	}
	for _, name := range []string{"send", "cancel", "field", "password"} {
		points = append(points, elemMiddle(elemWindowRect(tw.hwnd[name])))
	}
	for i := range elemLvRows {
		r := elemRowRect(tw.hwnd["rows"], i)
		for _, x := range []int{70, 210, 350} {
			points = append(points, lookPoint{r.X + x, r.Y + r.H/2})
		}
	}
	for _, p := range points {
		elemCompareAt(t, p, noSecret)
	}
	most := 0
	for _, size := range []int{40, 140} {
		for y := win.Y; y+size <= win.Y+win.H; y += 70 {
			for x := win.X; x+size <= win.X+win.W; x += 70 {
				n := 0
				for _, thing := range elemCompareIn(t, elemBox(x, y, size, size), noSecret) {
					if thing.Role == "ListItem" {
						n++
					}
				}
				most = max(most, n)
			}
		}
	}
	if listItems == 0 || buttons == 0 || fields == 0 || rows == 0 {
		t.Fatalf("the test window was not read: %d list items, %d buttons, %d fields, %d rows with cells", listItems, buttons, fields, rows)
	}
	if most < 2 {
		t.Fatalf("no line held two of a list's items (%d)", most)
	}
	t.Logf("window: %d list items, %d buttons, %d fields, %d rows with cells; up to %d items in one line", listItems, buttons, fields, rows, most)
	if os.Getenv("JARVIS_LOOK_SCREEN") != "1" {
		return
	}
	cx, _, _ := procGetSystemMetrics.Call(0)
	cy, _, _ := procGetSystemMetrics.Call(1)
	read := 0
	count := func(lookThing) { read++ }
	for y := 20; y < int(cy); y += 90 {
		for x := 20; x < int(cx); x += 90 {
			elemCompareAt(t, lookPoint{x, y}, count)
		}
	}
	for y := 0; y+160 <= int(cy); y += 220 {
		for x := 0; x+240 <= int(cx); x += 260 {
			elemCompareIn(t, elemBox(x, y, 240, 160), count)
		}
	}
	t.Logf("screen: %d things read", read)
}

// The Windows element itself (lookUIAElem), field by field, against controls
// whose answers are known: what the comparison above cannot tell, because
// the copy of today reads the same properties the same way.
func TestLookElemWindowsElementReadsEachField(t *testing.T) {
	tw := openElemTestWindow(t)
	// Inside Read the test runs on the COM thread: a failure there is told
	// and the reading ends, never t.Fatal (it would end that thread).
	at := func(elemAt lookElemAt, name string) *lookUIAElem {
		t.Helper()
		e, ok := elemAt(elemMiddle(elemWindowRect(tw.hwnd[name])))
		if !ok {
			t.Errorf("nothing read at the %s", name)
			return nil
		}
		return e.(*lookUIAElem)
	}
	ok := lookUIA{}.Read(func(elemAt lookElemAt) {
		for _, name := range []string{"send", "field", "password", "cancel"} {
			e := at(elemAt, name)
			if e == nil {
				return
			}
			e.Release()
		}
		send := at(elemAt, "send")
		defer send.Release()
		if send.Role() != "Button" || send.Name() != "Send" || send.Secure() {
			t.Errorf("the button: role %q name %q secure %v", send.Role(), send.Name(), send.Secure())
		}
		// In the system's language ("button", "Pulsante").
		if local := send.Local(); local == "" {
			t.Errorf("the button's own word for itself: %q", local)
		}
		want := elemWindowRect(tw.hwnd["send"])
		if got := send.Rect(); got != want {
			t.Errorf("the button is at %v, its window at %v", got, want)
		}

		field := at(elemAt, "field")
		defer field.Release()
		if field.Role() != "Edit" || field.Secure() || field.Value() != "hello" {
			t.Errorf("the field: role %q secure %v value %q", field.Role(), field.Secure(), field.Value())
		}
		password := at(elemAt, "password")
		defer password.Release()
		if password.Role() != "Edit" || !password.Secure() {
			t.Errorf("the password field: role %q secure %v", password.Role(), password.Secure())
		}

		// A list view row: found from its first cell, read cell by cell.
		r := elemRowRect(tw.hwnd["rows"], 0)
		leaf, found := elemAt(lookPoint{r.X + 70, r.Y + r.H/2})
		if !found {
			t.Errorf("nothing read in the list view at %v", r)
			return
		}
		row := leaf
		if row.Role() == "List" {
			// This list view answers a place with itself: its first row is
			// its first child that is a row (the header comes before).
			kids := row.Children(notchLookMaxParts, false)
			row.Release()
			row = nil
			for _, k := range kids {
				if row == nil && k.Role() == "ListItem" {
					row = k
					continue
				}
				k.Release()
			}
			if row == nil {
				t.Errorf("the list view has no rows among %d children", len(kids))
				return
			}
		}
		var climbed []string
		for i := 0; i < 3 && row.Role() != "ListItem"; i++ {
			climbed = append(climbed, row.Role())
			up, ok := row.Parent()
			row.Release()
			if !ok {
				t.Errorf("no row above the cell at %v: %v", r, climbed)
				return
			}
			row = up
		}
		defer row.Release()
		if row.Role() != "ListItem" {
			t.Errorf("the list view row at %v reads as %q, under %v", r, row.Role(), climbed)
			return
		}
		one := row.Children(1, false)
		all := row.Children(notchLookMaxParts, false)
		var said []string
		for _, c := range all {
			said = append(said, lookSays(c))
			c.Release()
		}
		for _, c := range one {
			c.Release()
		}
		if len(one) != 1 || len(all) < 3 {
			t.Errorf("a row's cells: %d when one is asked for, %d of up to twelve", len(one), len(all))
		}
		if joined := strings.Join(said, "|"); !strings.Contains(joined, "12 KB") || !strings.Contains(joined, "Text") {
			t.Errorf("a row's cells say %q", said)
		}
		thing := lookDescribe(row, false, lookUIAInner)
		if thing.Kind != "row" || len(thing.Parts) < 3 {
			t.Errorf("the row is read as %+v", thing)
		}

		// Release gives the element back once, and only once.
		cancel := at(elemAt, "cancel")
		raw := cancel.elem
		before := raw.AddRef()
		cancel.Release()
		if cancel.elem != nil {
			t.Error("a released element still holds its object")
		}
		cancel.Release()
		after := raw.AddRef()
		raw.Release()
		raw.Release()
		if after != before {
			t.Errorf("Release gave back %d holds, not one", int(before)-int(after)+1)
		}
	})
	if !ok {
		t.Fatal("the reading could not begin")
	}
}
