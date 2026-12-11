"""Draw icon.png: a TV with a play button and the app name, on a blue gradient.

Samsung TV app icons are 512x423. Everything is drawn at 4x and scaled down
for smooth edges. Run: python tools/make_icon.py [name]
"""
import os
import sys

from PIL import Image, ImageDraw, ImageFont

NAME = sys.argv[1] if len(sys.argv) > 1 else "ClaudeTV"
W, H, S = 512, 423, 4
TOP, BOTTOM = (19, 31, 59), (47, 125, 245)  # gradient, top-left to bottom-right
FONTS = ["segoeuib.ttf", "arialbd.ttf", "DejaVuSans-Bold.ttf"]
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def font(size):
    dirs = ["", os.path.join(os.environ.get("WINDIR", "C:/Windows"), "Fonts")]
    for name in FONTS:
        for d in dirs:
            try:
                return ImageFont.truetype(os.path.join(d, name), size)
            except OSError:
                pass
    sys.exit("No bold font found; add one to FONTS")


def gradient(w, h):
    # Diagonal: work out a small one and let resize interpolate it.
    g = Image.new("RGB", (64, 64))
    for y in range(64):
        for x in range(64):
            t = (x + y) / 126
            g.putpixel((x, y), tuple(round(a + (b - a) * t) for a, b in zip(TOP, BOTTOM)))
    return g.resize((w, h), Image.BILINEAR)


def main():
    img = gradient(W * S, H * S)
    d = ImageDraw.Draw(img)
    s = lambda *v: [round(n * S) for n in v]

    d.rectangle(s(100, 74, 412.5, 276.5), outline="white", width=13 * S)  # screen
    d.rectangle(s(207, 294, 305.5, 306.5), fill="white")                  # stand
    d.polygon(s(226, 126, 226, 224.5, 304.5, 175), fill="white")          # play

    # Name: capitals about 50 px tall, centred, shrunk if it would not fit.
    size = 70 * S
    while True:
        f = font(size)
        l, t, r, b = d.textbbox((0, 0), NAME, font=f)
        if r - l <= 440 * S:
            break
        size -= S
    cap = d.textbbox((0, 0), "H", font=f)
    x = (W * S - (r - l)) / 2 - l
    y = 370.5 * S - (cap[1] + cap[3]) / 2
    d.text((x, y), NAME, font=f, fill="white")

    out = os.path.join(ROOT, "icon.png")
    img.resize((W, H), Image.LANCZOS).save(out, optimize=True)
    print("wrote", out)


if __name__ == "__main__":
    main()
