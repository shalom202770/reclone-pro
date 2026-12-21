#!/usr/bin/env python3
"""
Build every logo / icon file from the two source images in resources/logo-source/:
  mark-original.jpg     – the "R with arrows" symbol (the app icon)
  wordmark-original.jpg – the symbol with "RECLONE PRO" under it (README header)

Outputs
  resources/logo-source/mark.png       transparent black symbol, cropped (master, 2048px)
  resources/logo-source/wordmark.png   transparent black wordmark, cropped (master)
  resources/icon.png                   1024x1024 app icon: white rounded square on the macOS icon grid
  resources/icon.iconset/ + icon.icns  macOS
  resources/icon.ico                   Windows (16–256)
  src/assets/logo-mark.png             in-app symbol (transparent, used as a CSS mask so it follows the theme)
  docs/assets/logo-light.png           README, light GitHub theme (black on transparent)
  docs/assets/logo-dark.png            README, dark GitHub theme (white on transparent)

Run from the repo root:  python3 scripts/gen-logo-icons.py
"""
import shutil
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "resources" / "logo-source"
RES = ROOT / "resources"


def to_alpha(path: Path, pad_ratio: float) -> Image.Image:
    """White-background JPEG -> black ink on transparent, cropped to the ink with an even margin."""
    lum = np.asarray(Image.open(path).convert("L")).astype(np.float32)
    # 235+ is paper (kills JPEG noise), 25- is full ink; in between keeps the anti-aliased edge
    alpha = np.clip((235.0 - lum) / (235.0 - 25.0), 0, 1)
    ys, xs = np.where(alpha > 0.5)
    x0, y0, x1, y1 = xs.min(), ys.min(), xs.max() + 1, ys.max() + 1
    side = max(x1 - x0, y1 - y0)
    pad = int(side * pad_ratio)
    rgba = np.zeros((*alpha.shape, 4), dtype=np.uint8)
    rgba[..., 3] = (alpha * 255).round().astype(np.uint8)
    img = Image.fromarray(rgba, "RGBA").crop((x0, y0, x1, y1))
    w, h = img.size
    canvas = Image.new("RGBA", (w + 2 * pad, h + 2 * pad), (0, 0, 0, 0))
    canvas.paste(img, (pad, pad))
    return canvas


def recolor(img: Image.Image, rgb) -> Image.Image:
    out = Image.new("RGBA", img.size, (*rgb, 0))
    out.putalpha(img.getchannel("A"))
    solid = Image.new("RGBA", img.size, (*rgb, 255))
    solid.putalpha(img.getchannel("A"))
    return solid


def square(img: Image.Image) -> Image.Image:
    w, h = img.size
    s = max(w, h)
    c = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    c.paste(img, ((s - w) // 2, (s - h) // 2))
    return c


# ---- masters -------------------------------------------------------------------------
mark = square(to_alpha(SRC / "mark-original.jpg", 0.0))
mark_master = mark.resize((2048, 2048), Image.LANCZOS)
mark_master.save(SRC / "mark.png")
wordmark = to_alpha(SRC / "wordmark-original.jpg", 0.04)
wordmark.save(SRC / "wordmark.png")
print("✅ masters")

# ---- app icon: macOS grid (824px rounded square inside 1024, radius ~185, soft shadow) ---
S = 1024
SQ = 824
OFF = (S - SQ) // 2
RADIUS = 185
icon = Image.new("RGBA", (S, S), (0, 0, 0, 0))
# soft drop shadow so the white tile also reads on a light Dock
shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(shadow).rounded_rectangle((OFF, OFF + 12, OFF + SQ, OFF + SQ + 12), RADIUS, fill=(0, 0, 0, 70))
icon = Image.alpha_composite(icon, shadow.filter(ImageFilter.GaussianBlur(18)))
tile = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(tile)
d.rounded_rectangle((OFF, OFF, OFF + SQ, OFF + SQ), RADIUS, fill=(255, 255, 255, 255))
# hairline edge: crisp on dark Docks, separates the tile from white windows
d.rounded_rectangle((OFF, OFF, OFF + SQ, OFF + SQ), RADIUS, outline=(0, 0, 0, 28), width=3)
icon = Image.alpha_composite(icon, tile)
GLYPH = int(SQ * 0.66)
glyph = recolor(mark_master, (17, 18, 22)).resize((GLYPH, GLYPH), Image.LANCZOS)
gx = (S - GLYPH) // 2
icon.alpha_composite(glyph, (gx, gx))
icon.save(RES / "icon.png")
print("✅ icon.png")

iconset = RES / "icon.iconset"
shutil.rmtree(iconset, ignore_errors=True)
iconset.mkdir()
for base in (16, 32, 128, 256, 512):
    for scale in (1, 2):
        px = base * scale
        name = f"icon_{base}x{base}{'@2x' if scale == 2 else ''}.png"
        icon.resize((px, px), Image.LANCZOS).save(iconset / name)
r = subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(RES / "icon.icns")], capture_output=True, text=True)
print("✅ icon.icns" if r.returncode == 0 else f"❌ icns: {r.stderr}")

# Windows: no macOS grid margin needed at small sizes, so the tile fills more of the square there
ico_sizes = [16, 24, 32, 48, 64, 128, 256]
icon.save(RES / "icon.ico", format="ICO", sizes=[(s, s) for s in ico_sizes])
print("✅ icon.ico")

# ---- in-app symbol (black on transparent; tinted by CSS mask) ----------------------
(ROOT / "src" / "assets").mkdir(parents=True, exist_ok=True)
mark_master.resize((256, 256), Image.LANCZOS).save(ROOT / "src" / "assets" / "logo-mark.png", optimize=True)
print("✅ src/assets/logo-mark.png")

# ---- README ---------------------------------------------------------------------------
docs = ROOT / "docs" / "assets"
docs.mkdir(parents=True, exist_ok=True)
w = 900
h = round(wordmark.height * w / wordmark.width)
wm = wordmark.resize((w, h), Image.LANCZOS)
recolor(wm, (17, 18, 22)).save(docs / "logo-light.png", optimize=True)
recolor(wm, (240, 240, 242)).save(docs / "logo-dark.png", optimize=True)
print("✅ docs/assets/logo-light.png, logo-dark.png")
