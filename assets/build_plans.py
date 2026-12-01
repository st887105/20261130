# 車城國小三校區平面示意圖產生器 v1.2（2026-12-01）
# 依 Google 地圖衛星影像描摹，北方朝上。輸出：SVG（向量，Canva 可直接用）＋ 一般 PNG ＋ 高解析 PNG
import subprocess, pathlib, sys

OUT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "out")
OUT.mkdir(parents=True, exist_ok=True)
FONT = "Noto Sans CJK TC, Microsoft JhengHei, PingFang TC, sans-serif"
PX_PER_20M = 72

C = dict(
    bg="#f4f1e6", farm="#e9dfc0", forest="#cfe3c2", road="#d9d9d9", roadline="#ffffff",
    bld="#ffd59a", bld2="#bfe3ff", kg="#ffc4d6", hall="#c9b8ff", special="#d7d7d7",
    track="#e8846b", field="#8fd18b", park="#c7c7c7", tree="#5fae5a", txt="#2b2b2b",
    court="#5b8fd6",
)

def poly(pts, fill, label=None, sub=None, lx=None, ly=None, size=17, dashed=False):
    p = " ".join(f"{x},{y}" for x, y in pts)
    dash = ' stroke-dasharray="7 5"' if dashed else ""
    s = f'<polygon points="{p}" fill="{fill}" stroke="#555" stroke-width="2"{dash}/>'
    if label:
        if lx is None:
            lx = sum(x for x, _ in pts) / len(pts)
            ly = sum(y for _, y in pts) / len(pts)
        s += text(lx, ly, label, size, sub)
    return s

def text(x, y, t, size=17, sub=None, weight=700, color=None):
    color = color or C["txt"]
    halo = 'paint-order="stroke" stroke="#fff" stroke-width="4" stroke-linejoin="round"'
    s = (f'<text x="{x}" y="{y}" font-family="{FONT}" font-size="{size}" font-weight="{weight}" '
         f'text-anchor="middle" dominant-baseline="middle" fill="{color}" {halo}>{t}</text>')
    if sub:
        s += (f'<text x="{x}" y="{y + size * 0.95}" font-family="{FONT}" font-size="{size * 0.66:.0f}" '
              f'text-anchor="middle" dominant-baseline="middle" fill="#555" {halo}>{sub}</text>')
    return s

def track(cx, cy, w, h, rot, label="操場", sub=None):
    r = w / 2
    s = f'<g transform="rotate({rot} {cx} {cy})">'
    s += f'<rect x="{cx - w/2}" y="{cy - h/2}" width="{w}" height="{h}" rx="{r}" fill="{C["track"]}" stroke="#555" stroke-width="2"/>'
    iw, ih = w - 36, h - 36
    s += f'<rect x="{cx - iw/2}" y="{cy - ih/2}" width="{iw}" height="{ih}" rx="{iw/2}" fill="{C["field"]}"/>'
    s += "</g>" + text(cx, cy, label, 20, sub)
    return s

def court(cx, cy, w, h, rot, label="籃球場"):
    # 籃球場：w×h（px），含中線、中圈、兩端罰球圈
    s = f'<g transform="rotate({rot} {cx} {cy})">'
    s += f'<rect x="{cx-w/2}" y="{cy-h/2}" width="{w}" height="{h}" fill="{C["court"]}" stroke="#555" stroke-width="2"/>'
    s += f'<rect x="{cx-w/2+4}" y="{cy-h/2+4}" width="{w-8}" height="{h-8}" fill="none" stroke="#fff" stroke-width="1.5"/>'
    s += f'<line x1="{cx}" y1="{cy-h/2+4}" x2="{cx}" y2="{cy+h/2-4}" stroke="#fff" stroke-width="1.5"/>'
    s += f'<circle cx="{cx}" cy="{cy}" r="{h*0.16:.1f}" fill="none" stroke="#fff" stroke-width="1.5"/>'
    for sx in (-1, 1):
        ex = cx + sx * (w/2 - 4)
        s += f'<path d="M{ex},{cy-h*0.3:.1f} A{h*0.3:.1f},{h*0.3:.1f} 0 0 {1 if sx<0 else 0} {ex},{cy+h*0.3:.1f}" fill="none" stroke="#fff" stroke-width="1.5"/>'
    s += "</g>" + text(cx, cy, label, 14)
    return s

def road(pts, width=34, name=None, nx=None, ny=None, rot=0):
    p = " ".join(f"{x},{y}" for x, y in pts)
    s = (f'<polyline points="{p}" fill="none" stroke="{C["road"]}" stroke-width="{width}" stroke-linejoin="round" stroke-linecap="butt"/>'
         f'<polyline points="{p}" fill="none" stroke="{C["roadline"]}" stroke-width="2" stroke-dasharray="12 10"/>')
    if name:
        s += f'<g transform="rotate({rot} {nx} {ny})">{text(nx, ny, name, 15, weight=500)}</g>'
    return s

def trees(pts, r=13):
    return "".join(f'<circle cx="{x}" cy="{y}" r="{r}" fill="{C["tree"]}" opacity=".85"/>' for x, y in pts)

def marker(x, y, label, color="#e53935", icon="★"):
    return (f'<circle cx="{x}" cy="{y}" r="15" fill="{color}" stroke="#fff" stroke-width="3"/>'
            f'<text x="{x}" y="{y + 1}" font-family="{FONT}" font-size="16" text-anchor="middle" dominant-baseline="middle" fill="#fff">{icon}</text>'
            + text(x, y + 28, label, 13, weight=700, color=color))

def frame(vb, title, body, note, compass=None):
    x0, y0, w, h = vb
    head = 70
    H = h + head + 40
    s = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x0} {y0 - head} {w} {H}" width="{w}" height="{H}">'
         f'<rect x="{x0}" y="{y0 - head}" width="{w}" height="{H}" fill="#fff"/>'
         f'<rect x="{x0}" y="{y0}" width="{w}" height="{h}" fill="{C["bg"]}"/>')
    s += f'<g clip-path="url(#clip)"><clipPath id="clip"><rect x="{x0}" y="{y0}" width="{w}" height="{h}"/></clipPath>{body}</g>'
    s += f'<rect x="{x0}" y="{y0}" width="{w}" height="{h}" fill="none" stroke="#333" stroke-width="3"/>'
    s += text(x0 + w / 2, y0 - head / 2, title, 30, weight=900)
    nx, ny = compass or (x0 + w - 55, y0 + 60)
    s += (f'<circle cx="{nx}" cy="{ny}" r="32" fill="#fff" stroke="#333" stroke-width="2"/>'
          f'<polygon points="{nx},{ny-27} {nx-10},{ny+5} {nx},{ny} {nx+10},{ny+5}" fill="#e53935"/>'
          f'<polygon points="{nx},{ny+27} {nx-10},{ny+5} {nx},{ny} {nx+10},{ny+5}" fill="#999"/>'
          + text(nx, ny - 43, "北", 15))
    bx, by = x0 + 20, y0 + h - 25
    s += (f'<rect x="{bx-8}" y="{by-22}" width="{PX_PER_20M*2+40}" height="36" fill="#fff" opacity=".85" rx="6"/>'
          f'<rect x="{bx}" y="{by}" width="{PX_PER_20M}" height="7" fill="#333"/>'
          f'<rect x="{bx+PX_PER_20M}" y="{by}" width="{PX_PER_20M}" height="7" fill="#fff" stroke="#333"/>'
          + text(bx, by - 10, "0", 12, weight=500) + text(bx + PX_PER_20M, by - 10, "20", 12, weight=500)
          + text(bx + PX_PER_20M * 2 + 14, by - 10, "40 公尺", 12, weight=500))
    s += text(x0 + w / 2, y0 + h + 20, note, 13, weight=400, color="#666")
    return s + "</svg>"

NOTE = "依 Google 地圖衛星影像描摹之示意圖，比例約略；標「待確認」處請依現場修正"

# ---------------- 本校 ----------------
main_body = "".join([
    f'<rect x="530" y="0" width="640" height="110" fill="{C["farm"]}"/>',
    f'<rect x="1300" y="0" width="200" height="654" fill="{C["farm"]}"/>',
    road([(408, -10), (408, 670)], 70, "屏鵝公路（台26線）", 395, 300, -90),
    road([(440, 455), (700, 468), (980, 670)], 30, "仁愛路", 650, 466),
    poly([(455, 300), (602, 300), (602, 402), (455, 402)], C["park"], "停車場", lx=528, ly=335),
    f'<rect x="458" y="405" width="142" height="45" fill="{C["field"]}" opacity=".7"/>',
    f'<circle cx="545" cy="412" r="15" fill="#fff" stroke="#555" stroke-width="2"/>',
    trees([(470, 420), (590, 430), (685, 330), (720, 375), (745, 280), (700, 395), (870, 300), (870, 440),
           (520, 250), (565, 265)]),
    poly([(572, 168), (772, 158), (776, 205), (728, 210), (726, 285), (662, 282), (650, 215), (585, 212)],
         C["bld"], "行政教學大樓", lx=700, ly=184, size=16),
    "".join(text(694, 224 + i * 15, t, 11, weight=500) for i, t in enumerate(["辦公室", "校長室", "會議室", "各班教室", "自然教室"])),
    # 附設幼兒園：教學大樓最北端
    poly([(780, 178), (830, 172), (836, 238), (786, 243)], C["kg"]),
    text(808, 200, "附設", 12) + text(808, 217, "幼兒園", 12),
    poly([(786, 243), (836, 238), (850, 410), (800, 412)], C["bld2"]),
    text(818, 272, "教學大樓", 15) + text(818, 297, "電腦教室", 11, weight=500)
    + text(818, 314, "圖書室", 11, weight=500) + text(818, 331, "希望班", 11, weight=500)
    + text(818, 348, "儲藏室", 11, weight=500),
    poly([(722, 425), (850, 410), (855, 495), (728, 505)], C["hall"], "活動中心"),
    poly([(858, 378), (885, 376), (887, 404), (860, 406)], C["special"]),
    text(872, 420, "司令台", 12),
    track(988, 385, 190, 380, -7, "操場", "第一集合點"),
    poly([(903, 125), (1105, 115), (1112, 180), (910, 190)], C["special"], "風雨棚架", "（用途待確認）", dashed=True, size=15),
    poly([(1160, 25), (1260, 15), (1287, 270), (1185, 278)], C["special"], "半戶外球場", "（依學生地圖推測）", size=15),
    trees([(1130, 140), (1200, 320), (1240, 400), (1150, 470), (1120, 560), (1270, 540), (900, 610), (860, 560)], 15),
    marker(468, 345, "校門", "#1e88e5", "門"),
    marker(650, 365, "最終避難集合點（待確認）", "#e53935", "★"),
])
main_svg = frame((340, 0, 960, 654), "車城國小（本校）校園平面圖", main_body, NOTE, compass=(1110, 75))

# ---------------- 溫泉分校 ----------------
wq_body = "".join([
    f'<path d="M600,0 L860,0 L880,140 L780,250 L690,380 L640,654 L600,654 Z" fill="{C["forest"]}"/>',
    road([(945, 60), (1060, 230), (1180, 420), (1300, 640)], 34, "文明路", 1090, 300, 58),
    road([(1175, 350), (1050, 485), (915, 654)], 30, "文化路", 1085, 445, -48),
    poly([(905, 150), (1025, 240), (995, 285), (885, 192)], C["bld2"], "屏東教育創新基地", lx=955, ly=218, size=14),
    poly([(800, 300), (825, 265), (860, 245), (900, 285), (855, 335), (770, 435), (718, 400)], C["bld"], "教學大樓", lx=815, ly=330, size=16),
    court(700, 520, 96, 52, 90),
    poly([(725, 420), (760, 420), (760, 458), (725, 458)], C["special"]),
    trees([(905, 315), (930, 330), (790, 455), (805, 480), (760, 580), (820, 600)]),
    track(918, 438, 150, 280, 60, "操場", "第一集合點"),
    marker(760, 505, "出入口", "#1e88e5", "門"),
])
wq_svg = frame((600, 0, 700, 654), "車城國小溫泉分校 校園平面圖", wq_body, NOTE)

# ---------------- 射寮分校 ----------------
sl_body = "".join([
    f'<rect x="1040" y="0" width="80" height="654" fill="{C["forest"]}"/>',
    f'<path d="M560,0 L600,0 L600,654 L560,654 Z" fill="{C["forest"]}"/>',
    road([(560, 60), (620, 90), (628, 300), (650, 500), (665, 670)], 26, "道路", 615, 380, -86),
    poly([(722, 165), (945, 118), (955, 165), (732, 212)], C["bld"], "主教學大樓", lx=835, ly=165),
    poly([(860, 180), (905, 172), (908, 205), (862, 210)], C["special"]),
    poly([(955, 148), (995, 140), (1015, 265), (972, 275)], C["kg"]),
    f'<g transform="rotate(80 985 208)">{text(985, 208, "車城鄉立幼兒園", 13)}</g>',
    poly([(680, 420), (775, 402), (808, 525), (712, 545)], C["hall"], "活動中心", "（方格屋頂，待確認）", size=15),
    poly([(725, 555), (790, 548), (793, 578), (728, 585)], C["special"]),
    poly([(985, 322), (1030, 318), (1037, 428), (992, 432)], C["special"], "儲藏室", size=12),
    trees([(730, 300), (745, 340), (720, 380), (790, 205), (825, 210), (930, 215), (900, 570), (960, 570), (1000, 500)], 14),
    track(893, 410, 195, 355, -8, "操場", "第一集合點"),
    marker(626, 165, "出入口", "#1e88e5", "門"),
])
sl_svg = frame((560, 0, 540, 654), "車城國小射寮分校 校園平面圖", sl_body, NOTE)

for name, svg in [("plan_main", main_svg), ("plan_wenquan", wq_svg), ("plan_sheliao", sl_svg)]:
    f = OUT / f"{name}.svg"
    f.write_text(svg, encoding="utf-8")
    subprocess.run(["rsvg-convert", "-z", "2", "-o", str(OUT / f"{name}.png"), str(f)], check=True)      # 網頁顯示用
    subprocess.run(["rsvg-convert", "-z", "5", "-o", str(OUT / f"{name}_hd.png"), str(f)], check=True)   # Canva 用高解析
    print("ok", name)
