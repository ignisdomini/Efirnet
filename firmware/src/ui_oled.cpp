#include "ui_oled.h"
#include "board_pins.h"
#include "config.h"
#include "channels.h"
#include "storage.h"

#if !defined(HAS_DISPLAY)
// ---- плата без экрана: заглушки, чтобы вызовы в main.cpp не пришлось обкладывать #ifdef ----
void uiBegin() {}
void uiSplash() {}
void uiTick() {}
void uiSetBattery(uint8_t, bool) {}
void uiSetSignal(int16_t, float) {}
void uiSetNeighbors(uint8_t) {}
void uiSetNetState(const char *, bool) {}
void uiCounters(uint32_t, uint32_t) {}
void uiPushLine(const char *, const char *) {}
void uiSetPairCode(uint32_t, bool) {}
void uiSosAlarm(uint32_t, const EfirGeo *, const char *) {}
void uiClearAlarm() {}
bool uiAlarmActive() { return false; }
void uiWake() {}
bool uiDisplayOn() { return false; }

#else
#include <U8g2lib.h>

// Конструктор с пинами сам вызывает Wire.begin(sda, scl) — на ESP32 любые ножки
// разводятся матрицей, поэтому отдельная шина Wire1 не нужна.
#if defined(DISPLAY_SH1106)
  static U8G2_SH1106_128X64_NONAME_F_HW_I2C  u8g2(U8G2_R0, OLED_RST, OLED_SCL, OLED_SDA);
#else
  static U8G2_SSD1306_128X64_NONAME_F_HW_I2C u8g2(U8G2_R0, OLED_RST, OLED_SCL, OLED_SDA);
#endif

// Шрифты обязательно из ветки _t_cyrillic — иначе вместо «ЭФИРНЕТ» будут пустые прямоугольники.
#define F_SMALL  u8g2_font_5x7_t_cyrillic
#define F_MAIN   u8g2_font_6x13_t_cyrillic
#define F_BIG    u8g2_font_10x20_t_cyrillic

static struct {
    uint8_t  batt = 0;    bool charging = false;
    int16_t  rssi = 0;    float snr = 0;
    uint8_t  neighbors = 0;
    char     net[16] = "OFFLINE LoRa";
    bool     wifi_ok = false;
    uint32_t tx = 0, rx = 0;
    char     last_who[16] = "";
    char     last_text[48] = "";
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

// Гашение по простою. Гасим только матрицу командой сна самому контроллеру
// (setPowerSave), а питание Vext не трогаем: на разных платах от него запитан
// не только экран, и снимать его вслепую опасно. Выигрыш при этом тот же —
// в спящем SSD1306 остаются микроамперы, весь ток забирали светящиеся точки.
static uint32_t uiLastActivity = 0;
static bool     uiScreenOn     = true;

void uiWake() {
    uiLastActivity = millis();
    if (!uiScreenOn) {
        uiScreenOn = true;
        u8g2.setPowerSave(0);
        Serial.println("[UI] экран включён");
    }
}

bool uiDisplayOn() { return uiScreenOn; }

void uiBegin() {
    uiMux = xSemaphoreCreateMutex();
    uiLastActivity = millis();
#if defined(PIN_VEXT)
    pinMode(PIN_VEXT, OUTPUT);
    digitalWrite(PIN_VEXT, VEXT_ON);     // без этого экран не получит питания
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

// ------------------------------------------------------------------ заставка
void uiSplash() {
    const uint32_t t0 = millis();
    while (millis() - t0 < SPLASH_MS) {
        const float phase = (millis() - t0) / 120.0f;
        u8g2.clearBuffer();

        // Бегущая волна — «эфир». Дешёвая анимация, зато сразу видно, что плата жива.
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
        delay(1000 / UI_FPS);
    }
}

// ----------------------------------------------------------------- индикаторы
static void drawBattery(int x, int y, uint8_t pct) {
    u8g2.drawFrame(x, y, 18, 8);
    u8g2.drawBox(x + 18, y + 2, 2, 4);
    int w = (pct * 16) / 100;
    if (w > 0) u8g2.drawBox(x + 1, y + 1, w, 6);
}

static void drawMain() {
    EfirSettings &s = settings();
    u8g2.clearBuffer();

    // строка 1: имя проекта + батарея
    u8g2.setFont(F_MAIN);
    u8g2.drawUTF8(0, 10, EFIR_NAME_SHORT);
#if defined(HAS_BATTERY)
    u8g2.setFont(F_SMALL);
    if (ui.charging) {
        // Аккумулятора нет — показываем питание, а не выдуманный процент.
        const char *t = "USB";
        u8g2.drawUTF8(128 - u8g2.getUTF8Width(t) - 2, 9, t);
    } else {
        char b[8]; snprintf(b, sizeof(b), "%u%%", ui.batt);
        u8g2.drawUTF8(128 - 22 - u8g2.getUTF8Width(b) - 2, 9, b);
        drawBattery(106, 2, ui.batt);
    }
#endif
    u8g2.drawHLine(0, 12, 128);

    // строка 2: канал или приватная группа
    u8g2.setFont(F_MAIN);
    char line[32];
    if (s.channel == EFIR_CH_GROUP) {
        EfirGroup *g = storageGroupById(s.active_group);
        snprintf(line, sizeof(line), "ГР %s", g ? g->name : "?");
    } else {
        snprintf(line, sizeof(line), "CH %02u %s", s.channel, channelName(s.channel));
    }
    u8g2.drawUTF8(0, 24, line);

    // строка 3: режим + признак известной позиции
    u8g2.setFont(F_SMALL);
    u8g2.drawUTF8(0, 34, ui.net);
    if (s.pos.acc_m != 255) u8g2.drawUTF8(100, 34, "GEO");

    // строка 4: качество последнего принятого пакета
    snprintf(line, sizeof(line), "RSSI %d  SNR %.1f", ui.rssi, ui.snr);
    u8g2.drawUTF8(0, 43, line);

    // строка 5: соседи и счётчики
    snprintf(line, sizeof(line), "Узлов:%u  TX%lu RX%lu",
             ui.neighbors, (unsigned long)ui.tx, (unsigned long)ui.rx);
    u8g2.drawUTF8(0, 52, line);

    // строка 6: код подключения важнее последнего сообщения — без него
    // телефон к модулю не подключится, и человек должен видеть код сразу.
    if (ui.pair_show) {
        u8g2.setFont(F_MAIN);
        snprintf(line, sizeof(line), "КОД %06lu", (unsigned long)ui.pair_code);
        u8g2.drawUTF8(0, 63, line);
    } else if (ui.last_text[0]) {
        snprintf(line, sizeof(line), "%s: %s", ui.last_who, ui.last_text);
        // обрезаем по ширине, а не по числу символов: кириллица в UTF-8 двухбайтная
        while (u8g2.getUTF8Width(line) > 128 && strlen(line) > 4) line[strlen(line) - 1] = 0;
        u8g2.drawUTF8(0, 62, line);
    }
    u8g2.sendBuffer();
}

static void drawAlarm() {
    // Мигание раз в полсекунды: инверсия экрана заметна даже боковым зрением.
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

void uiTick() {
    xSemaphoreTake(uiMux, portMAX_DELAY);

    // Не гасим только тревогу: её человек должен увидеть, даже если подошёл
    // к модулю через час.
    //
    // Код подключения сюда не входит, хотя соблазн был. Он висит на экране всё
    // время, пока телефон не подключён, — то есть у модуля в рюкзаке всегда,
    // и от гашения не осталось бы ничего. Появление кода само по себе будит
    // экран на обычные 45 секунд, а если человек подошёл позже — он нажимает
    // кнопку и снова видит код.
    const bool keepLit = ui.alarm;

#if DISPLAY_SLEEP_MS > 0
    if (uiScreenOn && !keepLit && (millis() - uiLastActivity >= DISPLAY_SLEEP_MS)) {
        uiScreenOn = false;
        u8g2.setPowerSave(1);
        Serial.printf("[UI] экран погашен: %lu с без событий\n", DISPLAY_SLEEP_MS / 1000UL);
    }
#endif
    if (keepLit && !uiScreenOn) {          // событие пришло на спящий экран
        uiScreenOn = true;
        u8g2.setPowerSave(0);
    }

    // Пока экран спит, кадры не рисуем вообще: это ещё и разгружает шину I2C.
    if (uiScreenOn) {
        if (ui.alarm) drawAlarm(); else drawMain();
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
// кнопка. Заряд, RSSI и счётчики обновляются постоянно — если будить и на них,
// экран не погаснет никогда, и вся затея потеряет смысл.
void uiPushLine(const char *who, const char *text) {
    UI_LOCK();
    strlcpy(ui.last_who,  who  ? who  : "?", sizeof(ui.last_who));
    strlcpy(ui.last_text, text ? text : "",  sizeof(ui.last_text));
    UI_UNLOCK();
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

#endif // HAS_DISPLAY
