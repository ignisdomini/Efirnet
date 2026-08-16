# -*- coding: utf-8 -*-
# ЭФИРНЕТ — подгонка скриншотов под требования магазина.
#
#   python tools/fit_screenshots.py
#
# Родное разрешение телефона — 1280x2772, соотношение 1:2,17. Это заметно уже,
# чем 9:16, и магазин такие снимки может не принять. Ужимаем по высоте до 1920
# и добавляем поля слева и справа до 1080 — получается ровно 9:16, содержимое
# при этом не обрезается ни на пиксель.
#
# Цвет полей взят из фона приложения (#0A0E14), чтобы кадр не выглядел
# наклеенным на посторонний прямоугольник.
import os
import sys
from PIL import Image

SRC = 'store/screenshots-raw'
DST = 'store/screenshots'
W, H = 1080, 1920
BG = (10, 14, 20)

if not os.path.isdir(SRC):
    sys.exit('нет каталога %s — сначала сложите туда снимки с телефона' % SRC)
os.makedirs(DST, exist_ok=True)

for name in sorted(os.listdir(SRC)):
    if not name.lower().endswith('.png'):
        continue
    im = Image.open(os.path.join(SRC, name)).convert('RGB')
    k = min(W / im.width, H / im.height)
    im = im.resize((int(im.width * k), int(im.height * k)), Image.LANCZOS)

    canvas = Image.new('RGB', (W, H), BG)
    canvas.paste(im, ((W - im.width) // 2, (H - im.height) // 2))
    out = os.path.join(DST, name)
    canvas.save(out, 'PNG', optimize=True)
    print('%s -> %dx%d, %d КБ' % (name, W, H, round(os.path.getsize(out) / 1024)))
