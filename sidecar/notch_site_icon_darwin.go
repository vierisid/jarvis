//go:build darwin

package main

// A site's icon in a form Go does not read, drawn by the Mac: NSImage reads
// vector drawings (SVG, on recent macOS; an older one says no and the
// browser's icon is shown) and every kind of .ico and bitmap. Only for what
// a site sent as its icon, never a page: notchSiteIconImage hands over
// nothing that starts like text but an <svg> drawing.

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Cocoa

#import <Cocoa/Cocoa.h>
#include <stdlib.h>
#include <string.h>

// What a site sent, drawn at size by size points into a PNG for the caller to
// free, its shape kept and centred. NULL when NSImage does not read it.
static void *jarvis_site_icon_draw(const void *bytes, int len, int size, int *outLen) {
	*outLen = 0;
	@autoreleasepool {
		NSData *data = [NSData dataWithBytes:bytes length:(NSUInteger)len];
		NSImage *image = [[NSImage alloc] initWithData:data];
		if (image == nil) return NULL;
		NSSize natural = image.size;
		if (natural.width <= 0 || natural.height <= 0) return NULL;
		NSBitmapImageRep *rep = [[NSBitmapImageRep alloc]
			initWithBitmapDataPlanes:NULL pixelsWide:size pixelsHigh:size bitsPerSample:8 samplesPerPixel:4
			hasAlpha:YES isPlanar:NO colorSpaceName:NSCalibratedRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
		if (rep == nil) return NULL;
		NSGraphicsContext *context = [NSGraphicsContext graphicsContextWithBitmapImageRep:rep];
		if (context == nil) return NULL;
		CGFloat scale = MIN(size / natural.width, size / natural.height);
		CGFloat w = natural.width * scale, h = natural.height * scale;
		[NSGraphicsContext saveGraphicsState];
		[NSGraphicsContext setCurrentContext:context];
		[image drawInRect:NSMakeRect((size - w) / 2, (size - h) / 2, w, h) fromRect:NSZeroRect
			operation:NSCompositingOperationSourceOver fraction:1.0];
		[NSGraphicsContext restoreGraphicsState];
		NSData *png = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
		if (png == nil || png.length == 0) return NULL;
		void *out = malloc(png.length);
		if (out == NULL) return NULL;
		memcpy(out, png.bytes, png.length);
		*outLen = (int)png.length;
		return out;
	}
}
*/
import "C"

import (
	"errors"
	"unsafe"
)

func init() { notchSiteIconPlatform = darwinSiteIconDraw }

func darwinSiteIconDraw(data []byte, size int) ([]byte, error) {
	if len(data) == 0 || len(data) > notchSiteReadLimit {
		return nil, errors.New("nothing to draw")
	}
	in := C.CBytes(data)
	defer C.free(in)
	var n C.int
	out := C.jarvis_site_icon_draw(in, C.int(len(data)), C.int(size), &n)
	if out == nil || n <= 0 {
		return nil, errors.New("not a picture macOS reads")
	}
	defer C.free(out)
	return C.GoBytes(unsafe.Pointer(out), n), nil
}
