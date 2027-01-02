"""Renders the app icon, an iced cinnamon roll seen from an isometric angle.

    python scripts/icon.py

rewrites the files in src-tauri/icons, and the landing page's favicon, touch
icon and the roll in its footer. Needs numpy and Pillow, and npm install.
"""
import shutil
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ELEVATION = np.arcsin(0.62)
SIN, COS = np.sin(ELEVATION), np.cos(ELEVATION)
rgb = lambda h: np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)]) / 255


class Roll:
    """Units: the roll's outside radius is 1"""

    def __init__(self, turns=2.4, gap=0.07, dough=0.29, height=0.62, rise=0.42, soft=0.135, end=0.62, groove=0.12):
        self.turns, self.gap, self.dough, self.height, self.rise, self.soft, self.groove = turns, gap, dough, height, rise, soft, groove
        self.pitch = dough + gap
        self.r1 = 1 - dough / 2
        self.r0 = self.r1 - turns * self.pitch
        self.start = end * np.pi - turns * 2 * np.pi

    def centre_distance(self, x, y, lo, hi, offset):
        """Distance to the spiral between turns lo and hi, shifted outwards by offset"""
        r = np.hypot(x, y)
        t = ((np.arctan2(y, x) - self.start) / (2 * np.pi)) % 1
        k = np.round((r - offset - self.r0) / self.pitch - t)
        best = np.full_like(r, 9.0)
        for dk in (-1, 0, 1):
            turn = t + k + dk
            d = np.abs(r - offset - self.r0 - self.pitch * turn)
            best = np.minimum(best, np.where((turn >= lo) & (turn <= hi), d, 9.0))
        for turn in (lo, hi):
            a, rr = self.start + turn * 2 * np.pi, self.r0 + self.pitch * turn + offset
            best = np.minimum(best, np.hypot(x - rr * np.cos(a), y - rr * np.sin(a)))
        return best

    def top(self, x, y):
        return self.height + self.rise * (1 - np.hypot(x, y) / self.r1)

    def parts(self, p):
        x, y, z = p
        top = self.top(x, y)

        def slab(d, half, top, soft):
            qx, qz = d - half + soft, z - top + soft
            return np.hypot(np.maximum(qx, 0), np.maximum(qz, 0)) + np.minimum(np.maximum(qx, qz), 0) - soft

        dough = slab(self.centre_distance(x, y, 0, self.turns, 0), self.dough / 2, top, self.soft)
        filling = slab(self.centre_distance(x, y, 0, self.turns - 1, self.pitch / 2), self.gap / 2 + 0.05, top - self.groove, 0.03)
        return dough, filling

    def field(self, p):
        a, b = self.parts(p)
        k = 0.035
        h = np.clip(0.5 + (b - a) / (2 * k), 0, 1)
        return b * (1 - h) + a * h - k * h * (1 - h)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def cast(roll, sx, up):
    """Follows a ray from each screen position. Returns which ones hit the roll, and where."""
    camera = np.array([0, COS, SIN])[:, None]
    origin = np.stack([sx, -up * SIN, up * COS]) + camera * 3
    t = np.zeros(sx.size)
    hit = np.zeros(sx.size, bool)
    active = np.arange(sx.size)
    for _ in range(110):
        p = origin[:, active] - camera * t[active]
        d = roll.field(p)
        above_ground = p[2] > 0
        done = d < 0.0015
        hit[active[done & above_ground]] = True
        t[active] += np.where(done, 0, d * 0.75)
        active = active[~done & above_ground]
        if not len(active):
            break
    index = np.flatnonzero(hit)
    return index, origin[:, index] - camera * t[index]


def middle(roll):
    """The middle of the roll's outline on screen, sideways and up"""
    sx, up = (grid.ravel() for grid in np.meshgrid(np.linspace(-1.2, 1.2, 400), np.linspace(-1.2, 1.6, 460)))
    index, _ = cast(roll, sx, up)
    return (sx[index].min() + sx[index].max()) / 2, (up[index].min() + up[index].max()) / 2


def render(size, roll, scale, ss=2, square=True):
    """Without the square, the roll and its shadow are on a transparent background"""
    colours = COLOURS
    middle_x, middle_up = middle(roll)
    centre = (0.5 - middle_x * scale, 0.5 + middle_up * scale)
    n = size * ss
    sx, up = np.meshgrid((np.arange(n) + .5) / n, (np.arange(n) + .5) / n)
    sx, up = (sx - centre[0]) / scale, (centre[1] - up) / scale
    idx, p = cast(roll, sx.ravel(), up.ravel())
    e = 0.012
    normal = np.stack([roll.field(p + e * np.eye(3)[:, i:i + 1]) - roll.field(p - e * np.eye(3)[:, i:i + 1]) for i in range(3)])
    normal /= np.linalg.norm(normal, axis=0) + 1e-9
    light = np.array([-0.5, 0.35, 0.8]); light /= np.linalg.norm(light)
    diffuse = np.clip((light @ normal + 0.45) / 1.45, 0, 1)
    ao = sum(np.clip(s - roll.field(p + normal * s), 0, None) / s * w for s, w in ((.05, .3), (.12, .35), (.25, .35)))
    ao = 1 - 0.6 * np.clip(ao, 0, 1)

    dough, filling = roll.parts(p)
    up_facing = smooth(0.25, 0.95, normal[2])
    top = roll.top(p[0], p[1])
    crust = colours["side"][:, None] * (1 - up_facing) + colours["top"][:, None] * up_facing
    # Icing covers the top and runs a little way down the outside
    angle = np.arctan2(p[1], p[0])
    outer = smooth(0.7, 0.95, np.hypot(p[0], p[1]))
    run = 0.26 + outer * (0.02 + 0.11 * np.sin(angle * 5 + 0.6) + 0.05 * np.sin(angle * 8 + 2))
    icing = smooth(-0.02, 0.02, p[2] - (top - run))
    crust = crust * (1 - icing) + colours["glaze"][:, None] * icing
    m = smooth(-0.012, 0.012, dough - filling)
    base = crust * (1 - m) + colours["cinnamon"][:, None] * m
    lit = (0.62 + 0.45 * diffuse) * ao
    warm = np.stack([lit ** 0.55, lit ** 1.0, lit ** 1.45])
    colour = np.clip(base * warm, 0, 1)

    # The soft square behind, lit from the top left
    yy, xx = np.mgrid[0:n, 0:n] / n
    g = np.clip((xx * .35 + yy * .9), 0, 1)[..., None]
    back = colours["bg1"] * (1 - g) + colours["bg2"] * g
    mask = Image.new("L", (n, n)); ImageDraw.Draw(mask).rounded_rectangle((n * .045, n * .045, n * .955, n * .955), n * .23, fill=255)
    # Shadow on the ground: the roll's footprint, blurred, falling away from the light
    gx, gy = sx, -up / SIN
    footprint = lambda dx, dy, grow: (np.minimum(
        roll.centre_distance(gx - dx, gy - dy, 0, roll.turns, 0) - roll.dough / 2,
        roll.centre_distance(gx - dx, gy - dy, 0, roll.turns - 1, roll.pitch / 2) - roll.gap,
    ) < grow).astype(np.uint8) * 255
    foot = footprint(.12, -.02, .04)
    wide = np.asarray(Image.fromarray(foot).filter(ImageFilter.GaussianBlur(n * .035))) / 255
    near = np.asarray(Image.fromarray(footprint(0, 0, .01)).filter(ImageFilter.GaussianBlur(n * .012))) / 255
    s = (np.clip(wide * .42 + near * .28, 0, 1))[..., None]
    if square:
        out = (back * (1 - s) + colours["shadow"] * s).reshape(-1, 3)
    else:
        out = np.tile(colours["shadow"], (n * n, 1))
        alpha = s.reshape(-1).copy()
        alpha[idx] = 1
        mask = Image.fromarray((alpha.reshape(n, n) * 255).astype(np.uint8))
    out[idx] = colour.T
    out = Image.fromarray((np.clip(out.reshape(n, n, 3), 0, 1) * 255).astype(np.uint8)).convert("RGBA")
    out.putalpha(mask)
    return out.resize((size, size), Image.LANCZOS)


COLOURS = {
    name: rgb(value)
    for name, value in dict(
        top="#ffe3b0", side="#f7b566", cinnamon="#b8622c", glaze="#fffaf0", bg1="#ff8a55", bg2="#f9602a", shadow="#b63c10"
    ).items()
}


def site_icons(large, small, site):
    sizes = [48, 32, 16]
    images = [(large if size > 32 else small).resize((size, size), Image.LANCZOS) for size in sizes]
    images[0].save(site / "favicon.ico", format="ICO", sizes=[(size, size) for size in sizes], append_images=images[1:])
    # iOS rounds the corners itself and makes transparent ones black, so carry
    # the square's gradient out to the edges
    n = large.width
    yy, xx = np.mgrid[0:n, 0:n] / n
    g = np.clip(xx * .35 + yy * .9, 0, 1)[..., None]
    back = Image.fromarray(((COLOURS["bg1"] * (1 - g) + COLOURS["bg2"] * g) * 255).astype(np.uint8)).convert("RGBA")
    back.alpha_composite(large)
    back.convert("RGB").resize((180, 180), Image.LANCZOS).save(site / "media" / "apple-touch-icon.png", optimize=True)


if __name__ == "__main__":
    root = Path(__file__).resolve().parent.parent
    icons = root / "src-tauri" / "icons"
    large = render(1024, Roll(), 0.4)
    # Fewer, wider turns, so the swirl still shows at 32 pixels and under
    small = render(512, Roll(turns=1.75, gap=0.12, dough=0.33, height=0.55, rise=0.35, groove=0.16), 0.425)

    with tempfile.TemporaryDirectory() as folder:
        source = Path(folder) / "icon.png"
        large.save(source)
        subprocess.run(["npx", "tauri", "icon", str(source), "-o", folder], cwd=root, check=True, shell=True, capture_output=True)
        for file in icons.iterdir():
            shutil.copy(Path(folder) / file.name, file)

    sizes = [256, 128, 64, 48, 32, 24, 16]
    images = [(large if size > 32 else small).resize((size, size), Image.LANCZOS) for size in sizes]
    images[0].save(icons / "icon.ico", format="ICO", sizes=[(size, size) for size in sizes], append_images=images[1:])
    images[4].save(icons / "32x32.png")

    site_icons(large, small, root / "site")

    bare = render(512, Roll(), 0.4, square=False)
    bare.crop(bare.getbbox()).resize((320, 282), Image.LANCZOS).save(root / "site" / "media" / "roll.webp", quality=90)
