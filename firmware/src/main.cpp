// ============================================================================
//  ЭФИРНЕТ — прошивка узла децентрализованной сети.
//  Одна кодовая база на Heltec V2/V3, TTGO LoRa32, T-Beam, T3-S3 и самосбор
//  на SX1262/SX1268/LLCC68/SX1276 — плата выбирается флагом в platformio.ini.
// ============================================================================
#include <Arduino.h>
#include <Wire.h>
#include "board_pins.h"
#include "config.h"
#include "channels.h"
#include "efirnet_proto.h"
#include "storage.h"
#include "crypto.h"
#include "radio_task.h"
#include "radio_hal.h"
#include "lora_fem.h"
#include "scanner.h"
#include "ble_service.h"
#include "usb_link.h"
#include "ui_oled.h"
#include "keyboard.h"

static uint8_t  battPct = 100;
static bool     battExternal = false;   // аккумулятора нет, питание внешнее
static uint32_t lastBeacon = 0, lastStatus = 0, lastBatt = 0;
static uint32_t beaconPeriod = BEACON_PERIOD_MS;
static uint32_t btnDownAt = 0;
static bool     btnHandled = false;
static bool     btnWokeScreen = false;

/**
 * Причина последней перезагрузки.
 *
 * Модуль, который перезапустился в поле, обычно об этом никому не сообщает:
 * человек видит только «связь пропала и вернулась». А причина решает всё —
 * авария в коде, сторожевой таймер и просадка питания лечатся по-разному.
 * Поэтому причина запоминается при старте и уходит в статус приложению.
 */
static const char *resetReasonText() {
    switch (esp_reset_reason()) {
        case ESP_RST_POWERON:  return "включение";
        case ESP_RST_SW:       return "команда";
        case ESP_RST_PANIC:    return "АВАРИЯ В КОДЕ";
        case ESP_RST_INT_WDT:  return "сторожевой таймер прерываний";
        case ESP_RST_TASK_WDT: return "сторожевой таймер задачи";
        case ESP_RST_WDT:      return "сторожевой таймер";
        case ESP_RST_BROWNOUT: return "просадка питания";
        case ESP_RST_DEEPSLEEP:return "выход из сна";
        case ESP_RST_EXT:      return "внешний сброс";
        default:               return "неизвестна";
    }
}

const char *efirResetReason() { return resetReasonText(); }

/**
 * Запоминаем аварию, а не просто причину последнего старта.
 *
 * Причина живёт до следующего сброса, а любое подключение к компьютеру
 * плату сбрасывает — улика стёрлась бы раньше, чем её прочитают. Поэтому
 * аварийные причины откладываются в NVS вместе со счётчиком: подключиться
 * и посмотреть можно когда угодно, хоть на следующий день.
 */
static void rememberCrash() {
    const esp_reset_reason_t r = esp_reset_reason();
    const bool bad = (r == ESP_RST_PANIC) || (r == ESP_RST_INT_WDT) ||
                     (r == ESP_RST_TASK_WDT) || (r == ESP_RST_WDT) ||
                     (r == ESP_RST_BROWNOUT);
    if (bad) storageNoteCrash(resetReasonText());
}

uint8_t batteryPercent()  { return battPct; }
bool    batteryExternal() { return battExternal; }

// --------------------------------------------------------------- батарея
/**
 * Одноразовый замер при старте: печатает напряжение при обоих положениях
 * разрешающего пина делителя. У ревизий плат полярность отличается, и вместо
 * угадывания честнее один раз посмотреть, что реально приходит на АЦП.
 */
static void batteryProbe() {
#if defined(HAS_BATTERY)
    // Считаем не только среднее, но и разброс: у подключённого аккумулятора точка
    // держится стабильно, у пустого разъёма она плавает вместе с зарядным трактом.
    static uint32_t lastSpread = 0;
    auto readMv = [&]() -> uint32_t {
        uint32_t acc = 0, lo = 0xFFFFFFFF, hi = 0;
        for (int i = 0; i < 16; i++) {
            uint32_t v = analogReadMilliVolts(PIN_VBAT_ADC);
            acc += v;
            if (v < lo) lo = v;
            if (v > hi) hi = v;
            delay(2);
        }
        lastSpread = hi - lo;
        return acc / 16;
    };
  #if defined(PIN_ADC_CTRL)
    pinMode(PIN_ADC_CTRL, OUTPUT);
    digitalWrite(PIN_ADC_CTRL, HIGH); delay(30);
    const uint32_t hi = readMv();
    const uint32_t hiSpread = lastSpread;
    digitalWrite(PIN_ADC_CTRL, LOW);  delay(30); const uint32_t lo = readMv();
    pinMode(PIN_ADC_CTRL, INPUT);     delay(30); const uint32_t fl = readMv();
    Serial.printf("[BATT] замер: CTRL=HIGH %u мВ (%.2f В, разброс %u мВ), CTRL=LOW %u мВ, вход %u мВ\n",
                  (unsigned)hi, hi * VBAT_DIVIDER / 1000.0f, (unsigned)hiSpread,
                  (unsigned)lo, (unsigned)fl);
  #else
    const uint32_t v = readMv();
    Serial.printf("[BATT] замер: %u мВ (%.2f В)\n", (unsigned)v, v * VBAT_DIVIDER / 1000.0f);
  #endif
#endif
}

static float battVolts = 0.0f;      // последнее измеренное напряжение, для диагностики

// Честная кривая разряда Li-ion/LiPo (одна ячейка) под нагрузкой — типичная для
// LoRa-устройств (та же таблица, что у Meshtastic). Напряжение → проценты.
// Кривая нелинейна: на ровном плато 3.6–3.8 В процент меняется медленнее, чем
// на крутых краях. Линейная формула 3.3–4.2 этого не умела и давала скачки.
static const uint8_t BATT_TABLE_N    = 12;
static const float   BATT_TABLE_V[BATT_TABLE_N] = { 4.20f, 4.05f, 3.90f, 3.83f, 3.75f, 3.68f,
                                                    3.62f, 3.55f, 3.47f, 3.37f, 3.20f, 3.00f };
static const uint8_t BATT_TABLE_P[BATT_TABLE_N] = { 100,   90,    80,    70,    60,    50,
                                                    40,    30,    20,    10,    5,     0 };
static uint8_t battVoltToPct(float v) {
    if (v >= BATT_TABLE_V[0]) return 100;
    for (uint8_t i = 0; i < BATT_TABLE_N - 1; i++) {
        if (v >= BATT_TABLE_V[i + 1]) {
            // линейная интерполяция между (V[i],P[i]) и (V[i+1],P[i+1])
            float f = (BATT_TABLE_V[i]   - v) / (BATT_TABLE_V[i] - BATT_TABLE_V[i + 1]);
            float p = BATT_TABLE_P[i] - f * (BATT_TABLE_P[i] - BATT_TABLE_P[i + 1]);
            return (uint8_t)(p + 0.5f);
        }
    }
    return 0;
}

static void readBattery() {
#if defined(HAS_BATTERY)
  #if defined(PIN_ADC_CTRL)
    pinMode(PIN_ADC_CTRL, OUTPUT);
    digitalWrite(PIN_ADC_CTRL, ADC_CTRL_ENABLE);   // разрешаем делитель
    delay(10);
  #endif
    uint32_t acc = 0, lo = 0xFFFFFFFF, hi = 0;
    for (int i = 0; i < 16; i++) {
        const uint32_t s = analogReadMilliVolts(PIN_VBAT_ADC);
        acc += s;
        if (s < lo) lo = s;
        if (s > hi) hi = s;
        delay(2);
    }
  #if defined(PIN_ADC_CTRL)
    digitalWrite(PIN_ADC_CTRL, !ADC_CTRL_ENABLE);  // делитель ест ток, гасим сразу
  #endif
    const float v = (acc / 16.0f) * VBAT_DIVIDER / 1000.0f;
    battVolts = v;

    // Определение «аккумулятора нет» по разбросу выборок. Измерено на живых платах:
    // с аккумулятором разброс около 10 мВ, с пустым разъёмом — 137 мВ, потому что
    // точка VBAT висит в воздухе и плавает вместе с зарядным трактом.
    // Показывать при этом бодрые «100%» на аварийном устройстве нельзя.
    battExternal = ((hi - lo) > BATT_FLOAT_SPREAD_MV);

    // Честный процент по нелинейной кривой разряда, а не по линейной 3.3–4.2 В.
    int pct = battVoltToPct(v);
    battPct = battExternal ? 0 : (uint8_t)constrain(pct, 0, 100);
#else
    battPct = 0;
    battExternal = true;
#endif
}

// ------------------------------------------------------- питание платы
static void boardPowerOn() {
#if defined(HAS_AXP192)
    // T-Beam: без включения выходов AXP192 не запитаны ни радио, ни экран,
    // и плата выглядит нерабочей. Минимальная последовательность включения.
    Wire.begin(OLED_SDA, OLED_SCL);
    auto axpWrite = [](uint8_t reg, uint8_t val) {
        Wire.beginTransmission(AXP192_ADDR);
        Wire.write(reg); Wire.write(val);
        Wire.endTransmission();
    };
    axpWrite(0x12, 0x4D);   // LDO2 (радио) + LDO3 + DCDC1 (экран) + DCDC3 — включить
    axpWrite(0x28, 0xCC);   // LDO2/LDO3 = 3.3 В
    delay(50);
#endif
#if defined(PIN_BOARD_POWER)
    // T-Deck: отдельный пин включает питание всей периферии (радио, экран,
    // клавиатура). Без HIGH плата выглядит мёртвой. Обязательно до радио и экрана.
    pinMode(PIN_BOARD_POWER, OUTPUT);
    digitalWrite(PIN_BOARD_POWER, HIGH);
    delay(20);
#endif
#if defined(PIN_VEXT)
    // Vext кормит не только экран: на платах с выходным усилителем от него же
    // питается его LDO. Включаем здесь, до радио и до экрана, иначе на безэкранной
    // сборке усилитель остался бы обесточенным.
    pinMode(PIN_VEXT, OUTPUT);
    digitalWrite(PIN_VEXT, VEXT_ON);
    delay(10);
#endif
#if defined(HAS_LORA_FEM)
    femBegin();          // усилитель на выходе: питание, опознание, тракт в приём
#endif
#if defined(HAS_LED)
    pinMode(PIN_LED, OUTPUT);
    digitalWrite(PIN_LED, LOW);
#endif
#if defined(HAS_BUTTON)
    pinMode(PIN_BUTTON, INPUT_PULLUP);
#endif
}

// --------------------------------------------------------------- кнопка
static void handleButton() {
#if defined(HAS_BUTTON)
    const bool down = (digitalRead(PIN_BUTTON) == LOW);

    if (down && !btnDownAt) {
        btnDownAt = millis();
        btnHandled = false;
        // Первое нажатие на погашенном экране только будит его и больше ничего
        // не делает — иначе человек, потянувшийся посмотреть статус, вслепую
        // переключил бы канал. Тревога это не касается: удержание работает
        // всегда, спит экран или нет.
        btnWokeScreen = !uiDisplayOn();
        uiWake();
    }

    // Длинное удержание — тревога. Срабатывает не по отпусканию, а по факту удержания:
    // в реальной ситуации кнопку жмут и не отпускают.
    if (down && !btnHandled && (millis() - btnDownAt >= BTN_LONG_MS)) {
        btnHandled = true;
    #if defined(HAS_LED)
        digitalWrite(PIN_LED, HIGH);
    #endif
        radioSendSos("SOS с устройства");
        uiPushLine("Я", "ТРЕВОГА отправлена");
        Serial.println("[SOS] отправлено с кнопки");
    }

    if (!down && btnDownAt) {
        const uint32_t held = millis() - btnDownAt;
        btnDownAt = 0;
    #if defined(HAS_LED)
        digitalWrite(PIN_LED, LOW);
    #endif
        if (btnHandled || held < 40) return;          // уже обработали, либо дребезг
        if (btnWokeScreen) { btnWokeScreen = false; return; }

        if (uiAlarmActive()) { uiClearAlarm(); return; }

        // Короткое нажатие — следующий подписанный канал.
        EfirSettings &s = settings();
        for (uint8_t i = 1; i <= EFIR_CH_MAX; i++) {
            uint8_t ch = (uint8_t)((s.channel + i - 1) % EFIR_CH_MAX + 1);
            if ((s.subs & (1UL << ch)) && !(channelFlags(ch) & CH_F_HIDDEN)) {
                s.channel = ch;
                storageSaveSettings();
                break;
            }
        }
    }
#endif
}

// ------------------------------------------------- разбор принятых пакетов
// Защита от повтора записанного, приёмная сторона. В криптосети номер сообщения
// едет открытым текстом — он нужен до расшифровки, — поэтому проверить его можно
// и нужно: без этого записанный вчера пакет воспроизводится сегодня, тег при этом
// сходится, и подделка неотличима от настоящего сообщения.
//
// Помним последних NET_PEERS_MAX собеседников. Таблица маленькая и вытесняет
// самого давнего: узел, молчавший дольше всех, — наименее ценная запись.
static struct { uint32_t src, counter, seen; } netPeers[NET_PEERS_MAX];

static bool netCounterFresh(uint32_t src, uint32_t counter) {
    uint8_t oldest = 0;
    for (uint8_t i = 0; i < NET_PEERS_MAX; i++) {
        if (netPeers[i].src == src) {
            if (counter <= netPeers[i].counter) return false;   // повтор или отставший
            netPeers[i].counter = counter;
            netPeers[i].seen    = millis();
            return true;
        }
        if (netPeers[i].src == 0) { oldest = i; break; }        // свободное место
        if (netPeers[i].seen < netPeers[oldest].seen) oldest = i;
    }
    netPeers[oldest] = { src, counter, millis() };
    return true;
}

static void dispatchPacket(EfirPacket &p) {
    const uint8_t type  = efirType(p.h);
    const uint8_t flags = EFIR_FLAGS(p.h.ttl_flags);

    // Единственный способ убедиться в поле, что радио реально принимает: без этой
    // строки «не работает» и «работает, но не тем каналом» выглядят одинаково.
    if (p.from_radio) {
        Serial.printf("[RX] CH%-2u тип %u от %08X, RSSI %d, SNR %.1f, хопов %u, %u Б\n",
                      p.h.channel, type, (unsigned)p.h.src, p.rssi, p.snr, p.h.hops, p.h.len);
    }

    // Телефону кадр уходит КАК ЕСТЬ, зашифрованным: расшифровка — его работа.
    // Плате ключ нужен только чтобы показать текст на своём экране.
    blePushPacket(p);
    usbLinkPushPacket(p);   // тот же кадр — настольному приложению по USB

    uint8_t body[EFIR_MAX_PAYLOAD];
    uint8_t len = p.h.len;
    memcpy(body, p.payload, len);

    if (flags & EFIR_FLAG_ENC) {
        // Ключ подбирается тем же кодом, что и на отправке: иначе в криптосети
        // плата пыталась бы расшифровать GCM ключом канала общей сети и молча
        // не показывала бы на экране ничего.
        uint8_t dummy = 0;
        EfirKey key = pickKey(p.h.channel, p.h.dst, &dummy);
        if (!key.ok) return;                  // чужая группа/канал: ретранслировали и забыли

        if (key.gcm) {
            uint8_t plain[EFIR_MAX_PAYLOAD];
            uint32_t counter = 0;
            const int n = efirOpenGcm(key.bytes, p.h, body, len, plain, &counter);
            if (n < 0) return;                // тег не сошёлся: подделка или чужой ключ
            if (!netCounterFresh(p.h.src, counter)) return;   // повтор записанного
            memcpy(body, plain, (size_t)n);
            len = (uint8_t)n;
        } else {
            efirCrypt(key.bytes, p.h, body, len);
        }
    }

    switch (type) {
        case EFIR_T_TEXT: {
            char txt[64];
            const uint8_t n = (len < sizeof(txt) - 1) ? len : (uint8_t)(sizeof(txt) - 1);
            memcpy(txt, body, n); txt[n] = 0;
            char who[16]; snprintf(who, sizeof(who), "%04X", (unsigned)(p.h.src & 0xFFFF));
            uiPushLine(who, txt);
            uiSetSignal(p.rssi, p.snr);
            break;
        }
        case EFIR_T_GEO: {
            if (len < sizeof(EfirGeo)) break;
            EfirGeo g; memcpy(&g, body, sizeof(EfirGeo));
            char txt[48];
            snprintf(txt, sizeof(txt), "точка %.4f %.4f", g.lat_e7 / 1e7, g.lon_e7 / 1e7);
            char who[16]; snprintf(who, sizeof(who), "%04X", (unsigned)(p.h.src & 0xFFFF));
            uiPushLine(who, txt);
            break;
        }
        case EFIR_T_SOS: {
            EfirGeo g; const bool has_geo = (len >= sizeof(EfirGeo));
            if (has_geo) memcpy(&g, body, sizeof(EfirGeo));
            char txt[40] = "";
            if (len > sizeof(EfirGeo)) {
                size_t avail = len - sizeof(EfirGeo);
                uint8_t n = (avail < sizeof(txt) - 1) ? (uint8_t)avail : (uint8_t)(sizeof(txt) - 1);
                memcpy(txt, body + sizeof(EfirGeo), n); txt[n] = 0;
            }
            uiSosAlarm(p.h.src, has_geo ? &g : nullptr, txt);
        #if defined(HAS_LED)
            for (int i = 0; i < 6; i++) { digitalWrite(PIN_LED, i % 2); delay(80); }
        #endif
            break;
        }
        case EFIR_T_BEACON:
            uiSetSignal(p.rssi, p.snr);
            break;
        default: break;
    }
}

// ----------------------------------------------------------------- setup
void setup() {
    Serial.begin(115200);
    delay(200);

    boardPowerOn();
    keyboardInit();                              // клавиатура T-Deck (I2C slave ESP32-C3)
    uiBegin();
    uiSplash();                                  // заставка «ЭФИРНЕТ»

    storageBegin();
    randomSeed(settings().node_id ^ micros());   // разводим задержки ретрансляции у разных узлов

    if (!radioBegin()) {
        uiPushLine("!", "радио не отвечает");
        Serial.println("[FATAL] радиочип не инициализирован — проверьте пины и питание");
        // Работаем дальше: по BLE плата остаётся настраиваемой, и это лучше, чем мёртвый кирпич.
    }
#if defined(HAS_LORA_FEM)
    // Мощность зависит от того, какой усилитель нашёлся, а нашёлся он уже после
    // компиляции. В radioHalInit() стоит безопасный минимум из config.h —
    // здесь поднимаем до значения, дающего на антенне законные 25 мВт.
    // Только при живом радио: гонять SPI к неотвечающему чипу смысла нет.
    else radioHalSetPower(femLegalInputDbm());
#endif

    bleBegin();
    usbLinkBegin();

    xTaskCreatePinnedToCore(radioTask, "radio", 4096, nullptr, 3, nullptr, 1);
    xTaskCreatePinnedToCore([](void *) {         // задача экрана
        for (;;) { uiTick(); vTaskDelay(pdMS_TO_TICKS(1000 / UI_FPS)); }
    }, "ui", 3072, nullptr, 1, nullptr, 0);

    batteryProbe();
    readBattery();
    uiSetBattery(battPct, battExternal);   // иначе экран показывал бы 0% до первого опроса

    // Первый маяк тоже разводим по времени: иначе одновременно включённые модули
    // столкнутся уже на нём, ещё до того как заработает разброс интервала.
    beaconPeriod = (uint32_t)settings().beacon_sec * 1000UL;
    lastBeacon = millis() - (uint32_t)random(0, (long)beaconPeriod + 1);
    rememberCrash();
    Serial.printf("[BOOT] причина перезапуска: %s' + BS + 'n", resetReasonText());
    Serial.printf("[BOOT] ЭФИРНЕТ v%d.%d, плата %s, чип %s, узел %s, батарея %u%% (%.2f В)\n",
                  EFIRNET_FW_MAJOR, EFIRNET_FW_MINOR, BOARD_NAME,
                  radioHalChipName(), settings().name, battPct, battVolts);
    Serial.printf("[MEM] PSRAM: %u байт, Free heap: %u\n",
                  (unsigned)ESP.getPsramSize(), (unsigned)ESP.getFreeHeap());
}

// ------------------------------------------------------------------ loop
// Задача Arduino работает диспетчером: разбирает приёмную очередь и обслуживает периодику.
void loop() {
    EfirPacket p;
    while (xQueueReceive(qUp, &p, 0) == pdTRUE) dispatchPacket(p);

    handleButton();
    keyboardPoll();
    usbLinkPoll();

    const uint32_t now = millis();

    if (now - lastBatt >= BATT_PERIOD_MS) {
        lastBatt = now;
        readBattery();
        uiSetBattery(battPct, battExternal);
    }

    if (now - lastStatus >= STATUS_PERIOD_MS) {
        lastStatus = now;
        uiSetNeighbors(radioNeighbors());
        uiCounters(radioTxCount(), radioRxCount());
        // Подпись режима на экране. Интернет-контура больше нет, поэтому
        // строка отвечает на единственный оставшийся вопрос: в какой сети узел.
        uiSetNetState(network().enabled ? network().name : "ЭФИР", false);
        bleNotifyStatus();
        usbLinkNotifyStatus();
    }

    // Отчёты сканера отдаём отсюда, из главной задачи. Радиозадача их только
    // копит: уведомления NimBLE из посторонней задачи на частоте обзора
    // роняют связь с телефоном по таймауту наблюдения.
    // Команды от телефона разбираем здесь, а не в колбэке Bluetooth.
    bleTick();
    scanPublish();

    // Маяк можно выключить совсем: узел продолжит ретранслировать чужое,
    // но сам о себе объявлять не станет и с карты пропадёт.
    if (settings().beacon_sec != BEACON_OFF && now - lastBeacon >= beaconPeriod) {
        lastBeacon = now;
        radioSendBeacon();          // «я жив» + позиция: так узлы появляются на карте
        // Разброс интервала обязателен. Без него два модуля, включённые одновременно
        // (обычное дело: группа собралась и включила всё разом), уходят в маяк
        // в одну и ту же секунду и не слышат друг друга никогда — приёмник молчит,
        // пока передатчик работает. Проверено на двух платах: синхронный старт
        // давал ноль принятых пакетов при отличном сигнале.
        // Разброс держим долей периода, а не фиксированными секундами: при
        // коротком периоде фиксированные ±15 с ушли бы в минус, при длинном
        // перестали бы разводить узлы вообще.
        const uint32_t base = (uint32_t)settings().beacon_sec * 1000UL;
        beaconPeriod = base + (uint32_t)random(-(long)(base / 4), (long)(base / 4));
    }

    delay(10);
}
