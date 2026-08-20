#include "scanner.h"
#include "config.h"
#include "radio_hal.h"
#include "storage.h"
#include "ble_service.h"
#include "usb_link.h"

// ============================================================================
//  Сканер эфира.
//
//  Два режима, потому что вопросы разные и способ ответа разный.
//
//  «Занятость» проходит участок по частотам и меряет мгновенный уровень.
//  Модуляция при этом не важна: видно любую помеху — и чужую LoRa, и
//  сигнализацию, и импульсную грязь от блока питания. Это то, что нужно перед
//  выбором частоты для криптосети.
//
//  «Кто в эфире» перестраивается на профили известных сетей и считает у каждой
//  преамбулы. Преамбула ловится ДО проверки синхрослова, поэтому она отвечает
//  на вопрос «здесь передают такой модуляцией», а совпадение синхрослова уже
//  говорит, чья это сеть.
// ============================================================================

// Шаг обхода участка. 25 кГц даёт 21 точку на 868.7–869.2 — достаточно подробно,
// чтобы увидеть занятый канал шириной 125 кГц, и достаточно быстро, чтобы весь
// проход уложился в пару секунд.
#define SCAN_RSSI_STEP_MHZ   0.025f
#define SCAN_RSSI_DWELL_MS   40
// Полоса замера. Узкая нарочно: широкая усредняла бы соседние каналы в кашу.
#define SCAN_RSSI_BW_KHZ     62.5f

// Сколько слушать каждый чужой профиль. Пакет Meshtastic на SF11 занимает эфир
// больше полусекунды, а маяки узлы шлют раз в минуты — за две секунды мы поймаем
// не всё, но повторные проходы накапливают картину.
#define SCAN_NETS_DWELL_MS   2000

// Предел работы сканера. Пока он идёт, узел глух к своей сети, и оставлять его
// в этом состоянии по забывчивости нельзя.
#define SCAN_MAX_MS          (3 * 60 * 1000UL)

/**
 * Профили чужих сетей. Частоты и параметры сверены с их исходниками.
 * Здесь только ПРИЁМ: слушать можно где угодно, ограничение российского
 * участка касается излучения, поэтому MeshCore со своими 869.618 МГц в списке
 * присутствует, хотя передавать там нельзя.
 */
struct NetProfile {
    const char *id;
    const char *title;
    float    freq;
    float    bw;
    uint8_t  sf;
    uint16_t sync;
};

static const NetProfile NETS[] = {
    { "efir",  "ЭФИРНЕТ",          868.950f, 125.0f,  9, 0x1244 },
    // Meshtastic, регион RU: участок 868.7–869.2 при полосе 250 кГц делится
    // ровно на два слота, и какой из них занят, зависит от имени канала.
    // Поэтому оба.
    { "mesh1", "Meshtastic (1)",   868.825f, 250.0f, 11, 0x2B44 },
    { "mesh2", "Meshtastic (2)",   869.075f, 250.0f, 11, 0x2B44 },
    // MeshCore держит стандартное «приватное» синхрослово RadioLib — то же,
    // что у нас. От него нас отделяют частота и полоса, а не сеть.
    { "core",  "MeshCore",         869.618f,  62.5f,  8, 0x1244 },
};
static const uint8_t NETS_N = sizeof(NETS) / sizeof(NETS[0]);

// Чего просит приложение и что реально делает радиозадача — две разные вещи.
//
// Команда приходит из обработчика Bluetooth, то есть из ЧУЖОЙ задачи. Если
// трогать радио прямо оттуда, две задачи начинают одновременно гонять SPI
// к одному чипу: RadioLib к такому не готов, и плата перезагружается.
// Поэтому команда только просит, а переключает радиозадача.
static volatile ScanMode want = SCAN_OFF;
static ScanMode  mode = SCAN_OFF;
static uint32_t  startedAt = 0;
static uint32_t  stepAt = 0;
static uint8_t   idx = 0;
static float     freqNow = 0;
// Замеры одного прохода. Отдаём их разом, а не по одному: точек два десятка,
// и двадцать отдельных сообщений подряд — это ровно та нагрузка на связь,
// которая её и роняла.
#define SCAN_RSSI_POINTS  ((uint8_t)((RF_FREQ_MAX_MHZ - RF_FREQ_MIN_MHZ) / SCAN_RSSI_STEP_MHZ) + 1)
static int8_t rssiPts[SCAN_RSSI_POINTS];
static uint8_t rssiIdx = 0;

static uint16_t  hits[NETS_N];
static int16_t   best[NETS_N];

bool scanActive() { return mode != SCAN_OFF || want != SCAN_OFF; }

// Готовый отчёт и признак «есть что отдать».
//
// Отправлять прямо отсюда нельзя, и это выяснилось на живом телефоне.
// scanTick() работает в радиозадаче, а notify() у NimBLE из чужой задачи
// на частоте обзора (25 раз в секунду в режиме занятости) вешает связь:
// телефон теряет модуль по таймауту наблюдения через пять секунд после
// запуска. На стенде через USB это не проявлялось — там телефон не был
// подключён, и весь путь BLE молча пропускался.
//
// Поэтому радиозадача только складывает текст, а отдаёт его главная задача
// через scanPublish().
// Буфер постоянного размера, а не String. Строка Arduino при присваивании
// работает с кучей, и когда одна задача её пишет, а другая в тот же момент
// копирует, куча портится и плата перезагружается. Именно это и происходило
// при остановке сканирования. Здесь пишет только радиозадача, читает только
// главная, признак готовности выставляется последним.
static char pendingBuf[320];
static volatile bool pendingReady = false;

static void report(const String &json) {
    // Не успели отдать прошлое — новое важнее: обстановка в эфире меняется,
    // и свежий замер ценнее устаревшего.
    strlcpy(pendingBuf, json.c_str(), sizeof(pendingBuf));
    pendingReady = true;
}

bool scanPublish() {
    if (!pendingReady) return false;
    // Копируем до снятия признака: иначе радиозадача успела бы переписать
    // буфер прямо во время отправки.
    char out[sizeof(pendingBuf)];
    strlcpy(out, pendingBuf, sizeof(out));
    pendingReady = false;
    bleNotifyJson(String(out));
    usbLinkNotifyJson(String(out));
    return true;
}

static void restoreOwnNetwork() {
    EfirNetwork &n = network();
    if (n.enabled) {
        radioHalScanTune(n.freq_mhz, RF_BW_KHZ, RF_SF, n.syncword);
    } else {
        radioHalScanTune(RF_FREQ_MHZ, RF_BW_KHZ, RF_SF, (uint16_t)((RF_SYNCWORD << 8) | 0x44));
    }
}

/** Просьба от приложения. Радио здесь не трогаем — этим займётся scanTick(). */
void scanStart(ScanMode m) {
    want = m;
}

void scanStop() {
    want = SCAN_OFF;
}

/** Собственно переключение. Вызывается только из радиозадачи. */
static void applyStart(ScanMode m) {
    mode      = m;
    startedAt = millis();
    stepAt    = 0;
    idx       = 0;
    freqNow   = RF_FREQ_MIN_MHZ;
    rssiIdx   = 0;
    pendingReady = false;
    for (uint8_t i = 0; i < NETS_N; i++) { hits[i] = 0; best[i] = -128; }

    String j = "{\"ev\":\"scan\",\"state\":\"start\",\"mode\":\"";
    j += (m == SCAN_RSSI) ? "rssi" : "nets";
    j += "\"}";
    report(j);
    Serial.printf("[SCAN] старт, режим %s\n", (m == SCAN_RSSI) ? "занятость" : "сети");
}

static void applyStop() {
    mode = SCAN_OFF;
    restoreOwnNetwork();
    report("{\"ev\":\"scan\",\"state\":\"stop\"}");
    Serial.println("[SCAN] стоп, вернулись в свою сеть");
}

// ------------------------------------------------------------------ проходы

static void tickRssi() {
    if (millis() - stepAt < SCAN_RSSI_DWELL_MS) return;
    stepAt = millis();

    const int r = (int)radioHalRssiNow();
    if (rssiIdx < SCAN_RSSI_POINTS) rssiPts[rssiIdx] = (int8_t)constrain(r, -128, 0);
    rssiIdx++;

    if (rssiIdx >= SCAN_RSSI_POINTS) {
        // Проход закончен — одно сообщение на всю картину.
        String j = "{\"ev\":\"scan\",\"mode\":\"rssi\",\"from\":";
        j += String((float)RF_FREQ_MIN_MHZ, 3);
        j += ",\"step\":";
        j += String(SCAN_RSSI_STEP_MHZ, 3);
        j += ",\"r\":[";
        for (uint8_t i = 0; i < SCAN_RSSI_POINTS; i++) {
            if (i) j += ',';
            j += rssiPts[i];
        }
        j += "]}";
        report(j);
        rssiIdx = 0;
        freqNow = RF_FREQ_MIN_MHZ;
    } else {
        freqNow += SCAN_RSSI_STEP_MHZ;
    }
    radioHalScanTune(freqNow, SCAN_RSSI_BW_KHZ, RF_SF, 0x1244);
}

static void tickNets() {
    if (stepAt != 0 && millis() - stepAt < SCAN_NETS_DWELL_MS) {
        // Внутри выдержки только слушаем. Преамбула — признак того, что кто-то
        // передаёт этой модуляцией; уровень запоминаем самый сильный.
        if (radioHalPreambleSeen()) {
            hits[idx]++;
            const int16_t r = (int16_t)radioHalRssiNow();
            if (r > best[idx]) best[idx] = r;
        }
        return;
    }

    // Выдержка кончилась — отчитываемся по профилю и переходим к следующему.
    if (stepAt != 0) {
        // Последний опрос до переключения: событие могло защёлкнуться уже
        // после предыдущей проверки, и без этой строки оно потерялось бы.
        if (radioHalPreambleSeen()) {
            hits[idx]++;
            const int16_t r = (int16_t)radioHalRssiNow();
            if (r > best[idx]) best[idx] = r;
        }

        String j = "{\"ev\":\"scan\",\"mode\":\"nets\",\"id\":\"";
        j += NETS[idx].id;
        j += "\",\"name\":\"";
        j += NETS[idx].title;
        j += "\",\"hits\":";
        j += hits[idx];
        j += ",\"rssi\":";
        j += (hits[idx] ? best[idx] : -128);
        j += ",\"freq\":";
        j += String(NETS[idx].freq, 3);
        j += "}";
        report(j);
        idx = (uint8_t)((idx + 1) % NETS_N);
    }

    stepAt = millis();
    radioHalScanTune(NETS[idx].freq, NETS[idx].bw, NETS[idx].sf, NETS[idx].sync);
}

bool scanTick() {
    // Просьбы приложения исполняем здесь, в своей задаче.
    if (want != mode) {
        if (want == SCAN_OFF) applyStop(); else applyStart(want);
    }
    if (mode == SCAN_OFF) return false;

    // Сканер не должен пережить владельца, который про него забыл.
    if (millis() - startedAt > SCAN_MAX_MS) {
        Serial.println("[SCAN] предел времени — останавливаюсь сам");
        want = SCAN_OFF;
        applyStop();
        return false;
    }

    if (mode == SCAN_RSSI) tickRssi(); else tickNets();
    return true;
}
