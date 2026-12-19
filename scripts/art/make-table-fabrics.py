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
    "olive": ("Olive Grove", "#305e52", "#28574c", "#1b413c", "44%", "28%", 13, .079),
    "slate": ("Graphite Strata", "#515958", "#424b4b", "#333d3f", "30%", "24%", 23, .066),
    "emerald": ("Emerald Buta", "#296953", "#235e49", "#194c3e", "64%", "23%", 31, .08),
    "walnut": ("Crown Walnut", "#805a43", "#6d4c38", "#503b2e", "42%", "37%", 41, .09),
    "caspian": ("Caspian Tides", "#456572", "#3b5a67", "#304853", "37%", "37%", 53, .075),
    "claret": ("Claret Weave", "#784a58", "#683c4b", "#542f3f", "58%", "30%", 67, .084),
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
    # All ornaments are original vector drawings. All six use the same
    # optical safe-zone (x340..620, y220..420) but not the same geometry.
    # The crop shared by tall phones and wide fitting cards reaches roughly
    # x340..620 and y155..485; put part of each motif inside that intersection.
    def path(d, stroke, width=2, opacity=1, fill="none"):
        return f'<path d="{d}" fill="{fill}" stroke="{stroke}" stroke-width="{width}" opacity="{opacity}" stroke-linecap="round" stroke-linejoin="round"/>'

    def circle(x, y, r, color, opacity=1):
        return f'<circle cx="{x}" cy="{y}" r="{r}" fill="{color}" opacity="{opacity}"/>'

    def placed(mark, x, y, rotation=0, scale=1, opacity=1):
        return f'<g transform="translate({x} {y}) rotate({rotation}) scale({scale})" opacity="{opacity}">{mark}</g>'

    def olive():
        # Fine branches reminiscent of a hand-printed botanical textile.
        dark, leaf, line, fruit = "#193a31", "#789477", "#c4bf8e", "#d4b27b"
        stem = path("M-88 45Q-32 6 73-23", line, 1.8, .76)
        pair = ""
        for i, (x,y) in enumerate([(-62,28),(-38,15),(-15,4),(10,-6),(33,-13),(54,-19)]):
            k = 1-i*.075
            blade = path("M0 0C-10-13-4-31 13-42C19-24 15-9 0 0Z", line, 1.15, .85, leaf)
            blade += path("M1-1Q6-17 12-35", dark, .95, .95)
            pair += placed(blade,x,y,-12,k)
            pair += placed(blade,x+7,y-2,84,k*.92)
        nuts = path("M-44 21Q-35 33-28 37M20-9Q27 1 33 8",line,1.25,.9)
        nuts += circle(-28,38,4.5,fruit,.87)+circle(34,9,4,fruit,.83)
        sprig = stem + pair + nuts
        return ''.join(placed(sprig,*v) for v in [
            (328,160,-47,1.07,.89),(398,151,-15,.53,.59),
            (589,473,132,1.15,.86),(539,487,174,.56,.63),
            (151,495,23,1.45,.46),(802,133,207,1.28,.48),
        ])

    def slate():
        # Jagged asymmetrical strata, fine secondary fissures, mineral flecks.
        base = [
            "M159 10L241 52 268 50 300 85 327 85 337 103 367 112 385 142 405 146 418 173 437 189 461 196 483 220",
            "M172 18L249 59 269 58 294 88 325 94 339 113 367 120 378 147 405 155 412 174 436 196 458 197",
            "M269 53L281 39 315 48 342 68 372 63 388 81 424 66 450 90 478 94",
            "M339 103L353 90 366 87 383 99 408 98 423 110 443 105 455 123 481 131",
            "M406 150L432 136 449 147 464 145 470 153 499 145 517 155",
            "M385 142L366 159 348 161 337 178 298 184 283 194 267 192 253 205",
            "M418 176L392 196 375 195 360 207 347 210 331 234",
        ]
        colors = ["#c9c7b8","#1b2a2e","#989d91","#b4b7a5","#aaa998","#9b9c93","#aaa99b"]
        mark = ''.join(path(d,c,[3.5,2.5,2.2,1.8,1.7,1.9,1.5][i],[.53,.65,.32,.3,.38,.32,.27][i]) for i,(d,c) in enumerate(zip(base,colors)))
        rng = Random(92)
        for _ in range(67):
            x,y = rng.uniform(245,490),rng.uniform(43,209)
            if abs(y-(x-245)*.57-43)<53:
                mark += circle(round(x,1),round(y,1),rng.choice([.8,1.3,1.7,2.2]),"#e1d2b6",.19)
        return mark + placed(mark,960,640,180,1,.94)

    def emerald():
        # Buta: hooked teardrop derived from traditional textile forms, not a
        # reproduction of a museum object. Constellation of small stitch marks.
        gold, wheat, teal = "#dab880", "#efe1a5", "#448d6d"
        form = path("M0 45C-34 47-47 19-31-6C-14-35 15-42 18-68C34-52 36-29 23-13C41-11 44 4 35 23C28 39 15 46 0 45Z", gold, 2.45,.88, teal)
        form += path("M0 36C-25 38-38 16-23-4C-9-24 16-34 23-55C29-31 15-19 10-9C38-11 35 9 27 20C20 31 12 36 0 36Z", wheat,1.65,.86)
        form += path("M-2 27C-18 31-25 15-15 2Q-3-11 13-15M-14 9C-12 0-3-2 1 3C5 10-4 15-9 11C-11 7-6 5-4 8", gold,1.75,.92)
        form += ''.join(circle(x,y,1.5,wheat,.89) for x,y in [(-19,16),(-16,23),(-9,26),(4,25),(12,21),(17,15),(20,8),(21,1)])
        def diamond(x,y,r):
            return path(f"M{x-r} {y}l{r} {-r} {r} {r} {-r} {r}Z",gold,1.5,.59)
        return ''.join(placed(form,*v) for v in [
            (351,153,-27,1.15,.94),(420,162,38,.59,.63),(540,138,-26,.97,.76),(610,110,25,.53,.6),
            (609,488,153,1.15,.94),(541,478,216,.59,.63),(420,502,154,.97,.76),(350,530,205,.53,.6),
            (122,292,12,1.1,.47),(835,347,192,1.1,.47),
        ]) + ''.join(diamond(x,y,r) for x,y,r in [(466,149,5),(480,159,3),(494,149,5),(466,491,5),(480,481,3),(494,491,5),(367,222,4),(593,418,4)])

    def walnut():
        # Irregular crown-cut growth curves near opposite shoulders; no plank seams.
        mark = ""
        for i in range(26):
            j = i-11
            y = 152 + math.copysign(abs(j)**1.31,j)*3.5
            wave = 38*math.exp(-((j+1)/10)**2)+17
            d = (f"M-40 {y-6:.1f}C151 {y+44:.1f} 223 {y+15:.1f} 296 {y-wave*.52:.1f}"
                 f"S399 {y-wave:.1f} 447 {y-wave*.35:.1f}S522 {y+17:.1f} 602 {y+7:.1f}"
                 f"S760 {y-39:.1f} 1000 {y-21:.1f}")
            mark += path(d,["#d6a376","#ad7a56","#3b291f","#e9b985"][i%4],[1.6,2.25,2.3,1.4][i%4],[.43,.4,.36,.27][i%4])
        mark += path("M353 107Q393 74 424 106Q398 85 365 105", "#e9b985",1.8,.45)
        mark += path("M331 120Q384 76 438 111Q407 80 370 99Q350 109 331 120", "#422f24",2.5,.54)
        return mark + placed(mark,960,640,180,1,.78)

    def caspian():
        # Contemporary chart illustration: loose wave contour bands with inlaid
        # off-white crests. Not a UI frame and not neon.
        mark = ""
        bands = [
            "M-50 151C92 162 167 112 265 119C325 123 349 157 393 162C451 170 450 113 502 111C549 110 567 154 641 147S827 101 1003 141",
            "M-50 167C92 176 164 126 261 131C321 135 353 171 395 176C459 187 460 128 501 127C542 126 565 167 642 160S831 118 1003 156",
            "M-50 185C90 193 167 143 258 146C317 148 349 187 394 193C465 202 473 142 501 143C535 141 561 183 645 177S827 134 1003 171",
            "M-50 208C87 211 164 162 257 166C299 168 345 204 389 211C464 224 483 161 500 163C528 161 553 204 644 195S828 152 1003 191",
            "M-50 224C86 225 161 185 255 185C288 185 337 217 386 227C467 245 493 173 503 182C531 193 552 217 644 214S829 167 1003 208",
        ]
        for i,d in enumerate(bands):
            mark += path(d,["#afc5bf","#98b2b5","#ced0aa","#8aa9ae","#a9c2b7"][i],[2.6,2.15,2.9,2.1,1.55][i],[.45,.34,.54,.37,.21][i])
        mark += path("M391 192Q427 197 448 175M471 158Q490 135 503 143M529 154Q553 173 569 174","#eee5bc",2.35,.49)
        return mark + placed(mark,960,640,180,1,.8)

    def claret():
        # Woven geometric star and angular meander. Broken stitches and
        # deliberately staggered fragments read as textile, not chrome.
        tan, rose, purple = "#e0b48b","#b98483","#4f293d"
        def star(x,y,r):
            points=[]
            for i in range(16):
                a=i*math.pi/8
                t=r if i%2==0 else r*.52
                points.append(f"{x+t*math.cos(a):.1f} {y+t*math.sin(a):.1f}")
            mark=path("M"+"L".join(points)+"Z",tan,2.2,.77,purple)
            mark+=path(f"M{x-r*.32} {y}l{r*.32} {-r*.32} {r*.32} {r*.32} {-r*.32} {r*.32}Z",rose,1.6,.88)
            return mark+circle(x,y,2,tan,.94)
        strip = ""
        for x in [250,323,396,469,542,615,688]:
            strip += path(f"M{x} 172l18-18 18 18 18-18 18 18",rose,2.6,.54)
            strip += path(f"M{x} 184l18-18 18 18 18-18 18 18",tan,2.1,.54)
            strip += path(f"M{x+13} 191l5 5 5-5m26 0 5 5 5-5",rose,1.95,.55)
        strip += ''.join(star(x,y,r) for x,y,r in [(359,147,26),(432,139,16),(505,142,22),(578,136,16),(651,147,26),(394,206,10),(543,204,10)])
        return strip + placed(strip,960,640,180,1,.87)

    return {"olive":olive, "slate":slate, "emerald":emerald,
            "walnut":walnut, "caspian":caspian, "claret":claret}[name]()

for name, (title, light, middle, deep, x, y, seed, opacity) in FINISHES.items():
    # Edge-to-edge crops of one material, not a framed board or separate mockups.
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
