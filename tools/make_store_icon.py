# ЭФИРНЕТ — иконка 512x512 для карточки в магазине приложений.
#
# Рисуется кодом, а не в редакторе, чтобы иконка приложения и иконка магазина
# не разъезжались: те же цвета и те же радиусы, что в ic_launcher_foreground.xml.
#
#   python tools/make_store_icon.py
#
# Магазин требует PNG 512x512 без прозрачности, поэтому фон заливается явно.
import math
from PIL import Image, ImageDraw

SIZE = 512
SS = 4                      # рисуем вчетверо крупнее и уменьшаем: края колец сглаживаются
W = SIZE * SS

BG      = (11, 11, 13)
GLOW    = (46, 26, 6)
AMBER   = (255, 196, 0)
AMBER_D = (217, 164, 0)
RED     = (255, 43, 18)

img = Image.new("RGB", (W, W), BG)
d = ImageDraw.Draw(img)
cx = cy = W / 2

# Тёплое свечение из центра: то же, что на фоне адаптивной иконки.
steps = 220
for i in range(steps, 0, -1):
    t = i / steps
    r = t * W * 0.58
    k = (1 - t) ** 2.2
    col = tuple(int(BG[j] + (GLOW[j] - BG[j]) * k) for j in range(3))
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=col)


def ring(radius_frac, width_frac, color, alpha=1.0):
    """Кольцо с ручным смешиванием: рисуем по фону, поэтому альфа считается сами."""
    r = W * radius_frac
    w = W * width_frac
    layer = Image.new("RGB", (W, W), BG)
    ld = ImageDraw.Draw(layer)
    ld.ellipse([cx - r, cy - r, cx + r, cy + r], outline=color, width=int(w))
    mask = Image.new("L", (W, W), 0)
    md = ImageDraw.Draw(mask)
    md.ellipse([cx - r, cy - r, cx + r, cy + r], outline=int(255 * alpha), width=int(w))
    img.paste(layer, (0, 0), mask)


# Пропорции крупнее, чем в лаунчере: адаптивную иконку система обрезает маской,
# а карточку магазина показывают целиком и мелко, поэтому знак занимает почти
# весь кадр и кольца разнесены сильнее — иначе в списке они сливаются в пятно.
ring(0.375, 0.020, AMBER,   0.45)
ring(0.275, 0.030, AMBER,   0.75)
ring(0.165, 0.040, (255, 194, 51))

# Тёмный зазор и красное ядро.
r = W * 0.115
d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=BG)
r = W * 0.085
d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=RED)

img.resize((SIZE, SIZE), Image.LANCZOS).save("store/icon-512.png", "PNG", optimize=True)
print("store/icon-512.png готова")
