"""Builds PsyNeuLinkViewer.icns from the official PsyNeuLink logo (no text).

The committed .icns is what the build uses; rerun this only to change the icon:
    python package/macos/assets/make_icon.py <PsyNeuLink_logo_no_text.svg> [stroke]
Needs Pillow, rsvg-convert (librsvg) and macOS's iconutil.

The logo comes from PrincetonUniversity/PsyNeuLink, docs/source/_static/PsyNeuLink_logo_no_text.svg.
Its swirls are thin, so for a small app icon each shape gets an outline in its own colour (making
the lines heavier) and the light grey ring is darkened. It is placed on a white rounded tile, the
usual macOS app icon shape.
"""
import os
import re
import subprocess
import sys
import tempfile

from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
GREYS = {"#c8c7c7": "#9b9a9a", "#bdbcbc": "#908f8f"}   # light grey ring -> darker grey
SKIP = {"#ffffff"}                                      # leave the white highlight alone


def heavier_svg(svg, stroke):
    # The logo's clip paths would slice the thickened shapes off flat, so drop them.
    svg = re.sub(r'\s*clip-path="[^"]*"', "", svg)

    def fix(match):
        style = match.group(1)
        line = re.search(r"fill:none;stroke:(#[0-9a-fA-F]{6});stroke-width:([0-9.]+)", style)
        if line and float(line.group(2)) >= 10:
            # A swirl drawn as a thick line rather than a filled shape: widen it by the same amount.
            return 'style="%s"' % style.replace(
                f"stroke-width:{line.group(2)}", f"stroke-width:{float(line.group(2)) + 2 * stroke}")
        fill = re.search(r"fill:(#[0-9a-fA-F]{6})", style)
        if not fill or "stroke:none" not in style or fill.group(1).lower() in SKIP:
            return match.group(0)
        colour = GREYS.get(fill.group(1).lower(), fill.group(1))
        style = style.replace(fill.group(1), colour).replace(
            "stroke:none", f"stroke:{colour};stroke-width:{stroke};stroke-linejoin:round")
        return f'style="{style}"'
    return re.sub(r'style="([^"]*)"', fix, svg)


def render(svg_text, width, out_png):
    with tempfile.NamedTemporaryFile("w", suffix=".svg", delete=False) as f:
        f.write(svg_text)
    subprocess.run(["rsvg-convert", "-w", str(width), f.name, "-o", out_png], check=True)
    os.unlink(f.name)


def icon_image(logo_png):
    logo = Image.open(logo_png).convert("RGBA")
    logo = logo.crop(logo.getbbox())
    size, tile, radius = 1024, 824, 185          # Apple's macOS icon grid
    pad = (size - tile) // 2
    icon = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    shadow = Image.new("L", (size, size), 0)
    ImageDraw.Draw(shadow).rounded_rectangle([pad, pad + 10, pad + tile, pad + tile + 10], radius=radius, fill=90)
    icon.paste((0, 0, 0, 255), (0, 0), shadow.filter(ImageFilter.GaussianBlur(14)))
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle([pad, pad, pad + tile, pad + tile], radius=radius, fill=255)
    icon.paste((255, 255, 255, 255), (0, 0), mask)
    w = int(tile * 0.84)
    h = int(logo.height * w / logo.width)
    icon.alpha_composite(logo.resize((w, h), Image.LANCZOS), ((size - w) // 2, (size - h) // 2 + 8))
    return icon


def main(svg_path, stroke):
    with tempfile.TemporaryDirectory() as tmp:
        png = os.path.join(tmp, "logo.png")
        render(heavier_svg(open(svg_path).read(), stroke), 1600, png)
        icon = icon_image(png)
        iconset = os.path.join(tmp, "PsyNeuLinkViewer.iconset")
        os.makedirs(iconset)
        for s in (16, 32, 128, 256, 512):
            for scale in (1, 2):
                name = f"icon_{s}x{s}" + ("@2x" if scale == 2 else "") + ".png"
                icon.resize((s * scale, s * scale), Image.LANCZOS).save(os.path.join(iconset, name))
        icon.save(os.path.join(HERE, "icon-1024.png"))
        subprocess.run(["iconutil", "-c", "icns", "-o", os.path.join(HERE, "PsyNeuLinkViewer.icns"), iconset],
                       check=True)
    print("written PsyNeuLinkViewer.icns and icon-1024.png")


if __name__ == "__main__":
    main(sys.argv[1], float(sys.argv[2]) if len(sys.argv) > 2 else 7)
