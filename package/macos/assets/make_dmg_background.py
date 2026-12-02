"""Draws the .dmg window background (dmg-background.png and dmg-background@2x.png).

The committed PNGs are what the build uses; rerun this only to change the design:
    python package/macos/assets/make_dmg_background.py   (needs Pillow, macOS system fonts)

Layout matches build_app.sh: a 660x420 window, the app icon centred at (170, 200) and the
Applications link at (490, 200).
"""
import os

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
W, H = 660, 420
APP_X, APPS_X, ICON_Y = 170, 490, 200
ORANGE_LIGHT, ORANGE, NAVY = (248, 163, 97), (244, 111, 27), (35, 31, 32)
FONT = "/System/Library/Fonts/SFNS.ttf"


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def draw(scale):
    w, h = W * scale, H * scale
    # Soft vertical gradient: white to a faint warm grey.
    bg = Image.new("RGB", (w, h))
    px = bg.load()
    for y in range(h):
        c = lerp((255, 255, 255), (246, 244, 242), y / (h - 1))
        for x in range(w):
            px[x, y] = c

    # Arrow from the app towards Applications, in the PsyNeuLink logo's orange.
    mask = Image.new("L", (w, h), 0)
    d = ImageDraw.Draw(mask)
    y = ICON_Y * scale
    x0, x1 = (APP_X + 88) * scale, (APPS_X - 92) * scale
    shaft = 7 * scale
    head_len, head_w = 26 * scale, 22 * scale
    d.rounded_rectangle([x0, y - shaft, x1 - head_len + 4 * scale, y + shaft], radius=shaft, fill=255)
    d.polygon([(x1 - head_len, y - head_w), (x1, y), (x1 - head_len, y + head_w)], fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(0.6 * scale))
    grad = Image.new("RGB", (w, h))
    gp = grad.load()
    for x in range(w):
        c = lerp(ORANGE_LIGHT, ORANGE, min(max((x - x0) / (x1 - x0), 0), 1))
        for yy in range(h):
            gp[x, yy] = c
    bg.paste(grad, (0, 0), mask)

    # Instruction text.
    d = ImageDraw.Draw(bg)
    title = ImageFont.truetype(FONT, 22 * scale)
    sub = ImageFont.truetype(FONT, 14 * scale)
    for text, font, ty, colour in (
        ("Drag PsyNeuLink Viewer into Applications", title, 52, NAVY),
        ("Then open it from your Applications folder or Launchpad.", sub, 340, (110, 104, 100)),
    ):
        tw = d.textlength(text, font=font)
        d.text(((w - tw) / 2, ty * scale), text, font=font, fill=colour)
    return bg


draw(1).save(os.path.join(HERE, "dmg-background.png"))
draw(2).save(os.path.join(HERE, "dmg-background@2x.png"))
print("written")
