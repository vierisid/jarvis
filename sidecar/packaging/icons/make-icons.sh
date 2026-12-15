#!/usr/bin/env bash
# Build the Pillow app icons from the brand's own drop render.
#
#   sidecar/jarvis.ico                 app, taskbar and normal tray icon (Windows)
#   sidecar/jarvis-error.ico           tray icon while the connection is down (Windows)
#   sidecar/packaging/macos/AppIcon.png  1024 px source for AppIcon.icns (make-icns.sh)
#
# The drop is the brand's rendered cushion (drop-citron-awake.webp, citron with
# black eyes, as the brand puts it on a dark ground) on an ink tile. Under 40 px
# the brand draws the flat drop instead, and under 30 px with wider eyes; the
# small icon sizes follow that. The error icon is the flat drop in vermilion.
#
# Needs ffmpeg, rsvg-convert and python3. Run from anywhere.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
sidecar="$(cd "$here/../.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

INK='#0B0D10'
EDGE='#262A31'
CITRON='#D6FF5C'
VERMILION='#E8452F'
DROP='M38 0H87A13 13 0 0 1 100 13V38A38 38 0 0 1 62 76H38A38 38 0 0 1 0 38A38 38 0 0 1 38 0Z'

ffmpeg -v error -y -i "$here/drop-citron-awake.webp" -pix_fmt rgba "$tmp/cushion.png"
cushion="data:image/png;base64,$(base64 -w0 "$tmp/cushion.png")"

# Large: rounded ink tile with the rendered cushion. The render is 1000x809 and
# its drop spans x 128-864, y 116-680; it is scaled so the drop is 520 wide and
# centred on the tile.
large_svg() {
  cat <<SVG
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <rect x="96" y="96" width="832" height="832" rx="196" fill="$INK"/>
  <rect x="98" y="98" width="828" height="828" rx="194" fill="none" stroke="$EDGE" stroke-width="4"/>
  <image href="$cushion" x="161.6" y="238.8" width="706.5" height="571.6"/>
</svg>
SVG
}

# Small: the tile fills the square and the flat drop is larger, so it reads at
# 16 and 32 px. wide=1 draws the eyes the brand's wider way (under 30 px).
flat_svg() { # fill wide tileless
  local fill="$1" wide="$2" e1 e2
  if [ "$wide" = 1 ]; then e1='x="35.2" y="25.68" width="12.6" height="24.64" rx="6.3"'; e2='x="52.2" y="25.68" width="12.6" height="24.64" rx="6.3"'
  else e1='x="37" y="27" width="9" height="22" rx="4.5"'; e2='x="54" y="27" width="9" height="22" rx="4.5"'; fi
  cat <<SVG
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <rect x="0" y="0" width="1024" height="1024" rx="230" fill="$INK"/>
  <g transform="translate(132 223) scale(7.6)">
    <path d="$DROP" fill="$fill"/>
    <rect $e1 fill="$INK"/><rect $e2 fill="$INK"/>
  </g>
</svg>
SVG
}

large_svg >"$tmp/large.svg"
flat_svg "$CITRON" 0 >"$tmp/flat.svg"
flat_svg "$CITRON" 1 >"$tmp/flat-wide.svg"
flat_svg "$VERMILION" 0 >"$tmp/err.svg"
flat_svg "$VERMILION" 1 >"$tmp/err-wide.svg"

rsvg-convert -w 1024 -h 1024 "$tmp/large.svg" -o "$sidecar/packaging/macos/AppIcon.png"
for s in 256 128 64 48; do rsvg-convert -w $s -h $s "$tmp/large.svg" -o "$tmp/app-$s.png"; done
for s in 256 128 64 48 32; do rsvg-convert -w $s -h $s "$tmp/err.svg" -o "$tmp/err-$s.png"; done
rsvg-convert -w 32 -h 32 "$tmp/flat.svg" -o "$tmp/app-32.png"
rsvg-convert -w 16 -h 16 "$tmp/flat-wide.svg" -o "$tmp/app-16.png"
rsvg-convert -w 16 -h 16 "$tmp/err-wide.svg" -o "$tmp/err-16.png"

# An .ico of PNG entries (Windows Vista and later read these at every size).
python3 - "$tmp" "$sidecar" <<'PY'
import struct, sys
tmp, out = sys.argv[1], sys.argv[2]
def ico(prefix, dest):
    sizes = [256, 128, 64, 48, 32, 16]
    blobs = [open(f"{tmp}/{prefix}-{s}.png", "rb").read() for s in sizes]
    head = struct.pack("<HHH", 0, 1, len(sizes))
    off = 6 + 16 * len(sizes)
    dirs = b""
    for s, b in zip(sizes, blobs):
        dirs += struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(b), off)
        off += len(b)
    open(dest, "wb").write(head + dirs + b"".join(blobs))
ico("app", f"{out}/jarvis.ico")
ico("err", f"{out}/jarvis-error.ico")
PY
echo "wrote $sidecar/jarvis.ico, $sidecar/jarvis-error.ico and $sidecar/packaging/macos/AppIcon.png"
