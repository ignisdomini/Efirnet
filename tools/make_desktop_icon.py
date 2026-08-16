# -*- coding: utf-8 -*-
# ЭФИРНЕТ — иконка настольного приложения (PNG для окна + ICO для сборки).
#
#   python tools/make_desktop_icon.py
#
# Знак тот же, что у иконки приложения на телефоне и у карточки магазина:
# янтарные кольца и красное ядро. Рисуется кодом, чтобы три иконки не разъезжались.
from PIL import Image, ImageDraw

SS = 4                      # суперсэмплинг: края колец иначе получаются рваными
SIZE = 512
W = SIZE * SS

BG = (11, 11, 13)
AMBER = (255, 196, 0)
RED = (255, 43, 18)

img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
cx = cy = W / 2

# Скруглённый квадрат подложки: Windows показывает иконку и без маски,
# круглый знак на прозрачном фоне выглядел бы в панели задач обрезанным.
r = W * 0.18
d.rounded_rectangle([0, 0, W - 1, W - 1], radius=r, fill=BG + (255,))


def ring(rad, width, color, alpha=255):
    layer = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    ImageDraw.Draw(layer).ellipse(
        [cx - rad * W, cy - rad * W, cx + rad * W, cy + rad * W],
        outline=color + (alpha,), width=int(width * W))
    img.alpha_composite(layer)


ring(0.345, 0.020, AMBER, 115)
ring(0.255, 0.030, AMBER, 190)
ring(0.155, 0.040, (255, 194, 51))

rr = W * 0.108
d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=BG + (255,))
rr = W * 0.080
d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=RED + (255,))

small = img.resize((SIZE, SIZE), Image.LANCZOS)
small.save('desktop/renderer/img/icon.png', 'PNG', optimize=True)
small.save('desktop/renderer/img/icon.ico', 'ICO',
           sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
print('icon.png и icon.ico готовы')
