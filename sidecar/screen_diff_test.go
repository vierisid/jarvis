package main

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"testing"
)

func screenPNG(t *testing.T, img image.Image, level png.CompressionLevel) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := (&png.Encoder{CompressionLevel: level}).Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func screenImage(w, h int) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.SetNRGBA(x, y, color.NRGBA{uint8(x * 7), uint8(y * 3), uint8(x ^ y), 255})
		}
	}
	return img
}

// The screen observer's change test is on what the screen shows, not on the
// bytes of the PNG that holds it. Two encodings of the same pixels differ in
// length and content, and a compressed file shifts everything after the
// first changed pixel, so comparing bytes called every capture 100% changed
// (Windows test, 11 Dec 2026: "Change detected (100.0%)" on every capture of
// a still terminal) and the 2% threshold never held anything back.
func TestScreenObserverMeasuresChangeOnPixelsNotPNGBytes(t *testing.T) {
	still := screenImage(400, 300)
	first := screenPNG(t, still, png.BestSpeed)
	again := screenPNG(t, still, png.BestCompression)
	if bytes.Equal(first, again) {
		t.Fatal("test setup: the two encodings should differ as bytes")
	}

	o := &ScreenObserver{}
	_, sample := o.computePixelDiff(first)
	if sample == nil {
		t.Fatal("a PNG capture gave no pixel sample")
	}
	o.previousSample = sample

	if got, _ := o.computePixelDiff(again); got != 0 {
		t.Errorf("the same picture encoded again: change %.3f, want 0", got)
	}

	// A cursor or a clock: a few pixels move, well under the 2% threshold.
	blink := screenImage(400, 300)
	for y := 100; y < 120; y++ {
		for x := 50; x < 60; x++ {
			blink.SetNRGBA(x, y, color.NRGBA{255, 255, 255, 255})
		}
	}
	if got, _ := o.computePixelDiff(screenPNG(t, blink, png.BestSpeed)); got >= 0.02 {
		t.Errorf("a 10x20 block changed on a 400x300 screen: change %.3f, want under 0.02", got)
	}

	// Half the screen repainted is a real change.
	half := screenImage(400, 300)
	for y := 0; y < 150; y++ {
		for x := 0; x < 400; x++ {
			half.SetNRGBA(x, y, color.NRGBA{0, 0, 0, 255})
		}
	}
	if got, _ := o.computePixelDiff(screenPNG(t, half, png.BestSpeed)); got < 0.4 || got > 0.6 {
		t.Errorf("half the screen repainted: change %.3f, want about 0.5", got)
	}

	// Another size (a display added or rescaled) is all new.
	if got, _ := o.computePixelDiff(screenPNG(t, screenImage(300, 300), png.BestSpeed)); got != 1 {
		t.Errorf("a capture of another size: change %.3f, want 1", got)
	}
}

// What cannot be read as a picture is counted as changed, as before: the
// capture goes on, and there is nothing to compare the next one with.
func TestScreenObserverCountsAnUnreadableCaptureAsChanged(t *testing.T) {
	o := &ScreenObserver{}
	o.previousSample = &screenSample{w: 1, h: 1, px: []uint32{0}}
	got, sample := o.computePixelDiff([]byte("not a png"))
	if got != 1 || sample != nil {
		t.Errorf("unreadable capture: change %.3f, sample %v; want 1 and none", got, sample)
	}
}
