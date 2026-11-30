package main

import (
	"fmt"
	"strings"
)

// The look's reading of what a program says about itself, once for every
// platform: which thing a place means (lookSettle), what is read of it
// (lookDescribe), what a line holds (lookThingsIn, lookSiblings) and the
// names round a place (lookAroundOf).
//
// A platform only fetches: it hands over the element at a place, and an
// element's kind, place, name and value, what it stands in and what is in it.
// What stays its own:
//   - Windows reads each property when it is asked, on the thread that owns
//     UI Automation, so the whole of a reading runs on that thread (Read).
//   - The Mac reads a thing whole when it fetches it; a light read leaves out
//     what only a full one needs (Full reads it again in full).
//   - The kinds are the Windows side's words; the Mac maps its own to them.
//   - How far into a cell the words are looked for (inner): 0 on Windows,
//     where a row's cells hold their own words, 3 on the Mac, where a cell is
//     often a box round a line of words.

// lookElem is one thing a program told of. It is held until Release.
type lookElem interface {
	// The kind in the look's words ("ListItem"), the system's own word for
	// it ("row", "cell"), and where it is.
	Role() string
	Local() string
	Rect() lookRect
	// What it is called and what is in it, tidied (lookClean). Neither is
	// ever asked of a secure field by the look, and a platform gives no
	// value for one.
	Name() string
	Value() string
	Secure() bool
	// Full is its name and value read in full. ok false: nothing more can
	// be read of it.
	Full() (name, value string, ok bool)
	// Parent is what it stands in; the caller releases it.
	Parent() (lookElem, bool)
	// Children are at most `most` of the things in it; the caller releases
	// each. light: only what a tag needs.
	Children(most int, light bool) []lookElem
	Same(other lookElem) bool
	Release()
}

// lookElemAt is the thing a program has at a place; the caller releases it.
type lookElemAt func(p lookPoint) (lookElem, bool)

// lookElems is a platform's way into the programs' descriptions.
type lookElems interface {
	// Read runs read where elements may be read, and waits for it. false:
	// no reading could be begun, and read did not run to its end.
	Read(read func(at lookElemAt)) bool
}

func lookRowLike(role, local string, r lookRect) bool {
	local = strings.ToLower(strings.TrimSpace(local))
	if local == "row" || role == "ListItem" || role == "TreeItem" {
		return true
	}
	return role == "DataItem" && lookKindOf(role, local, r) == "row"
}

func lookElemRowLike(e lookElem) bool { return lookRowLike(e.Role(), e.Local(), e.Rect()) }

// lookSettle goes from the thing under a place up to the thing a person
// means there: the row a word is in; failing that the nearest thing that is
// one by itself (a button, a link, a field); failing that the thing as it is.
// It takes over leaf, and what it gives back is the caller's to release.
func lookSettle(leaf lookElem) lookElem {
	chain := []lookElem{leaf}
	keep := func(found lookElem) lookElem {
		for _, e := range chain {
			if e != found {
				e.Release()
			}
		}
		return found
	}
	var item lookElem
	cur := leaf
	for climb := 0; ; climb++ {
		if lookElemRowLike(cur) && (climb == 0 || lookRowOf(cur.Rect(), leaf.Rect())) {
			return keep(cur)
		}
		if item == nil && (lookItemRoles[cur.Role()] || lookKindOf(cur.Role(), cur.Local(), cur.Rect()) != "thing") && cur.Role() != "Text" {
			item = cur
		}
		if climb >= notchLookClimb {
			break
		}
		parent, ok := cur.Parent()
		if !ok {
			break
		}
		chain = append(chain, parent)
		// The place the things are in is not a thing; it is only gone into
		// when it calls itself a row.
		if lookEdgeRoles[parent.Role()] && !lookElemRowLike(parent) {
			break
		}
		cur = parent
	}
	if item != nil {
		return keep(item)
	}
	return keep(leaf)
}

// lookSays is what a thing says: what is in it, or what it is called.
func lookSays(e lookElem) string {
	if e.Secure() {
		return ""
	}
	if value := e.Value(); value != "" {
		return value
	}
	return e.Name()
}

// lookDescribe reads a settled thing. light: only what the tag needs. inner:
// how many things inside a cell that says nothing are asked in its place.
func lookDescribe(e lookElem, light bool, inner int) lookThing {
	thing := lookThing{Kind: lookKindOf(e.Role(), e.Local(), e.Rect()), Role: e.Role(), Name: e.Name(), Rect: e.Rect()}
	// What is typed into a password field is never read, here or anywhere.
	if light || e.Secure() {
		return thing
	}
	name, value, ok := e.Full()
	if !ok {
		return thing
	}
	if name != "" {
		thing.Name = name
	}
	if value != thing.Name {
		thing.Value = value
	}
	if thing.Kind != "row" && thing.Kind != "item" {
		return thing
	}
	// The cells of a row: what each one says. Explorer keeps the cell's words
	// in its value and the column's name in its name; a web page keeps the
	// words in the name, and on the Mac often one step further in.
	for _, cell := range e.Children(notchLookMaxParts, false) {
		text := lookSays(cell)
		if text == "" && !cell.Secure() && inner > 0 {
			for _, in := range cell.Children(inner, false) {
				if text == "" {
					text = lookSays(in)
				}
				in.Release()
			}
		}
		if text != "" {
			thing.Parts = append(thing.Parts, truncateRunes(text, notchLookPartRunes))
		}
		cell.Release()
	}
	// A row whose only cell says what the row is called says nothing new.
	if len(thing.Parts) == 1 && thing.Parts[0] == thing.Name {
		thing.Parts = nil
	}
	return thing
}

// lookThingAt is what is at a place, settled and read.
func lookThingAt(elems lookElems, at lookPoint, light bool, inner int) (lookThing, bool) {
	var thing lookThing
	found := false
	if !elems.Read(func(elemAt lookElemAt) {
		leaf, ok := elemAt(at)
		if !ok {
			return
		}
		settled := lookSettle(leaf)
		defer settled.Release()
		thing, found = lookDescribe(settled, light, inner), true
	}) || !found {
		return lookThing{}, false
	}
	return thing, !thing.Rect.empty()
}

// lookThingsIn is what a line holds. Nil when nothing could be read; empty
// when nothing is there.
func lookThingsIn(elems lookElems, line []lookPoint, light bool, inner int) []lookThing {
	var things []lookThing
	if !elems.Read(func(elemAt lookElemAt) {
		var found []lookElem
		defer func() {
			for _, f := range found {
				f.Release()
			}
		}()
		// What is at a few places inside the line.
		seen := map[string]bool{}
		for _, p := range lookSamplePoints(line, notchLookSamples) {
			leaf, ok := elemAt(p)
			if !ok {
				continue
			}
			f := lookSettle(leaf)
			r := f.Rect()
			key := fmt.Sprintf("%s|%d|%d|%d|%d", f.Role(), r.X, r.Y, r.W, r.H)
			if seen[key] || r.empty() {
				f.Release()
				continue
			}
			seen[key] = true
			found = append(found, f)
		}
		if len(found) == 0 {
			things = []lookThing{}
			return
		}
		// Things that stand side by side in one container: the container is
		// gone through, so that a row between two places that were asked
		// about is not left out.
		if len(found) >= 2 {
			if side, ok := lookSiblings(found, line, light, inner); ok {
				things = side
				return
			}
		}
		things = make([]lookThing, 0, len(found))
		for _, f := range found {
			if lookCovers(line, f.Rect()) {
				things = append(things, lookDescribe(f, light, inner))
			}
		}
		if len(things) == 0 {
			// A line with no inside, or one that holds only part of one large
			// thing: what it runs over is what is meant.
			for _, f := range found {
				things = append(things, lookDescribe(f, light, inner))
			}
		}
	}) {
		return nil
	}
	return things
}

// lookSiblings reads the things in the one container every found thing
// stands in, and keeps those the line holds. ok is false when they do not
// share a container.
func lookSiblings(found []lookElem, line []lookPoint, light bool, inner int) ([]lookThing, bool) {
	parent, ok := found[0].Parent()
	if !ok {
		return nil, false
	}
	defer parent.Release()
	for _, f := range found[1:] {
		other, ok := f.Parent()
		if !ok {
			return nil, false
		}
		same := parent.Same(other)
		other.Release()
		if !same {
			return nil, false
		}
	}
	var things []lookThing
	for _, child := range parent.Children(notchLookMaxSiblings, true) {
		if len(things) < notchLookMaxThings && lookCovers(line, child.Rect()) {
			things = append(things, lookDescribe(child, light, inner))
		}
		child.Release()
	}
	return things, len(things) > 0
}

// lookAroundOf is the names of what stands round a place, from the nearest
// outwards, up to the window.
func lookAroundOf(elems lookElems, at lookPoint) []string {
	var names []string
	elems.Read(func(elemAt lookElemAt) {
		cur, ok := elemAt(at)
		if !ok {
			return
		}
		for climb := 0; climb < 14; climb++ {
			// What is typed into a password field is never read; nor is its
			// name needed.
			if !cur.Secure() {
				if name := cur.Name(); name != "" {
					names = append(names, name)
				}
			}
			if cur.Role() == "Window" {
				break
			}
			parent, ok := cur.Parent()
			if !ok {
				break
			}
			cur.Release()
			cur = parent
		}
		cur.Release()
	})
	return names
}
