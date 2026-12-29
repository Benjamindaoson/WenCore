# Original WenCore mark: deep ink-green seal with warm-white 文 glyph.
from PIL import Image, ImageDraw, ImageFont
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "assets")
os.makedirs(ASSETS, exist_ok=True)

S = 512
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
GREEN = (23, 62, 53, 255)      # deep ink green
CREAM = (250, 247, 241, 255)   # warm white
d.rounded_rectangle([8, 8, S - 8, S - 8], radius=96, fill=GREEN)
# inner hairline frame, seal style
d.rounded_rectangle([28, 28, S - 28, S - 28], radius=76, outline=CREAM, width=6)
font = None
for path in (r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\simhei.ttf"):
    if os.path.exists(path):
        font = ImageFont.truetype(path, 300)
        break
if font is None:
    raise SystemExit("no CJK font found")
text = "文"
box = d.textbbox((0, 0), text, font=font)
w, h = box[2] - box[0], box[3] - box[1]
d.text(((S - w) / 2 - box[0], (S - h) / 2 - box[1] - 12), text, font=font, fill=CREAM)
img.save(os.path.join(ASSETS, "icon.png"))
img.save(os.path.join(ASSETS, "icon.ico"), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print("icon written")
