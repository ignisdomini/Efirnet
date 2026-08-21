#include "ui_oled.h"
#include "board_pins.h"
#include "config.h"
#include "channels.h"
#include "storage.h"

#if !defined(HAS_DISPLAY)

// ============================================================
// Плата без экрана: заглушки, чтобы вызовы в main.cpp не пришлось
// обкладывать #ifdef. Всё молча игнорируется.
// ============================================================
void uiBegin() {}
void uiSplash() {}
void uiTick() {}
void uiSetBattery(uint8_t, bool) {}
void uiSetSignal(int16_t, float) {}
void uiSetNeighbors(uint8_t) {}
void uiSetNetState(const char *, bool) {}
void uiCounters(uint32_t, uint32_t) {}
void uiPushLine(const char *, const char *) {}
void uiCompose(const char *, bool) {}
void uiSent() {}
void uiSetPairCode(uint32_t, bool) {}
void uiSosAlarm(uint32_t, const EfirGeo *, const char *) {}
void uiClearAlarm() {}
bool uiAlarmActive() { return false; }
void uiWake() {}
bool uiDisplayOn() { return false; }

#else

// ============================================================
// Общая для всех экранов часть: состояние, мьютекс, гашение по простою.
// Отрисовка конкретного дисплея живёт внизу (SSD1306 — U8g2,
// цветной ST7789 — LovyanGFX + U8g2-шрифты).
// ============================================================

static struct {
    uint8_t  batt = 0;    bool charging = false;
    int16_t  rssi = 0;    float snr = 0;
    uint8_t  neighbors = 0;
    char     net[16] = "OFFLINE LoRa";
    bool     wifi_ok = false;
    uint32_t tx = 0, rx = 0;
    char     last_who[16] = "";
    char     last_text[64] = "";
    char     compose[EFIR_MAX_PAYLOAD + 1] = "";
    bool     compose_rus = false;
    uint32_t sent_at = 0;                 // millis() последней своей отправки (0 = нет)
    uint32_t pair_code = 0;
    bool     pair_show = false;
    // тревога
    bool     alarm = false;
    uint32_t alarm_from = 0;
    EfirGeo  alarm_geo;
    bool     alarm_has_geo = false;
    char     alarm_text[40] = "";
} ui;

static SemaphoreHandle_t uiMux;

static uint32_t uiLastActivity = 0;
static bool     uiScreenOn     = true;

// Реализации под конкретный дисплей (внизу файла) — объявляем заранее,
// чтобы общий код выше мог их вызывать.
static void uiDisplayInit();
static void uiSetPowerSave(bool save);
static void uiDrawSplash(uint32_t t0);
static void uiDrawMain();
static void uiDrawAlarm();

void uiWake() {
    uiLastActivity = millis();
    if (!uiScreenOn) {
        uiScreenOn = true;
        uiSetPowerSave(false);
        Serial.println("[UI] экран включён");
    }
}

bool uiDisplayOn() { return uiScreenOn; }

void uiBegin() {
    uiMux = xSemaphoreCreateMutex();
    uiLastActivity = millis();
    uiDisplayInit();
}

// ------------------------------------------------------------------ заставка
void uiSplash() {
    const uint32_t t0 = millis();
    while (millis() - t0 < SPLASH_MS) {
        uiDrawSplash(t0);
        delay(1000 / UI_FPS);
    }
}

void uiTick() {
    xSemaphoreTake(uiMux, portMAX_DELAY);

    // Не гасим только тревогу: её человек должен увидеть, даже если подошёл
    // через час. Код подключения висит столько, сколько нужно до подключения,
    // и его появление само будит экран.
    const bool keepLit = ui.alarm;

#if DISPLAY_SLEEP_MS > 0
    if (uiScreenOn && !keepLit && (millis() - uiLastActivity >= DISPLAY_SLEEP_MS)) {
        uiScreenOn = false;
        uiSetPowerSave(true);
        Serial.printf("[UI] экран погашен: %lu с без событий\n", DISPLAY_SLEEP_MS / 1000UL);
    }
#endif
    if (keepLit && !uiScreenOn) {
        uiScreenOn = true;
        uiSetPowerSave(false);
    }

    if (uiScreenOn) {
        if (ui.alarm) uiDrawAlarm(); else uiDrawMain();
    }
    xSemaphoreGive(uiMux);
}

// --------------------------------------------------------------- сеттеры
#define UI_LOCK()   xSemaphoreTake(uiMux, portMAX_DELAY)
#define UI_UNLOCK() xSemaphoreGive(uiMux)

void uiSetBattery(uint8_t pct, bool charging) { UI_LOCK(); ui.batt = pct; ui.charging = charging; UI_UNLOCK(); }
void uiSetSignal(int16_t rssi, float snr)     { UI_LOCK(); ui.rssi = rssi; ui.snr = snr; UI_UNLOCK(); }
void uiSetNeighbors(uint8_t n)                { UI_LOCK(); ui.neighbors = n; UI_UNLOCK(); }
void uiCounters(uint32_t tx, uint32_t rx)     { UI_LOCK(); ui.tx = tx; ui.rx = rx; UI_UNLOCK(); }

void uiSetNetState(const char *mode_text, bool wifi_ok) {
    UI_LOCK(); strlcpy(ui.net, mode_text, sizeof(ui.net)); ui.wifi_ok = wifi_ok; UI_UNLOCK();
}

// Экран будят только настоящие события: сообщение, тревога, код подключения,
// кнопка. Заряд, RSSI и счётчики — нет, иначе экран не погаснет никогда.
void uiPushLine(const char *who, const char *text) {
    UI_LOCK();
    strlcpy(ui.last_who,  who  ? who  : "?", sizeof(ui.last_who));
    strlcpy(ui.last_text, text ? text : "",  sizeof(ui.last_text));
    UI_UNLOCK();
    uiWake();
}

void uiCompose(const char *text, bool rus) {
    UI_LOCK();
    strlcpy(ui.compose, text ? text : "", sizeof(ui.compose));
    ui.compose_rus = rus;
    UI_UNLOCK();
    uiWake();
}

void uiSent() {
    UI_LOCK(); ui.sent_at = millis(); UI_UNLOCK();
    uiWake();
}

void uiSosAlarm(uint32_t from, const EfirGeo *geo, const char *text) {
    UI_LOCK();
    ui.alarm = true;
    ui.alarm_from = from;
    ui.alarm_has_geo = (geo != nullptr);
    if (geo) ui.alarm_geo = *geo;
    strlcpy(ui.alarm_text, text ? text : "", sizeof(ui.alarm_text));
    UI_UNLOCK();
    uiWake();
}

void uiSetPairCode(uint32_t code, bool show) {
    UI_LOCK(); ui.pair_code = code; ui.pair_show = show; UI_UNLOCK();
    if (show) uiWake();
}

void uiClearAlarm()  { UI_LOCK(); ui.alarm = false; UI_UNLOCK(); uiWake(); }
bool uiAlarmActive() { return ui.alarm; }

// ============================================================
// Ниже — реализации под конкретный дисплей. Каждая обязана дать
// uiDisplayInit / uiSetPowerSave / uiDrawSplash / uiDrawMain / uiDrawAlarm.
// ============================================================

#if defined(DISPLAY_ST7789)

// ------------------------------------------------------------------
// Цветной ST7789 через LovyanGFX (T-Deck Plus). Тексты — U8g2-шрифты:
// данные берём из библиотеки U8g2, которая уже в зависимостях.
// ------------------------------------------------------------------
#include <LovyanGFX.hpp>

// Палитра ЭФИРНЕТ (web/site.css): почти чёрный фон, сигнальный жёлтый,
// светлый текст, приглушённый, тревожный красный.
static const uint16_t C_BG      = 0x0020;   // #080807 — фон
static const uint16_t C_TEXT    = 0xEF5B;   // #F2EDE3 — светлый текст
static const uint16_t C_DIM     = 0x9CD1;   // #A29A8C — приглушённый
static const uint16_t C_ACCENT  = 0xFE00;   // #FFC400 — жёлтый акцент
static const uint16_t C_ALERT   = 0xF942;   // #FF2B12 — тревожный красный

// Дисплей делит с LoRa одну физическую SPI-шину и тот же хост (Arduino SPI),
// как на официальных примерах LilyGO и в Meshtastic.
class LGFX : public lgfx::LGFX_Device {
    lgfx::Panel_ST7789 _panel;
    lgfx::Bus_SPI      _bus;
public:
    LGFX() {
        { auto cfg = _bus.config();
          cfg.freq_write   = 40000000;
          cfg.pin_sclk     = LORA_SCK;
          cfg.pin_miso     = LORA_MISO;
          cfg.pin_mosi     = LORA_MOSI;
          cfg.pin_dc       = TFT_DC;
          // Дисплей делит одну физическую шину с LoRa на том же хосте (Arduino SPI).
          // bus_shared + use_lock заставляют LovyanGFX брать мьютекс драйвера ESP-IDF,
          // как и RadioLib, чтобы их транзакции не наезжали друг на друга.
          cfg.use_lock     = true;
          cfg.dma_channel  = 0;        // без DMA: не делим GDMA-канал с RadioLib
          _bus.config(cfg);
          _panel.setBus(&_bus); }
        { auto cfg = _panel.config();
          cfg.pin_cs          = TFT_CS;
          cfg.pin_rst         = -1;
          cfg.panel_width     = 240;
          cfg.panel_height    = 320;
          cfg.offset_rotation = 1;     // 320×240 landscape
          cfg.invert          = true;  // ST7789 на T-Deck инвертирован
          cfg.bus_shared      = true;  // шина общая с радио
          _panel.config(cfg); }
        setPanel(&_panel);
    }
};
static LGFX lcd;

// Оффскрин-буфер в PSRAM: рисуем кадр целиком в спрайт и выводим одним
// pushSprite — без видимого мерцания от постепенной перерисовки TFT.
static LGFX_Sprite uiSpr;

// U8g2-шрифты для кириллицы, обёрнутые для LovyanGFX.
#include <U8g2lib.h>
static const lgfx::U8g2font F_SMALL(u8g2_font_5x7_t_cyrillic);
static const lgfx::U8g2font F_MAIN (u8g2_font_6x13_t_cyrillic);
static const lgfx::U8g2font F_BIG  (u8g2_font_10x20_t_cyrillic);

// Размеры в landscape 320×240.
#define SCR_W  320
#define SCR_H  240

// Гашение цветного дисплея: у TFT основное потребление — подсветка, поэтому
// «сон» == погасить GPIO подсветки. Сам контроллер ST7789 в sleep не уводим —
// пользы от этого немного, а сложность неоправданная.
static void uiSetPowerSave(bool save) {
#if defined(TFT_BL)
    digitalWrite(TFT_BL, save ? LOW : HIGH);
#endif
}

static void uiDisplayInit() {
#if defined(TFT_BL)
    pinMode(TFT_BL, OUTPUT);
    digitalWrite(TFT_BL, HIGH);        // включаем подсветку
#endif
    lcd.init();
    // Спрайт в PSRAM (BOARD_HAS_PSRAM). 320×240×2 = 150 КБ — влезает легко.
    uiSpr.setPsram(true);
    uiSpr.setColorDepth(16);
    uiSpr.createSprite(SCR_W, SCR_H);
    if (uiSpr.getBuffer() == nullptr) Serial.println("[UI] спрайт не создан — рисую напрямую");
    uiSpr.fillScreen(C_BG);
    uiSpr.pushSprite(&lcd, 0, 0);
}

// Батарея. y — вертикальный ЦЕНТР блока (корпус 26×14 + текст «NN%»).
static void drawBattery(int x, int y, uint8_t pct, bool charging) {
    const int by = y - 7;                      // верх корпуса
    uiSpr.drawRect(x, by, 26, 14, C_TEXT);
    uiSpr.fillRect(x + 26, by + 4, 3, 6, C_TEXT);
    int w = (pct * 22) / 100;
    uint16_t col = (pct <= 15) ? C_ALERT : C_ACCENT;
    if (w > 0) uiSpr.fillRect(x + 2, by + 2, w, 10, col);

    uiSpr.setTextDatum(lgfx::textdatum_t::middle_left);
    if (charging) {
        uiSpr.setTextColor(C_ACCENT);
        uiSpr.setFont(&F_MAIN);
        uiSpr.drawString("USB", x + 34, y);
    } else {
        uiSpr.setTextColor(C_TEXT);
        uiSpr.setFont(&F_MAIN);
        char b[8]; snprintf(b, sizeof(b), "%u%%", pct);
        uiSpr.drawString(b, x + 34, y);
    }
    uiSpr.setTextDatum(lgfx::textdatum_t::top_left);
}

static void uiDrawSplash(uint32_t t0) {
    const float phase = (millis() - t0) / 120.0f;
    uiSpr.fillScreen(C_BG);

    // Бегущая волна — «эфир».
    uiSpr.setColor(C_ACCENT);
    for (int x = 0; x < SCR_W; x++) {
        int y = 110 + (int)(14.0f * sinf(x / 22.0f * 2.0f + phase));
        uiSpr.drawFastHLine(x, y, 1);
        if (x % 3 == 0) uiSpr.drawFastHLine(x, 150 - (y - 96), 1);
    }

    uiSpr.setColor(C_TEXT);
    uiSpr.setFont(&F_BIG);
    const char *title = EFIR_NAME_SHORT;
    uiSpr.setTextDatum(lgfx::textdatum_t::middle_center);
    uiSpr.drawString(title, SCR_W / 2, 60);

    uiSpr.setFont(&F_MAIN);
    char sub[40];
    snprintf(sub, sizeof(sub), "v%d.%d  %s", EFIRNET_FW_MAJOR, EFIRNET_FW_MINOR, BOARD_NAME);
    uiSpr.drawString(sub, SCR_W / 2, 84);
    uiSpr.setTextDatum(lgfx::textdatum_t::top_left);

    uiSpr.pushSprite(&lcd, 0, 0);
}

static void uiDrawMain() {
    EfirSettings &s = settings();
    uiSpr.fillScreen(C_BG);

    // --- шапка: имя проекта + батарея ---
    uiSpr.setColor(C_ACCENT);
    uiSpr.fillRect(0, 0, SCR_W, 3);
    uiSpr.setColor(C_TEXT);
    uiSpr.setFont(&F_BIG);
    uiSpr.drawString(EFIR_NAME_SHORT, 8, 8);
#if defined(HAS_BATTERY)
    drawBattery(SCR_W - 110, 18, ui.batt, ui.charging);
#endif
    uiSpr.setColor(C_DIM);
    uiSpr.drawFastHLine(0, 34, SCR_W);

    // --- строка 2: канал или приватная группа ---
    uiSpr.setColor(C_ACCENT);
    uiSpr.setFont(&F_MAIN);
    char line[40];
    if (s.channel == EFIR_CH_GROUP) {
        EfirGroup *g = storageGroupById(s.active_group);
        snprintf(line, sizeof(line), "ГР %s", g ? g->name : "?");
    } else {
        snprintf(line, sizeof(line), "CH %02u  %s", s.channel, channelName(s.channel));
    }
    uiSpr.drawString(line, 8, 42);

    // --- строка 3: режим + признак позиции ---
    uiSpr.setColor(C_TEXT);
    uiSpr.setFont(&F_MAIN);
    uiSpr.drawString(ui.net, 8, 62);
    if (s.pos.acc_m != 255) {
        uiSpr.setColor(C_ACCENT);
        uiSpr.setTextDatum(lgfx::textdatum_t::middle_right);
        uiSpr.drawString("GEO", SCR_W - 8, 70);
        uiSpr.setTextDatum(lgfx::textdatum_t::top_left);
        uiSpr.setColor(C_TEXT);
    }

    // --- строка 4: качество последнего пакета ---
    uiSpr.setFont(&F_MAIN);
    snprintf(line, sizeof(line), "RSSI %d   SNR %.1f", ui.rssi, ui.snr);
    uiSpr.drawString(line, 8, 82);

    // --- строка 5: соседи и счётчики ---
    snprintf(line, sizeof(line), "Узлов: %u    TX %lu   RX %lu",
             ui.neighbors, (unsigned long)ui.tx, (unsigned long)ui.rx);
    uiSpr.drawString(line, 8, 102);

    uiSpr.setColor(C_DIM);
    uiSpr.drawFastHLine(0, 124, SCR_W);

    if (ui.compose[0]) {
        // --- режим набора: язык + строка ввода с мигающим курсором ---
        uiSpr.setFont(&F_MAIN);
        uiSpr.setColor(C_ACCENT);
        uiSpr.drawString(ui.compose_rus ? "РУС" : "ЛАТ", 8, 128);

        uiSpr.setFont(&F_SMALL);
        uiSpr.setColor(C_DIM);
        uiSpr.setTextDatum(lgfx::textdatum_t::middle_right);
        uiSpr.drawString("ENT-отпр  ALT+C-язык  $-очистить", SCR_W - 8, 134);
        uiSpr.setTextDatum(lgfx::textdatum_t::top_left);

        uiSpr.setColor(C_TEXT);
        uiSpr.setFont(&F_BIG);
        String s = "> " + String(ui.compose);
        uiSpr.drawString(s, 8, 154);
        if ((millis() / 500) % 2 == 0) {           // мигающий курсор
            uiSpr.fillRect(8 + uiSpr.textWidth(s.c_str()) + 2, 156, 8, 16, C_TEXT);
        }
    } else {
        // --- нижняя часть: код подключения и последнее сообщение ---
        // Места хватает на оба: код нужен для сопряжения, сообщение — это сам чат,
        // поэтому показываем их вместе, каждый в своей строке.
        int y = 136;
        if (ui.pair_show) {
            uiSpr.setColor(C_ACCENT);
            uiSpr.setFont(&F_BIG);
            snprintf(line, sizeof(line), "КОД %06lu", (unsigned long)ui.pair_code);
            uiSpr.drawString(line, 8, y);
            y += 32;                       // строка кода (шрифт 20px) + отступ
        }
        if (ui.sent_at && (millis() - ui.sent_at < 1500)) {
            // Своё сообщение не затирает последнее принятое: короткая вспышка.
            uiSpr.setColor(C_ACCENT);
            uiSpr.setFont(&F_BIG);
            uiSpr.drawString("> ОТПРАВЛЕНО", 8, y);
        } else if (ui.last_text[0]) {
            uiSpr.setColor(C_DIM);
            uiSpr.setFont(&F_MAIN);
            uiSpr.drawString(ui.last_who, 8, y);
            y += 22;                       // строка отправителя (шрифт 13px) + отступ
            uiSpr.setColor(C_TEXT);
            uiSpr.setFont(&F_BIG);
            uiSpr.drawString("> " + String(ui.last_text), 8, y);
        }
    }
    uiSpr.pushSprite(&lcd, 0, 0);
}

static void uiDrawAlarm() {
    // Мигание раз в полсекунды: инверсия заливки заметна боковым зрением.
    const bool inv = ((millis() / 500) % 2) == 0;
    uiSpr.fillScreen(inv ? C_ALERT : C_BG);

    uiSpr.setColor(inv ? C_BG : C_ALERT);
    uiSpr.setTextDatum(lgfx::textdatum_t::middle_center);
    for (int i = 0; i < 3; i++) {
        uiSpr.drawRect(2 + i * 6, 20 + i * 6, SCR_W - 4 - i * 12, 80, inv ? C_BG : C_ALERT);
    }
    uiSpr.setFont(&F_BIG);
    uiSpr.drawString("ТРЕВОГА", SCR_W / 2, 60);

    uiSpr.setTextDatum(lgfx::textdatum_t::top_left);
    uiSpr.setFont(&F_MAIN);
    char l[48];
    uiSpr.setColor(inv ? C_BG : C_TEXT);
    snprintf(l, sizeof(l), "от %08X", (unsigned)ui.alarm_from);
    uiSpr.drawString(l, 8, 106);
    if (ui.alarm_has_geo) {
        snprintf(l, sizeof(l), "%.5f  %.5f", ui.alarm_geo.lat_e7 / 1e7, ui.alarm_geo.lon_e7 / 1e7);
        uiSpr.drawString(l, 8, 130);
    }
    if (ui.alarm_text[0]) uiSpr.drawString(ui.alarm_text, 8, 154);
    uiSpr.setColor(inv ? C_BG : C_ACCENT);
    uiSpr.drawString("PRG — снять", 8, 178);
    uiSpr.pushSprite(&lcd, 0, 0);
}

// ============================================================
// Монохромный SSD1306/SH1106 через U8g2 (остальные платы).
// ============================================================
#else

#include <U8g2lib.h>

// Конструктор с пинами сам вызывает Wire.begin(sda, scl) — на ESP32 любые ножки
// разводятся матрицей, поэтому отдельная шина Wire1 не нужна.
#if defined(DISPLAY_SH1106)
  static U8G2_SH1106_128X64_NONAME_F_HW_I2C  u8g2(U8G2_R0, OLED_RST, OLED_SCL, OLED_SDA);
#else
  static U8G2_SSD1306_128X64_NONAME_F_HW_I2C u8g2(U8G2_R0, OLED_RST, OLED_SCL, OLED_SDA);
#endif

#define F_SMALL  u8g2_font_5x7_t_cyrillic
#define F_MAIN   u8g2_font_6x13_t_cyrillic
#define F_BIG    u8g2_font_10x20_t_cyrillic

static void uiSetPowerSave(bool save) {
    u8g2.setPowerSave(save ? 1 : 0);
}

static void uiDisplayInit() {
#if defined(PIN_VEXT)
    pinMode(PIN_VEXT, OUTPUT);
    digitalWrite(PIN_VEXT, VEXT_ON);     // иначе экран не получит питания
    delay(50);
#endif
#if defined(OLED_RST) && (OLED_RST >= 0)
    pinMode(OLED_RST, OUTPUT);
    digitalWrite(OLED_RST, LOW);  delay(20);
    digitalWrite(OLED_RST, HIGH); delay(20);
#endif
    u8g2.begin();
    u8g2.setBusClock(400000);
    u8g2.enableUTF8Print();
}

static void uiDrawSplash(uint32_t t0) {
    const float phase = (millis() - t0) / 120.0f;
    u8g2.clearBuffer();
    for (int x = 0; x < 128; x++) {
        int y = 44 + (int)(6.0f * sinf(x / 9.0f + phase));
        u8g2.drawPixel(x, y);
        if (x % 2 == 0) u8g2.drawPixel(x, 63 - (y - 38));
    }
    u8g2.setFont(F_BIG);
    const char *title = EFIR_NAME_SHORT;
    u8g2.drawUTF8((128 - u8g2.getUTF8Width(title)) / 2, 26, title);
    u8g2.setFont(F_SMALL);
    char sub[40];
    snprintf(sub, sizeof(sub), "v%d.%d  %s", EFIRNET_FW_MAJOR, EFIRNET_FW_MINOR, BOARD_NAME);
    u8g2.drawUTF8((128 - u8g2.getUTF8Width(sub)) / 2, 38, sub);
    u8g2.sendBuffer();
}

static void drawBattery(int x, int y, uint8_t pct) {
    u8g2.drawFrame(x, y, 18, 8);
    u8g2.drawBox(x + 18, y + 2, 2, 4);
    int w = (pct * 16) / 100;
    if (w > 0) u8g2.drawBox(x + 1, y + 1, w, 6);
}

static void uiDrawMain() {
    EfirSettings &s = settings();
    u8g2.clearBuffer();

    u8g2.setFont(F_MAIN);
    u8g2.drawUTF8(0, 10, EFIR_NAME_SHORT);
#if defined(HAS_BATTERY)
    u8g2.setFont(F_SMALL);
    if (ui.charging) {
        const char *t = "USB";
        u8g2.drawUTF8(128 - u8g2.getUTF8Width(t) - 2, 9, t);
    } else {
        char b[8]; snprintf(b, sizeof(b), "%u%%", ui.batt);
        u8g2.drawUTF8(128 - 22 - u8g2.getUTF8Width(b) - 2, 9, b);
        drawBattery(106, 2, ui.batt);
    }
#endif
    u8g2.drawHLine(0, 12, 128);

    u8g2.setFont(F_MAIN);
    char line[32];
    if (s.channel == EFIR_CH_GROUP) {
        EfirGroup *g = storageGroupById(s.active_group);
        snprintf(line, sizeof(line), "ГР %s", g ? g->name : "?");
    } else {
        snprintf(line, sizeof(line), "CH %02u %s", s.channel, channelName(s.channel));
    }
    u8g2.drawUTF8(0, 24, line);

    u8g2.setFont(F_SMALL);
    u8g2.drawUTF8(0, 34, ui.net);
    if (s.pos.acc_m != 255) u8g2.drawUTF8(100, 34, "GEO");

    snprintf(line, sizeof(line), "RSSI %d  SNR %.1f", ui.rssi, ui.snr);
    u8g2.drawUTF8(0, 43, line);

    snprintf(line, sizeof(line), "Узлов:%u  TX%lu RX%lu",
             ui.neighbors, (unsigned long)ui.tx, (unsigned long)ui.rx);
    u8g2.drawUTF8(0, 52, line);

    if (ui.pair_show) {
        u8g2.setFont(F_MAIN);
        snprintf(line, sizeof(line), "КОД %06lu", (unsigned long)ui.pair_code);
        u8g2.drawUTF8(0, 63, line);
    } else if (ui.last_text[0]) {
        snprintf(line, sizeof(line), "%s: %s", ui.last_who, ui.last_text);
        while (u8g2.getUTF8Width(line) > 128 && strlen(line) > 4) line[strlen(line) - 1] = 0;
        u8g2.drawUTF8(0, 62, line);
    }
    u8g2.sendBuffer();
}

static void uiDrawAlarm() {
    const bool inv = ((millis() / 500) % 2) == 0;
    u8g2.clearBuffer();
    if (inv) u8g2.drawBox(0, 0, 128, 64);
    u8g2.setDrawColor(inv ? 0 : 1);

    u8g2.setFont(F_BIG);
    u8g2.drawUTF8(24, 20, "ТРЕВОГА");
    u8g2.setFont(F_SMALL);

    char l[40];
    snprintf(l, sizeof(l), "от %08X", (unsigned)ui.alarm_from);
    u8g2.drawUTF8(2, 32, l);

    if (ui.alarm_has_geo) {
        snprintf(l, sizeof(l), "%.5f %.5f",
                 ui.alarm_geo.lat_e7 / 1e7, ui.alarm_geo.lon_e7 / 1e7);
        u8g2.drawUTF8(2, 42, l);
    }
    if (ui.alarm_text[0]) u8g2.drawUTF8(2, 52, ui.alarm_text);
    u8g2.drawUTF8(2, 62, "PRG — снять");

    u8g2.setDrawColor(1);
    u8g2.sendBuffer();
}

#endif // DISPLAY_ST7789 / default
#endif // HAS_DISPLAY
