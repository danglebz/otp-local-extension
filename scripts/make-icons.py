"""Generate the extension's PNG icons (16/32/48/128) — a countdown ring on an indigo tile."""
import os

from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "extension", "icons")
TOP, BOTTOM = (99, 91, 255), (79, 70, 229)


def draw(size: int) -> Image.Image:
    s = size * 8  # supersample, then downscale for smooth edges
    grad = Image.new("RGBA", (s, s))
    gd = ImageDraw.Draw(grad)
    for y in range(s):
        t = y / (s - 1)
        gd.line([(0, y), (s, y)], fill=tuple(int(TOP[i] + (BOTTOM[i] - TOP[i]) * t) for i in range(3)) + (255,))
    mask = Image.new("L", (s, s), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.23), fill=255)
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    img.paste(grad, (0, 0), mask)

    d = ImageDraw.Draw(img)
    cx = cy = s / 2
    r = s * (0.27 if size <= 16 else 0.29)
    w = int(s * (0.13 if size <= 16 else 0.095))
    box = [cx - r, cy - r, cx + r, cy + r]
    d.arc(box, start=0, end=360, fill=(255, 255, 255, 80), width=w)  # track
    d.arc(box, start=-90, end=180, fill=(255, 255, 255, 255), width=w)  # remaining time
    dot = s * (0.075 if size <= 16 else 0.065)
    d.ellipse([cx - dot, cy - dot, cx + dot, cy + dot], fill=(255, 255, 255, 255))
    return img.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for size in (16, 32, 48, 128):
        path = os.path.join(OUT, f"icon-{size}.png")
        draw(size).save(path)
        print("wrote", os.path.normpath(path))
