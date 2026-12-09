import json, math, os

from PIL import Image, ImageDraw

SIZE = 2048
OUT = "PersonalBrowser/PersonalBrowser/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png"

img = Image.new("RGB", (SIZE, SIZE), (10, 34, 66))
px = img.load()

# Diagonal gradient: deep navy -> teal.
c1 = (12, 38, 78)
c2 = (16, 118, 138)
for y in range(SIZE):
    for x in range(0, SIZE, 8):
        t = (x / SIZE) * 0.55 + (y / SIZE) * 0.45
        r = int(c1[0] + (c2[0] - c1[0]) * t)
        g = int(c1[1] + (c2[1] - c1[1]) * t)
        b = int(c1[2] + (c2[2] - c1[2]) * t)
        for dx in range(8):
            px[x + dx, y] = (r, g, b)

draw = ImageDraw.Draw(img, "RGBA")

cx = cy = SIZE // 2
ring_r = 560
ring_w = 46

# Soft glow behind the ring.
for i in range(26, 0, -1):
    alpha = int(2.2 * i)
    r = ring_r + i * 9
    draw.ellipse([cx - r, cy - r, cx + r, cy + r], outline=(255, 255, 255, alpha), width=10)

# Compass ring.
draw.ellipse([cx - ring_r, cy - ring_r, cx + ring_r, cy + ring_r],
             outline=(255, 255, 255, 235), width=ring_w)

# Tick marks every 45 degrees.
for deg in range(0, 360, 45):
    rad = math.radians(deg)
    inner = ring_r - 150
    outer = ring_r - 66
    x1 = cx + math.cos(rad) * inner
    y1 = cy + math.sin(rad) * inner
    x2 = cx + math.cos(rad) * outer
    y2 = cy + math.sin(rad) * outer
    w = 22 if deg % 90 == 0 else 12
    draw.line([x1, y1, x2, y2], fill=(255, 255, 255, 210), width=w)

# Needle: two triangles (red north, white south) rotated 45 degrees.
def rotated_triangle(points, angle_deg):
    a = math.radians(angle_deg)
    out = []
    for x, y in points:
        dx, dy = x - cx, y - cy
        rx = dx * math.cos(a) - dy * math.sin(a)
        ry = dx * math.sin(a) + dy * math.cos(a)
        out.append((cx + rx, cy + ry))
    return out

needle_len = 400
half = 96
north = rotated_triangle([(cx, cy - needle_len), (cx - half, cy + half * 0.55), (cx + half, cy + half * 0.55)], 42)
south = rotated_triangle([(cx, cy + needle_len * 0.8), (cx - half * 0.82, cy - half * 0.35), (cx + half * 0.82, cy - half * 0.35)], 42)

draw.polygon(south, fill=(255, 255, 255, 220))
draw.polygon(north, fill=(240, 74, 66, 245))

# Hub.
hub = 58
draw.ellipse([cx - hub, cy - hub, cx + hub, cy + hub], fill=(255, 255, 255, 255))
draw.ellipse([cx - hub + 14, cy - hub + 14, cx + hub - 14, cy + hub - 14], fill=(16, 40, 70, 255))

img = img.resize((1024, 1024), Image.LANCZOS)
os.makedirs(os.path.dirname(OUT), exist_ok=True)
img.save(OUT, "PNG")
print("wrote", OUT)
