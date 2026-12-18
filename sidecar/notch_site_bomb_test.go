package main

import (
	"bytes"
	"encoding/binary"
	"hash/crc32"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"runtime"
	"testing"
)

// pngClaiming is a PNG that is only a header saying w by h: no pixels.
func pngClaiming(w, h int) []byte {
	out := []byte("\x89PNG\r\n\x1a\n")
	chunk := func(kind string, data []byte) {
		var n [4]byte
		binary.BigEndian.PutUint32(n[:], uint32(len(data)))
		out = append(out, n[:]...)
		body := append([]byte(kind), data...)
		out = append(out, body...)
		binary.BigEndian.PutUint32(n[:], crc32.ChecksumIEEE(body))
		out = append(out, n[:]...)
	}
	ihdr := make([]byte, 13)
	binary.BigEndian.PutUint32(ihdr[0:], uint32(w))
	binary.BigEndian.PutUint32(ihdr[4:], uint32(h))
	ihdr[8], ihdr[9] = 8, 6 // 8 bits, RGBA
	chunk("IHDR", ihdr)
	chunk("IDAT", []byte{0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01})
	chunk("IEND", nil)
	return out
}

// jpegClaiming is a real 8x8 JPEG whose frame header is changed to say w by h.
func jpegClaiming(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 8, 8))
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, nil); err != nil {
		t.Fatal(err)
	}
	data := buf.Bytes()
	i := bytes.Index(data, []byte{0xff, 0xc0})
	if i < 0 {
		t.Fatal("no frame header")
	}
	binary.BigEndian.PutUint16(data[i+5:], uint16(h))
	binary.BigEndian.PutUint16(data[i+7:], uint16(w))
	return data
}

// gifClaiming is a real 8x8 GIF whose screen and frame say w by h.
func gifClaiming(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewPaletted(image.Rect(0, 0, 8, 8), color.Palette{color.Black, color.White})
	var buf bytes.Buffer
	if err := gif.Encode(&buf, img, nil); err != nil {
		t.Fatal(err)
	}
	data := buf.Bytes()
	binary.LittleEndian.PutUint16(data[6:], uint16(w))
	binary.LittleEndian.PutUint16(data[8:], uint16(h))
	if i := bytes.IndexByte(data[13:], 0x2c); i >= 0 {
		binary.LittleEndian.PutUint16(data[13+i+5:], uint16(w))
		binary.LittleEndian.PutUint16(data[13+i+7:], uint16(h))
	}
	return data
}

// webpClaiming is a lossless WebP header saying w by h (at most 16384).
func webpClaiming(w, h int) []byte {
	data := []byte("RIFF\x1a\x00\x00\x00WEBPVP8L\x0d\x00\x00\x00\x2f\x00\x00\x00\x10\x07\x10\x11\x11\x88\x88\xfe\x07\x00")
	bits := binary.LittleEndian.Uint32(data[21:])
	bits = bits&^(1<<28-1) | uint32(w-1)&0x3fff | (uint32(h-1)&0x3fff)<<14
	binary.LittleEndian.PutUint32(data[21:], bits)
	return data
}

// A few bytes that say they are a huge picture are refused from the header,
// without the canvas they claim ever being made. Before, a 376 byte JPEG
// saying 16000x16000 cost 244 MB, and 65535x65535 would end the sidecar.
func TestNotchSiteIconRefusesHugeClaimsCheaply(t *testing.T) {
	cases := map[string][]byte{
		"a JPEG saying 16000x16000":         jpegClaiming(t, 16000, 16000),
		"a JPEG saying 65535x65535":         jpegClaiming(t, 65535, 65535),
		"a PNG saying 8000x8000":            pngClaiming(8000, 8000),
		"a PNG saying 1x100000":             pngClaiming(1, 100000),
		"a GIF saying 65535x65535":          gifClaiming(t, 65535, 65535),
		"a WebP saying 16384x16384":         webpClaiming(16384, 16384),
		"an .ico of a PNG saying 8000x8000": icoOf(pngClaiming(8000, 8000)),
		"an .ico of 64 PNGs saying 8000":    icoOf(repeat(pngClaiming(8000, 8000), 64)...),
	}
	for name, data := range cases {
		var before, after runtime.MemStats
		runtime.GC()
		runtime.ReadMemStats(&before)
		_, err := notchSiteIconPNG(data)
		runtime.ReadMemStats(&after)
		if err == nil {
			t.Errorf("%s: taken for an icon", name)
		}
		if grew := after.TotalAlloc - before.TotalAlloc; grew > 4<<20 {
			t.Errorf("%s: %d MB made to refuse it", name, grew>>20)
		}
	}
	// What is allowed still is read: a real picture at the largest side.
	if _, err := notchSiteIconPNG(pngOf(t, notchSiteIconMaxSide, color.NRGBA{R: 200, A: 255})); err != nil {
		t.Errorf("a %d pixel PNG: %v", notchSiteIconMaxSide, err)
	}
	if err := notchSiteIconFits(notchSiteIconMaxSide+1, 16); err == nil {
		t.Error("one pixel over is allowed")
	}
}

func repeat(b []byte, n int) [][]byte {
	out := make([][]byte, n)
	for i := range out {
		out[i] = b
	}
	return out
}
