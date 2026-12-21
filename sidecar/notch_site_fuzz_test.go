package main

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"testing"
)

// FuzzICODecode feeds the .ico and bitmap reader whatever comes: it must
// never panic, never read outside what it was given, and what it takes must
// be a picture within the size allowed, drawn at the size the notch draws.
func FuzzICODecode(f *testing.F) {
	red := color.NRGBA{R: 220, G: 30, B: 30, A: 255}
	small := func(size int) []byte {
		img := image.NewNRGBA(image.Rect(0, 0, size, size))
		for i := 0; i < len(img.Pix); i += 4 {
			img.Pix[i], img.Pix[i+3] = 200, 255
		}
		var buf bytes.Buffer
		_ = png.Encode(&buf, img)
		return buf.Bytes()
	}
	for _, seed := range [][]byte{
		icoOf(small(16), small(48)),
		icoOf(dibOf(32, red)),
		icoOf(dibBits(16, 1, red)),
		icoOf(dibBits(16, 4, red)),
		icoOf(dibBits(16, 8, red)),
		icoOf(dibBits(16, 32, red)),
		icoOf(pngClaiming(8000, 8000)),
		{0, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0, 255, 255, 0, 0, 22, 0, 0, 0},
		{0, 0, 1, 0},
	} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, data []byte) {
		if img, err := decodeICO(data); err == nil {
			b := img.Bounds()
			if b.Dx() <= 0 || b.Dy() <= 0 || b.Dx() > notchSiteIconMaxSide || b.Dy() > notchSiteIconMaxSide {
				t.Fatalf("an icon of %v was taken", b)
			}
		}
		if out, err := notchSiteIconPNG(data); err == nil {
			cfg, err := png.DecodeConfig(bytes.NewReader(out))
			if err != nil || cfg.Width != notchSiteIconSize || cfg.Height != notchSiteIconSize {
				t.Fatalf("drawn as %v, %v", cfg, err)
			}
		}
		_, _ = decodeIconBitmap(data)
	})
}
