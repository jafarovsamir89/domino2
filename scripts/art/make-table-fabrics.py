"""Generate the six original club table finishes (Python 3, no dependencies).
Each SVG is self-contained; the tiny, low-opacity material tile is baked at
build time, so a handset does not evaluate a full-screen turbulence filter.
Run at the repo root and copy the result to the Android www mirror.
"""
import base64
import math
from pathlib import Path
from random import Random
import struct
import zlib

OUT = Path(__file__).resolve().parents[2] / "assets/cosmetics/table"

# Colors are the light, middle and deep field, not a UI chroming palette.
FINISHES = {
    "olive": ("Olive baize", "#305e52", "#28574c", "#1b413c", "44%", "28%", 13, .079),
    "slate": ("Honed graphite", "#515958", "#424b4b", "#333d3f", "30%", "24%", 23, .066),
    "emerald": ("Tournament broadcloth", "#296953", "#235e49", "#194c3e", "64%", "23%", 31, .08),
    "walnut": ("Satin walnut", "#805a43", "#6d4c38", "#503b2e", "42%", "37%", 41, .09),
    "caspian": ("Caspian linen", "#456572", "#3b5a67", "#304853", "37%", "37%", 53, .075),
    "claret": ("Garnet mohair", "#784a58", "#683c4b", "#542f3f", "58%", "30%", 67, .084),
}

def grain(name, seed):
    # A seamless 4-bit indexed image. Differential grain is deliberately
    # subtle enough to disappear at shop-card scale rather than produce moiré.
    w, h = 139, 151
    rng = Random(seed)
    noise = [[rng.uniform(-1, 1) for _ in range(w)] for _ in range(h)]
    rows = bytearray()
    for y in range(h):
        row = []
        for x in range(w):
            def n(i, j):
                return noise[j % h][i % w]
            center = n(x,y)
            if name == "slate":
                tone = .67 * center + .13*n(x+1,y+1) + .2*n(x-1,y)
            elif name == "walnut":
                tone = .33 * center + .25*n(x-1,y) + .19*n(x-2,y) + .14*n(x-3,y) + .09*n(x-5,y)
            elif name == "caspian":
                tone = .50 * center + .20*n(x,y-1) + .15*n(x,y-2) + .15*n(x-1,y)
            elif name == "claret":
                tone = .44 * center + .27*n(x-1,y+1) + .16*n(x-2,y+2) + .13*n(x-3,y+3)
            else:
                tone = .62 * center + .24*n(x-1,y) + .14*n(x,y+1)
            row.append(max(0,min(15,round((tone+1)*7.5))))
        rows.append(0)
        rows.extend((row[k]<<4) | (row[k+1] if k+1<w else 0) for k in range(0,w,2))
    def chunk(kind, data):
        return struct.pack(">I",len(data))+kind+data+struct.pack(">I",zlib.crc32(kind+data)&0xffffffff)
    palette = bytes(v for i in range(16) for v in [26+i*13]*3)
    header = struct.pack(">IIBBBBB",w,h,4,3,0,0,0)
    png = (b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",header)+chunk(b"PLTE",palette)
           +chunk(b"IDAT",zlib.compress(bytes(rows),9))+chunk(b"IEND",b""))
    return base64.b64encode(png).decode()

def character(name):
    if name == "walnut":
        # A single leaf of crown-cut veneer rather than planks; paired
        # nonparallel growth lines contain broken fibres towards their tips.
        paths = []
        for i, offset in enumerate([-202,-151,-115,-78,-50,-29,-13,2,17,42,82,121,166,227,291,369,447,525,614]):
            crest = math.exp(-((offset+6)/142)**2)
            y = 288+offset
            d = (f"M-70 {y+30:.1f} C120 {y+20:.1f} 288 {y+33:.1f} 437 {y+2:.1f} "
                 f"S634 {y-26-69*crest:.1f} 736 {y-53-115*crest:.1f} "
                 f"S910 {y-98-50*crest:.1f} 1035 {y-76:.1f}")
            paths.append(f'<path d="{d}" stroke-width="{[1.2,2.3,.9,1.6][i%4]}" opacity="{[.26,.18,.21][i%3]}"/>')
        return '<g fill="none" stroke="#c79a70">' + ''.join(paths) + '</g>'
    if name == "slate":
        return ('<g fill="none" stroke-linecap="round">'
                '<path d="M-30 197C67 185 98 145 169 136S249 126 307 98 430 94 516 43" stroke="#a0aaa1" opacity=".13" stroke-width="1.9"/>'
                '<path d="M-14 201C57 191 135 144 170 144S267 122 319 97" stroke="#172c2f" opacity=".17" stroke-width="3"/>'
                '<path d="M487 668C555 592 633 597 687 550S802 525 854 470 912 426 985 397" stroke="#8a9891" opacity=".15" stroke-width="2.1"/>'
                '<path d="M591 630C650 618 689 552 734 547S836 497 852 484" stroke="#a8aea2" opacity=".09" stroke-width="1.3"/></g>')
    return ''

for name, (title, light, middle, deep, x, y, seed, opacity) in FINISHES.items():
    # No perimeter/border embedded: horizontal covers and a tall playing
    # surface are crops of the same object, never a shrunken framed board.
    detail = character(name)
    detail = f"  {detail}\n" if detail else ""
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="960" height="640" viewBox="0 0 960 640">
  <title>{title}</title>
  <defs>
    <radialGradient id="field" cx="{x}" cy="{y}" r="94%"><stop stop-color="{light}"/><stop offset=".47" stop-color="{middle}"/><stop offset="1" stop-color="{deep}"/></radialGradient>
    <pattern id="nap" width="139" height="151" patternUnits="userSpaceOnUse"><image width="139" height="151" xlink:href="data:image/png;base64,{grain(name,seed)}"/></pattern>
  </defs>
  <path fill="url(#field)" d="M0 0h960v640H0z"/>
{detail}  <path fill="url(#nap)" opacity="{opacity}" d="M0 0h960v640H0z"/>
</svg>
'''
    (OUT / ("club-"+name+".svg")).write_text(svg,encoding="utf-8",newline="\n")
