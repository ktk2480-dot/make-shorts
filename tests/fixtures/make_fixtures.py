"""시험용 상품 이미지 만들기: uv run --no-project --with pillow python tests/fixtures/make_fixtures.py"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

out = Path(__file__).parent

# 1) 투명 배경 상품 컷(병)
img = Image.new("RGBA", (1200, 1400), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle((420, 380, 780, 1260), radius=90, fill=(14, 159, 138, 255))
d.rectangle((520, 220, 680, 400), fill=(10, 110, 96, 255))
d.rounded_rectangle((500, 150, 700, 250), radius=24, fill=(229, 0, 43, 255))
d.rounded_rectangle((460, 640, 740, 900), radius=30, fill=(255, 255, 255, 235))
d.ellipse((540, 700, 660, 820), fill=(229, 0, 43, 255))
img.save(out / "product.png")

# 2) 연출 컷(가로)
bg = Image.new("RGB", (1600, 1066), (230, 247, 242))
d = ImageDraw.Draw(bg)
for i in range(0, 1066, 6):
    d.line((0, i, 1600, i), fill=(200 - i // 12, 238 - i // 30, 228 - i // 20))
d.ellipse((980, 140, 1460, 620), fill=(255, 214, 120))
d.rounded_rectangle((300, 380, 560, 960), radius=60, fill=(14, 159, 138))
d.rectangle((0, 900, 1600, 1066), fill=(120, 90, 70))
bg = bg.filter(ImageFilter.GaussianBlur(1.2))
bg.save(out / "lifestyle.jpg", quality=88)

# 3) 디테일 컷(정사각)
det = Image.new("RGB", (1000, 1000), (12, 70, 62))
d = ImageDraw.Draw(det)
for r in range(480, 0, -40):
    c = 60 + (480 - r) // 3
    d.ellipse((500 - r, 500 - r, 500 + r, 500 + r), outline=(c, 220, 190), width=10)
det.save(out / "detail.jpg", quality=88)

# 4) 홈페이지 이미지(서버 흉내용)
hp = Image.new("RGB", (900, 1200), (255, 240, 243))
d = ImageDraw.Draw(hp)
d.rounded_rectangle((250, 200, 650, 1000), radius=80, fill=(229, 0, 43))
d.ellipse((350, 420, 550, 620), fill=(255, 255, 255))
hp.save(out / "homepage.jpg", quality=88)
print("ok")
