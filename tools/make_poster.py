# -*- coding: utf-8 -*-
# ЭФИРНЕТ — рекламный плакат на основе фотографии модуля.
#
#   python tools/make_poster.py <фото.jpg> [файл-результата]
#
# Собирается кодом, а не в редакторе, по той же причине, что иконки: цвета и
# пропорции должны совпадать с сайтом и приложением, а не подбираться на глаз
# заново при каждой правке. Формат 4:5 — вертикальный кадр, который не обрежут
# ни лента объявлений, ни соцсети.
import sys
import os
from PIL import Image, ImageDraw, ImageFont

W, H = 2000, 2500

BG     = (8, 8, 7)
AMBER  = (255, 196, 0)
AMBER_D= (217, 164, 0)
RED    = (255, 43, 18)
FG     = (242, 237, 227)
DIM    = (162, 154, 140)

FONT_BOLD = 'C:/Windows/Fonts/seguibl.ttf'      # Segoe UI Black — плотный, с кириллицей
FONT_SEMI = 'C:/Windows/Fonts/segoeuib.ttf'
FONT_MONO = 'C:/Windows/Fonts/consolab.ttf'


def font(path, size):
    return ImageFont.truetype(path, size)


def text_w(draw, s, f, spacing=0):
    """Ширина строки с учётом межбуквенного интервала."""
    if not spacing:
        return draw.textlength(s, font=f)
    return sum(draw.textlength(ch, font=f) for ch in s) + spacing * (len(s) - 1)


def draw_spaced(draw, xy, s, f, fill, spacing=0):
    """Текст с разрядкой: у PIL её нет, рисуем посимвольно."""
    x, y = xy
    if not spacing:
        draw.text((x, y), s, font=f, fill=fill)
        return
    for ch in s:
        draw.text((x, y), ch, font=f, fill=fill)
        x += draw.textlength(ch, font=f) + spacing


def cover(img, box_w, box_h):
    """Вписать по принципу «заполнить», без полей и без искажения пропорций."""
    k = max(box_w / img.width, box_h / img.height)
    img = img.resize((int(img.width * k) + 1, int(img.height * k) + 1), Image.LANCZOS)
    left = (img.width - box_w) // 2
    top = (img.height - box_h) // 2
    return img.crop((left, top, left + box_w, top + box_h))


def build(photo_path, out_path):
    poster = Image.new('RGB', (W, H), BG)
    d = ImageDraw.Draw(poster)

    # ------------------------------------------------------------ фотография
    photo_h = int(H * 0.62)
    photo = Image.open(photo_path).convert('RGB')
    photo = cover(photo, W, photo_h)

    # Притемняем: поверх снимка пойдёт текст, а исходник снят с яркой подсветкой.
    photo = Image.blend(photo, Image.new('RGB', photo.size, BG), 0.18)
    poster.paste(photo, (0, 0))

    # Растворение нижнего края в фон — граница фотографии не должна читаться линией.
    fade_h = int(photo_h * 0.42)
    fade = Image.new('L', (1, fade_h))
    for y in range(fade_h):
        fade.putpixel((0, y), int(255 * (y / fade_h) ** 1.4))
    fade = fade.resize((W, fade_h))
    poster.paste(Image.new('RGB', (W, fade_h), BG), (0, photo_h - fade_h), fade)

    # --------------------------------------------------------------- шапка
    f_logo = font(FONT_BOLD, 46)
    mark = 34
    mx, my = 90, 88
    d.polygon([(mx + mark // 2, my), (mx + mark, my + mark // 2),
               (mx + mark // 2, my + mark), (mx, my + mark // 2)], fill=AMBER)
    d.rectangle([mx + mark // 2 - 6, my + mark // 2 - 6,
                 mx + mark // 2 + 6, my + mark // 2 + 6], fill=RED)
    draw_spaced(d, (mx + mark + 26, my - 8), 'ЭФИРНЕТ', f_logo, FG, spacing=8)

    # Плашка «сделано в России» — в правом верхнем углу, на фоне снимка.
    f_tag = font(FONT_SEMI, 30)
    tag = 'РОССИЙСКАЯ РАЗРАБОТКА'
    tw = text_w(d, tag, f_tag, 4)
    d.rectangle([W - 90 - tw - 44, my - 10, W - 90, my + 52], fill=AMBER)
    draw_spaced(d, (W - 90 - tw - 22, my + 4), tag, f_tag, (0, 0, 0), spacing=4)

    # ------------------------------------------------------------ заголовок
    y = int(H * 0.545)
    f_kick = font(FONT_MONO, 34)
    draw_spaced(d, (90, y), 'СВЯЗЬ БЕЗ ВЫШЕК, ИНТЕРНЕТА И ОПЛАТЫ', f_kick, AMBER, spacing=5)

    y += 78
    f_h1 = font(FONT_BOLD, 168)
    for line in ['ВКЛЮЧИЛ —', 'ОБЩАЙСЯ']:
        d.text((84, y), line, font=f_h1, fill=FG)
        y += 172

    # Красная черта под заголовком — тот же жест, что на сайте.
    y += 26
    d.rectangle([90, y, 90 + 300, y + 10], fill=RED)

    # ------------------------------------------------------------- подзаголовок
    y += 62
    f_sub = font(FONT_SEMI, 44)
    for line in ['Сообщения, координаты и карта по радио —',
                 'там, где телефон бесполезен. Ни оператора,',
                 'ни абонентской платы, ни регистрации.']:
        d.text((90, y), line, font=f_sub, fill=DIM)
        y += 60

    # ------------------------------------------------------------------ цифры
    y += 54
    f_num = font(FONT_BOLD, 76)
    f_cap = font(FONT_SEMI, 27)
    facts = [
        ('5–15 км', 'на открытой местности'),
        ('25', 'тематических каналов'),
        ('до 2 суток', 'работы от аккумулятора'),
    ]
    col = (W - 180) // 3
    for i, (big, cap) in enumerate(facts):
        x = 90 + col * i
        d.text((x, y), big, font=f_num, fill=AMBER)
        d.text((x, y + 92), cap, font=f_cap, fill=DIM)
        if i:
            d.rectangle([x - 34, y + 6, x - 32, y + 118], fill=(43, 39, 34))

    # --------------------------------------------------------------- подвал
    bar_h = 132
    d.rectangle([0, H - bar_h, W, H], fill=AMBER)
    f_foot = font(FONT_BOLD, 46)
    foot = 'efirnet.ru'
    draw_spaced(d, (90, H - bar_h + 40), foot, f_foot, (0, 0, 0), spacing=3)

    f_law = font(FONT_SEMI, 27)
    law = '868,95 МГц · 25 мВт · без лицензии и регистрации'
    lw = text_w(d, law, f_law, 2)
    draw_spaced(d, (W - 90 - lw, H - bar_h + 52), law, f_law, (60, 46, 0), spacing=2)

    # Красные уголки-засечки — рамка читается как визирная, а не как окантовка.
    for cx, cy in [(0, 0), (W - 26, 0)]:
        d.rectangle([cx, cy, cx + 26, cy + 26], fill=RED)

    poster.save(out_path, 'JPEG', quality=92, optimize=True)
    print('%s — %dx%d, %d КБ' % (out_path, W, H, round(os.path.getsize(out_path) / 1024)))


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit('укажите файл фотографии: python tools/make_poster.py фото.jpg')
    src = sys.argv[1]
    dst = sys.argv[2] if len(sys.argv) > 2 else 'store/poster.jpg'
    build(src, dst)
