//go:build windows

package main

import (
	"fmt"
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
// names ending in Then. Whatever the two read must be the same: a window this
// test owns (a list, buttons, a field and a password field), and whatever
// else is on the screen. Nothing is clicked, focused or typed into.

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

var tProcSendMessageElem = testUser32.NewProc("SendMessageW")

// openElemTestWindow opens a window that is not activated and stays on top:
// a list of six, two buttons, a field and a password field. Its rectangle
// on the screen comes back.
func openElemTestWindow(t *testing.T) lookRect {
	t.Helper()
	done := make(chan struct{})
	ready := make(chan error, 1)
	var top, tid uintptr
	go func() {
		runtime.LockOSThread()
		defer close(done)
		tid, _, _ = procGetCurrentThread.Call()
		inst, cls := registerTestWindowClass()
		title, _ := syscall.UTF16PtrFromString("Jarvis look reading test")
		const wsOverlapped, wsVisible, wsChild, wsBorder, wsVScroll = 0x00CF0000, 0x10000000, 0x40000000, 0x00800000, 0x00200000
		const exToolWindow, exNoActivate, exTopmost = 0x00000080, 0x08000000, 0x00000008
		top, _, _ = tProcCreateWindowExW.Call(exToolWindow|exNoActivate|exTopmost, uintptr(unsafe.Pointer(cls)), uintptr(unsafe.Pointer(title)),
			wsOverlapped|wsVisible, 60, 60, 420, 300, 0, 0, inst, 0)
		if top == 0 {
			ready <- fmt.Errorf("CreateWindowExW failed for the test window")
			return
		}
		mk := func(class, text string, style, x, y, w, h, id uintptr) uintptr {
			c, _ := syscall.UTF16PtrFromString(class)
			s, _ := syscall.UTF16PtrFromString(text)
			hwnd, _, _ := tProcCreateWindowExW.Call(0, uintptr(unsafe.Pointer(c)), uintptr(unsafe.Pointer(s)),
				wsChild|wsVisible|wsBorder|style, x, y, w, h, top, id, inst, 0)
			return hwnd
		}
		list := mk("LISTBOX", "", wsVScroll, 10, 10, 180, 200, 201)
		for _, item := range []string{"one", "two", "three", "four", "five", "six"} {
			s, _ := syscall.UTF16PtrFromString(item)
			tProcSendMessageElem.Call(list, 0x0180 /* LB_ADDSTRING */, 0, uintptr(unsafe.Pointer(s)))
		}
		mk("BUTTON", "Send", 0, 200, 10, 120, 30, 202)
		mk("BUTTON", "Cancel", 0, 200, 50, 120, 30, 203)
		mk("EDIT", "hello", 0, 200, 90, 180, 26, 204)
		mk("EDIT", "secret", 0x20 /* ES_PASSWORD */, 200, 130, 180, 26, 205)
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
	var rc w32Rect
	tProcGetWindowRect.Call(top, uintptr(unsafe.Pointer(&rc)))
	return lookRect{int(rc.Left), int(rc.Top), int(rc.Right - rc.Left), int(rc.Bottom - rc.Top)}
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
		t.Errorf("%s:\nthen %+v\n now %+v", what, then, now)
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
		last = elemTwice(t, fmt.Sprintf("things in %v light %v", line, light), func() ([]lookThing, []lookThing) {
			return lookThenThingsIn(line, light), w.ThingsIn(line, light)
		})
		for _, thing := range last {
			seen(thing)
		}
	}
	return last
}

func TestLookElemWindowsSharedReadsAsBefore(t *testing.T) {
	win := openElemTestWindow(t)
	var listItems, buttons, fields int
	noSecret := func(thing lookThing) {
		if strings.Contains(thing.Value, "secret") || strings.Contains(strings.Join(thing.Parts, " "), "secret") {
			t.Errorf("the password field was read: %+v", thing)
		}
		switch thing.Role {
		case "ListItem":
			listItems++
		case "Button":
			buttons++
		case "Edit":
			fields++
		}
	}
	for y := win.Y; y < win.Y+win.H; y += 14 {
		for x := win.X; x < win.X+win.W; x += 14 {
			elemCompareAt(t, lookPoint{x, y}, noSecret)
		}
	}
	most := 0
	for _, size := range []int{30, 70, 140} {
		for y := win.Y; y+size <= win.Y+win.H; y += 35 {
			for x := win.X; x+size <= win.X+win.W; x += 35 {
				things := elemCompareIn(t, elemBox(x, y, size, size), noSecret)
				n := 0
				for _, thing := range things {
					if thing.Role == "ListItem" {
						n++
					}
				}
				most = max(most, n)
			}
		}
	}
	if listItems == 0 || buttons == 0 || fields == 0 {
		t.Fatalf("the test window was not read: %d list items, %d buttons, %d fields", listItems, buttons, fields)
	}
	if most < 2 {
		t.Fatalf("no line held two of the list's items (%d)", most)
	}
	t.Logf("window: %d list items, %d buttons, %d fields read; up to %d items in one line", listItems, buttons, fields, most)
	if testing.Short() {
		return
	}
	// Whatever else is on the screen, more coarsely.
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
