"""Draws the Review Scout icon (a magnifier with a star) and saves PNGs into ../icons.
Run: python tools/make_icons.py   (needs Pillow)"""
import math
from pathlib import Path
from PIL import Image, ImageDraw

BIG = 1024
BLUE, WHITE, GOLD = (9, 105, 218, 255), (255, 255, 255, 255), (255, 196, 0, 255)

def star(cx, cy, r, inner=0.45):
    pts = []
    for i in range(10):
        a = -math.pi / 2 + i * math.pi / 5
        rr = r if i % 2 == 0 else r * inner
        pts.append((cx + rr * math.cos(a), cy + rr * math.sin(a)))
    return pts

def draw():
    img = Image.new("RGBA", (BIG, BIG), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    s = BIG
    d.rounded_rectangle((0, 0, s - 1, s - 1), radius=int(s * 0.22), fill=BLUE)
    cx, cy, r = s * 0.43, s * 0.42, s * 0.27
    w = int(s * 0.075)
    # handle first so the ring sits on top of it
    d.line((cx + r * 0.72, cy + r * 0.72, s * 0.82, s * 0.81), fill=WHITE, width=int(s * 0.1))
    d.ellipse((s * 0.82 - s * 0.05, s * 0.81 - s * 0.05, s * 0.82 + s * 0.05, s * 0.81 + s * 0.05), fill=WHITE)
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=WHITE)
    d.ellipse((cx - r + w, cy - r + w, cx + r - w, cy + r - w), fill=BLUE)
    d.polygon(star(cx, cy + s * 0.01, r * 0.62), fill=GOLD)
    return img

out = Path(__file__).resolve().parent.parent / "icons"
out.mkdir(exist_ok=True)
big = draw()
for size in (16, 32, 48, 128):
    big.resize((size, size), Image.LANCZOS).save(out / f"icon{size}.png")
print("saved", [p.name for p in sorted(out.glob("*.png"))])
