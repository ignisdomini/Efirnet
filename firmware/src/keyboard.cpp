#include "keyboard.h"
#include <Wire.h>
#include "board_pins.h"
#include "config.h"
#include "efirnet_proto.h"
#include "channels.h"
#include "storage.h"
#include "radio_task.h"
#include "ui_oled.h"

// ============================================================================
//  Клавиатура T-Deck. Аппаратно это ESP32-C3 (I2C-slave 0x55), который сам
//  сканирует матрицу кнопок и на каждое нажатие отдаёт ОДИН байт:
//     печатный ASCII — символ (Shift уже учтён, символьный слой тоже),
//     0x0D — Enter, 0x08 — Backspace, 0x0C — Alt+C, 0x00 — нет нажатия.
//  Кириллицу C3 не шлёт: русские буквы набираются вслепую, латинская клавиша
//  пересчитывается в ЙЦУКЕН уже здесь, на S3.
// ============================================================================

#if defined(HAS_KEYBOARD)

#define KB_BRIGHTNESS_CMD          0x01
#define KB_ALT_B_BRIGHTNESS_CMD    0x02

static char    kbBuf[EFIR_MAX_PAYLOAD + 1];
static uint8_t kbLen = 0;
static bool    kbRus = false;

// ЙЦУКЕН для 26 латинских клавиш, индексировано 'a'..'z'.
// Цифры и символы не переводятся. Букв б, ю, ж, э, х, ъ, ё на клавишах нет.
struct CyrKey { const char *lo; const char *up; };
static const CyrKey CYR[26] = {
    /* a */ {"ф","Ф"}, {"и","И"}, {"с","С"}, {"в","В"}, {"у","У"},
    /* f */ {"а","А"}, {"п","П"}, {"р","Р"}, {"ш","Ш"}, {"о","О"},
    /* k */ {"л","Л"}, {"д","Д"}, {"ь","Ь"}, {"т","Т"}, {"щ","Щ"},
    /* p */ {"з","З"}, {"й","Й"}, {"к","К"}, {"ы","Ы"}, {"е","Е"},
    /* u */ {"г","Г"}, {"м","М"}, {"ц","Ц"}, {"ч","Ч"}, {"н","Н"},
    /* z */ {"я","Я"},
};

static void kbRefresh() { uiCompose(kbBuf, kbRus); }

// Переводит латинскую букву в кириллицу (UTF-8, до 3 байт + ноль). true = переведено.
static bool cyrMap(char c, const char *&out) {
    if (!kbRus) return false;
    if (c >= 'a' && c <= 'z') { out = CYR[c - 'a'].lo; return true; }
    if (c >= 'A' && c <= 'Z') { out = CYR[c - 'A'].up; return true; }
    return false;
}

static void kbAppend(char c) {
    const char *cy = nullptr;
    if (cyrMap(c, cy)) {
        const size_t n = strlen(cy);
        if (kbLen + n > EFIR_MAX_PAYLOAD) return;
        memcpy(kbBuf + kbLen, cy, n);
        kbLen += (uint8_t)n;
        kbBuf[kbLen] = 0;
    } else {
        if (kbLen >= EFIR_MAX_PAYLOAD) return;
        kbBuf[kbLen++] = c;
        kbBuf[kbLen] = 0;
    }
    kbRefresh();
}

static void kbBackspace() {
    if (kbLen == 0) return;
    // Стираем один символ UTF-8: отступаем назад по байтам-продолжениям 0b10xxxxxx.
    uint8_t n = 1;
    while (kbLen > n && ((uint8_t)kbBuf[kbLen - n] & 0xC0) == 0x80) n++;
    kbLen -= n;
    kbBuf[kbLen] = 0;
    kbRefresh();
}

static void kbClear() {
    kbLen = 0;
    kbBuf[0] = 0;
    kbRefresh();
}

static void kbSend() {
    if (kbLen == 0) return;
    EfirSettings &s = settings();
    uint32_t dst = EFIR_BROADCAST;
    if (s.channel == EFIR_CH_GROUP) {
        EfirGroup *g = storageGroupById(s.active_group);
        if (g) dst = g->id;
    }
    radioSendText(s.channel, dst, kbBuf);
    uiSent();                      // вспышка «отправлено», слот «последнее» не трогаем
    kbClear();
}

void keyboardInit() {
    // C3 стартует медленнее S3: после подачи питания даём ему подняться.
    delay(500);
    Wire.begin(KB_I2C_SDA, KB_I2C_SCL);

    // Подсветка по умолчанию. Alt+B на C3 её погасит/включит, а это значение
    // вернёт исходный уровень после выключения на ноль.
    Wire.beginTransmission(KB_I2C_ADDR);
    Wire.write(KB_ALT_B_BRIGHTNESS_CMD);
    Wire.write((uint8_t)127);
    Wire.endTransmission();
}

void keyboardPoll() {
    if (Wire.requestFrom((int)KB_I2C_ADDR, 1) == 0) return;
    const int v = Wire.read();
    if (v < 0) return;
    const uint8_t c = (uint8_t)v;
    if (c == 0x00) return;               // нет нажатия

    if (c == 0x0D) {                     // Enter — отправить
        kbSend();
    } else if (c == 0x08) {              // Backspace — стереть последний символ
        kbBackspace();
    } else if (c == 0x0C) {              // Alt+C — переключить РУС/ЛАТ
        kbRus = !kbRus;
        kbRefresh();
    } else if (c == '$') {               // клавиша «$» — очистить без отправки
        kbClear();
    } else if (c >= 0x20 && c < 0x7F) {  // печатный символ
        kbAppend((char)c);
    }
    uiWake();
}

#else
void keyboardInit() {}
void keyboardPoll() {}
#endif
