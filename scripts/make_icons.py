#!/usr/bin/env python3
"""Generate SecureForge icons. Copyright (c) A.R.J. All rights reserved.
Flat 2D vault-door wheel fused into a shield, keyhole hub;, no white or off-white, transparent outside the
brand frame, glossy black only inside the frame, artwork inside safe zone."""
import math, os
from PIL import Image, ImageChops, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = 1024
BLACK_TOP = (38, 38, 48, 255)
BLACK_BOT = (8, 8, 12, 255)
GOLD = (212, 175, 55, 255)
GOLD_LIGHT = (246, 211, 101, 255)
GOLD_DARK = (146, 110, 24, 255)
RED = (217, 4, 41, 255)
RED_DARK = (138, 2, 26, 255)

def lerp(a, b, t): return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(4))

def shield_points(cx, peak_y, corner_y, half_w, tip_y):
    """Shield with an arched vault-door top, sampled from quadratic/cubic Beziers."""
    pts = []
    # Arched top: left corner -> peak -> right corner.
    ctrl_y = 2 * peak_y - corner_y
    for i in range(25):
        t = i / 24
        x = (1-t)**2 * (cx-half_w) + 2*(1-t)*t * cx + t*t * (cx+half_w)
        y = (1-t)**2 * corner_y + 2*(1-t)*t * ctrl_y + t*t * corner_y
        pts.append((x, y))
    # Right flank: cubic down to the tip.
    p0 = (cx+half_w, corner_y)
    p1 = (cx+half_w, corner_y + (tip_y-corner_y) * 0.45)
    p2 = (cx+half_w*0.62, tip_y - (tip_y-corner_y) * 0.28)
    p3 = (cx, tip_y)
    right = []
    for i in range(1, 33):
        t = i / 32
        right.append(tuple(
            (1-t)**3*p0[j] + 3*(1-t)**2*t*p1[j] + 3*(1-t)*t*t*p2[j] + t**3*p3[j]
            for j in (0, 1)))
    pts += right
    pts += [(2*cx - x, y) for x, y in reversed(right[:-1])]
    return pts

def draw_icon(size=S):
    # Supersample 2x for smooth flat edges, then downscale.
    SS = 2
    img = Image.new("RGBA", (size*SS, size*SS), (0, 0, 0, 0))
    u = size * SS / 1024.0
    W = size * SS
    # Brand frame: rounded square inset ~10.5% so even its corners stay
    # inside a full-canvas circle mask (farthest frame point ~0.481 of
    # canvas width from center, vs 0.5 circle radius) and inside squircle
    # and rounded-square masks. Glossy black only inside it, transparent
    # outside; the complete frame is never cropped by a launcher mask.
    m = 108 * u
    frame = [m, m, W - m, W - m]
    radius = 190 * u
    grad = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grad)
    for y in range(W):
        gd.line([(0, y), (W, y)], fill=lerp(BLACK_TOP, BLACK_BOT, y / W))
    mask = Image.new("L", (W, W), 0)
    ImageDraw.Draw(mask).rounded_rectangle(frame, radius=radius, fill=255)
    img.paste(grad, (0, 0), mask)
    d = ImageDraw.Draw(img, "RGBA")
    # Gold frame border + thin red inner line (FORGE: black, gold, red accent).
    d.rounded_rectangle(frame, radius=radius, outline=GOLD, width=max(2, int(14*u)))
    inset = 26*u
    d.rounded_rectangle([m+inset, m+inset, W-m-inset, W-m-inset],
                        radius=radius-inset, outline=(217, 4, 41, 200), width=max(1, int(5*u)))
    cx = W / 2
    # Shield body with arched vault-door top: gold gradient rim.
    outer = shield_points(cx, 200*u, 244*u, 260*u, 812*u)
    shield_mask = Image.new("L", (W, W), 0)
    ImageDraw.Draw(shield_mask).polygon(outer, fill=255)
    sgrad = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    sg = ImageDraw.Draw(sgrad)
    for y in range(W):
        t = max(0.0, min(1.0, (y - 200*u) / (612*u)))
        sg.line([(0, y), (W, y)], fill=lerp(GOLD_LIGHT, GOLD_DARK, t))
    img.paste(sgrad, (0, 0), shield_mask)
    d = ImageDraw.Draw(img, "RGBA")
    # Inner shield panel: glossy black.
    inner = shield_points(cx, 254*u, 292*u, 212*u, 756*u)
    d.polygon(inner, fill=(12, 12, 18, 255))
    # Vault door inside the shield: dial disc, tick marks, three-spoke wheel.
    vx, vy = cx, 470*u
    d.ellipse([vx-138*u, vy-138*u, vx+138*u, vy+138*u], fill=(20, 20, 30, 255))
    for k in range(12):  # dial ticks, offset so spokes never cross them
        a = math.radians(15 + 30 * k)
        d.line([(vx + 118*u*math.cos(a), vy + 118*u*math.sin(a)),
                (vx + 132*u*math.cos(a), vy + 132*u*math.sin(a))],
               fill=GOLD, width=max(1, int(8*u)))
    for deg in (90, 210, 330):  # spokes; downward spoke aligns with shield tip
        a = math.radians(deg)
        end = (vx + 138*u*math.cos(a), vy + 138*u*math.sin(a))
        d.line([(vx, vy), end], fill=GOLD_DARK, width=int(46*u))
        d.ellipse([end[0]-23*u, end[1]-23*u, end[0]+23*u, end[1]+23*u], fill=GOLD_DARK)
        d.line([(vx, vy), end], fill=GOLD_LIGHT, width=int(38*u))
        d.ellipse([end[0]-19*u, end[1]-19*u, end[0]+19*u, end[1]+19*u], fill=GOLD_LIGHT)
    # Vault ring with eight red locking-bolt studs.
    d.ellipse([vx-193*u, vy-193*u, vx+193*u, vy+193*u], outline=GOLD_DARK, width=int(58*u))
    d.ellipse([vx-187*u, vy-187*u, vx+187*u, vy+187*u], outline=GOLD, width=int(46*u))
    for k in range(8):
        a = math.radians(22.5 + 45 * k)
        bx, by = vx + 164*u*math.cos(a), vy + 164*u*math.sin(a)
        d.ellipse([bx-21*u, by-21*u, bx+21*u, by+21*u], fill=RED, outline=GOLD_DARK,
                  width=max(1, int(5*u)))
    # Red hub pierced by a gold keyhole: the memorable center mark.
    d.ellipse([vx-70*u, vy-70*u, vx+70*u, vy+70*u], fill=RED, outline=GOLD_LIGHT,
              width=int(9*u))
    d.ellipse([vx-25*u, vy-43*u, vx+25*u, vy+7*u], fill=GOLD_LIGHT)
    d.polygon([(vx-16*u, vy-4*u), (vx+16*u, vy-4*u),
               (vx+23*u, vy+40*u), (vx-23*u, vy+40*u)], fill=GOLD_LIGHT)
    d.ellipse([vx-23*u, vy+17*u, vx+23*u, vy+63*u], fill=GOLD_LIGHT)
    return clean_alpha(img.resize((size, size), Image.LANCZOS))

def clean_alpha(img):
    # Drop faint Lanczos halo (alpha <= 8) so pixels outside the brand
    # frame are strictly transparent, even at 16-32px favicon sizes.
    r, g, b, a = img.split()
    a = a.point(lambda v: 0 if v <= 8 else v)
    return Image.merge("RGBA", (r, g, b, a))

def resized(img, size):
    return clean_alpha(img.resize((size, size), Image.LANCZOS))

def save_ico(master, name):
    sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    entries = [resized(master, s[0]) for s in sizes]
    entries[-1].save(os.path.join(ROOT, name), format="ICO",
                     append_images=entries[:-1])

def save(img, name, size):
    resized(img, size).save(os.path.join(ROOT, name))
    print(name, size)

def main():
    master = draw_icon(1024)
    master.save(os.path.join(ROOT, "docs", "icon-master-1024.png"))
    save(master, "icon-512.png", 512)
    # Maskable must be opaque full-bleed (every pixel alpha 255) with the
    # framed mark inside the safe zone: composite the transparent master
    # over a glossy-black gradient instead of saving the same bytes.
    maskable = Image.new("RGBA", (512, 512), (0, 0, 0, 255))
    md = ImageDraw.Draw(maskable)
    for y in range(512):
        md.line([(0, y), (512, y)], fill=lerp(BLACK_TOP, BLACK_BOT, y / 512))
    fg = resized(master, 512)
    maskable.paste(fg, (0, 0), fg)
    maskable.convert("RGB").convert("RGBA").save(os.path.join(ROOT, "icon-maskable-512.png"))
    print("icon-maskable-512.png 512 (opaque full-bleed)")
    # Adaptive-icon foreground: the complete framed mark scaled into the
    # 66/108dp safe zone so no launcher mask can crop it.
    fg_canvas = Image.new("RGBA", (512, 512), (0, 0, 0, 0))
    fg_small = resized(master, 320)
    fg_canvas.paste(fg_small, (96, 96), fg_small)
    fg_canvas.save(os.path.join(ROOT, "icon-foreground-512.png"))
    print("icon-foreground-512.png 512 (adaptive safe zone)")
    save(master, "icon-192.png", 192)
    save(master, "apple-touch-icon.png", 180)
    os.makedirs(os.path.join(ROOT, "build"), exist_ok=True)
    resized(master, 512).save(os.path.join(ROOT, "build", "icon.png"))
    save_ico(master, "favicon.ico")
    save_ico(master, os.path.join("build", "icon.ico"))
    print("favicon.ico / build/icon.ico")

    # Launcher framing proof: masks + small sizes on a dark sheet (no white).
    W, H = 1500, 980
    sheet = Image.new("RGB", (W, H), (18, 18, 24))
    d = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 34)
        small = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 26)
    except Exception:
        font = small = ImageFont.load_default()
    d.text((48, 36), "SecureForge launcher framing proof", fill=(246, 211, 101), font=font)
    d.text((48, 88), "Vault wheel in shield, keyhole hub - transparent outside frame - safe zone - no mask cropping",
           fill=(212, 175, 55), font=small)
    # Checker-ish dark tiles to show transparency.
    def tile(x, y, s):
        for yy in range(y, y + s, 24):
            for xx in range(x, x + s, 24):
                c = (34, 34, 44) if ((xx // 24 + yy // 24) % 2 == 0) else (24, 24, 32)
                d.rectangle([xx, yy, min(xx + 24, x + s), min(yy + 24, y + s)], fill=c)
    icon = master.resize((360, 360), Image.LANCZOS)
    labels = ["Full icon (transparent)", "Circle mask", "Squircle mask", "Rounded-square mask"]
    for i, label in enumerate(labels):
        x = 48 + i * 368; y = 170
        tile(x, y, 340)
        cell = icon.resize((340, 340), Image.LANCZOS)
        if i > 0:
            m = Image.new("L", (340, 340), 0); md = ImageDraw.Draw(m)
            if i == 1: md.ellipse([0, 0, 340, 340], fill=255)
            elif i == 2: md.rounded_rectangle([0, 0, 340, 340], radius=118, fill=255)
            else: md.rounded_rectangle([0, 0, 340, 340], radius=64, fill=255)
            # Mask the icon itself over the checker tile: no filler disc,
            # so transparency outside the frame and any cropping show.
            sheet.paste(cell, (x, y), ImageChops.multiply(cell.split()[3], m))
        else:
            sheet.paste(cell, (x, y), cell)
        d.text((x, y + 356), label, fill=(246, 211, 101), font=small)
    # Small sizes row.
    d.text((48, 640), "Home-screen sizes:", fill=(246, 211, 101), font=font)
    x = 48
    for s in (192, 128, 96, 64, 48, 32):
        tile(x, 720, s)
        cell = master.resize((s, s), Image.LANCZOS)
        sheet.paste(cell, (x, 720), cell)
        d.text((x, 720 + s + 10), f"{s}px", fill=(212, 175, 55), font=small)
        x += s + 56
    sheet.save(os.path.join(ROOT, "docs", "icon-framing-proof.png"))
    print("docs/icon-framing-proof.png")

if __name__ == "__main__":
    main()
