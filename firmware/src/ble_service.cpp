#include "ble_service.h"
#include "config.h"
#include "storage.h"
#include "radio_task.h"
#include "scanner.h"
#include "radio_hal.h"
#include "ui_oled.h"
#include <NimBLEDevice.h>
#include <ArduinoJson.h>
#include <esp_random.h>

static NimBLEServer         *srv = nullptr;
static NimBLECharacteristic *chTx = nullptr, *chRx = nullptr, *chSt = nullptr;
static volatile bool         connected = false;
/**
 * Согласованный размер пакета BLE. До согласования телефон обязан принимать
 * только 23 байта, поэтому это и есть безопасное начальное значение.
 */
static volatile uint16_t     mtu = 23;

// Сборщик входящего фрейма: [uint16 len][uint8 kind][данные].
// Нужен потому, что на старых телефонах MTU остаётся 23 байта и запись приходит кусками.
static uint8_t  rxBuf[EFIR_FRAME_MAX + 8];
static uint16_t rxNeed = 0, rxHave = 0;

// Код подключения. У модуля с экраном генерируется заново при каждом включении
// и показывается на дисплее; у модуля без экрана — постоянный, задаётся владельцем
// из приложения. Без кода телефон не установит связь.
static uint32_t pairCode = 0;

uint32_t blePairCode() { return pairCode; }

bool bleConnected() { return connected; }

// Куда отправлять ответ на текущую команду. Разбор команд общий для BLE и USB,
// а вот обратный канал у них разный — поэтому не жёсткая ссылка, а указатель,
// который выставляется перед разбором кадра.
static EfirLinkReply linkReply = nullptr;
static void replyFrame(uint8_t kind, const uint8_t *data, size_t len) {
    if (linkReply) linkReply(kind, data, len);
}

// ---------------------------------------------------------------- отправка
/**
 * Отправка кадра телефону.
 *
 * Здесь было две ошибки, и обе стоили дорого.
 *
 * Первая: буфер на стеке имел размер кадра эфира (226 байт), а длина бралась
 * от вызывающего без проверки. Статус платы вырос до 209 байт плюс имя узла —
 * и модуль с именем подлиннее затирал стек на каждой посылке. Проявлялось это
 * как случайные перезагрузки при подключённом телефоне. По USB того же не было
 * никогда: там в usbSendFrame стоит проверка длины.
 *
 * Вторая: кадр отправлялся одной посылкой независимо от согласованного MTU.
 * Всё, что не влезало, обрезалось стеком, приложение ждало недостающие байты
 * и переставало разбирать поток — «данных нет».
 *
 * Теперь буфер с запасом, длина проверяется, а кадр уходит порциями по MTU.
 * Приложение собирает их обратно само: BleFramer для того и написан.
 */
static void bleSendFrame(uint8_t kind, const uint8_t *data, size_t len) {
    if (!connected || !chTx) return;

    static uint8_t out[1024];
    if (len + 3 > sizeof(out)) {
        Serial.printf("[BLE] кадр %u Б не отправлен: не влезает в буфер\n", (unsigned)len);
        return;
    }
    const uint16_t total = (uint16_t)(len + 1);
    out[0] = (uint8_t)(total & 0xFF);
    out[1] = (uint8_t)(total >> 8);
    out[2] = kind;
    memcpy(out + 3, data, len);

    // Три байта отдаёт заголовок протокола ATT.
    const size_t chunk = (mtu > 3) ? (size_t)(mtu - 3) : 20;
    size_t sent = 0, whole = len + 3;
    while (sent < whole && connected) {
        const size_t n = (whole - sent < chunk) ? (whole - sent) : chunk;
        chTx->setValue(out + sent, n);
        chTx->notify();
        sent += n;
    }
}

void blePushPacket(const EfirPacket &p) {
    uint8_t frame[EFIR_FRAME_MAX];
    size_t n = efirSerialize(p.h, p.payload, frame);
    if (!n) return;

    // Метаданные приёма к пакету не относятся, но телефону они нужны — шлём отдельным JSON.
    bleSendFrame(BLE_KIND_PACKET, frame, n);
    JsonDocument d;
    d["ev"] = "rx"; d["src"] = p.h.src; d["mid"] = p.h.msg_id;
    d["rssi"] = p.rssi; d["snr"] = p.snr; d["hops"] = p.h.hops;
    String s; serializeJson(d, s);
    bleSendFrame(BLE_KIND_JSON, (const uint8_t *)s.c_str(), s.length());
}

/** Произвольное событие телефону. Нужно там, где ответ не привязан к команде. */
void bleNotifyJson(const String &json) {
    bleSendFrame(BLE_KIND_JSON, (const uint8_t *)json.c_str(), json.length());
}

void efirStatusJson(String &out) {
    EfirSettings &s = settings();
    JsonDocument d;
    d["id"]     = s.node_id;
    d["name"]   = s.name;
    d["fw"]     = String(EFIRNET_FW_MAJOR) + "." + String(EFIRNET_FW_MINOR);
    d["board"]  = BOARD_NAME;
    d["chip"]   = radioHalChipName();
    d["ch"]     = s.channel;
    d["group"]  = s.active_group;
    d["subs"]   = s.subs;
    d["batt"]   = batteryPercent();
    d["ext"]    = batteryExternal();     // аккумулятора нет, питание внешнее
    d["nodes"]  = radioNeighbors();
    d["tx"]     = radioTxCount();
    d["rx"]     = radioRxCount();
    d["hasPos"] = (s.pos_ts != 0);
    d["bcn"]    = s.beacon_sec;          // период маяка, 0 — выключен
    d["scan"]   = scanActive();
    // Диагностика (причина перезапуска, аварии) сюда НЕ кладётся намеренно.
    // Это сообщение уходит каждые две секунды, и каждый лишний десяток байт
    // приближает его к пределу пакета BLE. Диагностика спрашивается отдельно
    // командой "diag" — она нужна раз в жизни, а не дважды в секунду.
#if defined(HAS_DISPLAY)
    d["disp"]     = true;
    d["codeSet"]  = true;      // код всегда на экране, задавать нечего
#else
    d["disp"]     = false;
    d["codeSet"]  = (s.pair_code != 0);
#endif
    out = "";
    serializeJson(d, out);
}

void bleNotifyStatus() {
    if (!connected || !chSt) return;
    String out;
    efirStatusJson(out);

    // Уведомление длиннее согласованного пакета до телефона целиком не доедет:
    // стек его обрежет, приложение не разберёт обрезанный JSON и решит, что
    // модуль молчит. Раньше проверки не было, и статус рос незаметно —
    // достаточно было длинного имени узла, чтобы связь стала рваться.
    const size_t limit = (mtu > 3) ? (size_t)(mtu - 3) : 20;
    if (out.length() > limit) {
        static uint32_t lastMoan = 0;
        if (millis() - lastMoan > 10000) {
            lastMoan = millis();
            Serial.printf("[BLE] статус %u Б не влезает в пакет %u Б — урезаю\n",
                          (unsigned)out.length(), (unsigned)limit);
        }
        // Лучше отдать усечённое, чем не отдать ничего: приложение хотя бы
        // увидит, что модуль жив. Разбор всё равно не пройдёт, зато связь цела.
        out.remove(limit);
    }
    chSt->setValue(out);
    chSt->notify();
}

// ----------------------------------------------------------- команды с телефона
static void handleJson(const uint8_t *data, size_t len) {
    JsonDocument d;
    if (deserializeJson(d, data, len)) return;
    const char *cmd = d["cmd"] | "";
    EfirSettings &s = settings();

    if (!strcmp(cmd, "pos")) {
        // Позиция приходит с телефона: собственного GPS у большинства плат нет.
        s.pos.lat_e7  = (int32_t)lround((double)d["lat"] * 1e7);
        s.pos.lon_e7  = (int32_t)lround((double)d["lon"] * 1e7);
        s.pos.alt_m   = (int16_t)(d["alt"] | -32768);
        int acc       = d["acc"] | 255;
        s.pos.acc_m   = (uint8_t)(acc > 255 ? 255 : (acc < 0 ? 255 : acc));
        s.pos.age_min = 0;
        s.pos_ts      = millis();
        storageSaveSettings();

    } else if (!strcmp(cmd, "cfg")) {
        if (d["name"].is<const char *>()) strlcpy(s.name, d["name"], sizeof(s.name));
        if (d["ch"].is<int>())            s.channel = (uint8_t)d["ch"];
        if (d["group"].is<uint32_t>())    s.active_group = d["group"];
        storageSaveSettings();

    } else if (!strcmp(cmd, "sub")) {
        uint8_t ch = d["ch"] | 0;
        bool on = d["on"] | true;
        if (ch != EFIR_CH_SOS && ch <= EFIR_CH_MAX) {   // от ЧС отписаться нельзя
            if (on) s.subs |= (1UL << ch); else s.subs &= ~(1UL << ch);
            storageSaveSettings();
        }

    } else if (!strcmp(cmd, "chpass")) {
        storageSetChannelPass((uint8_t)(d["ch"] | 0), String((const char *)(d["pass"] | "")));

    } else if (!strcmp(cmd, "group")) {
        bool ok = storageGroupAdd(d["name"] | "группа", d["pass"] | "", d["ether"] | true);
        JsonDocument r; r["ev"] = "group"; r["ok"] = ok; r["full"] = (storageGroupCount() >= GROUPS_MAX);
        String o; serializeJson(r, o);
        replyFrame(BLE_KIND_JSON, (const uint8_t *)o.c_str(), o.length());

    } else if (!strcmp(cmd, "net")) {
        // Переход в криптосеть или возврат в общую. Вывод мастер-ключа занимает
        // около полутора секунд — на это время BLE-стек не блокируется, но эфир молчит.
        if (d["off"] | false) {
            storageNetworkOff();
            radioHalApplyNetwork(0, 0, 0);
        } else {
            const char *nm = d["name"] | "";
            const char *pw = d["pass"] | "";
            float freq = d["freq"] | 0.0f;
            int pwr = d["pwr"] | 14;
            if (nm[0] && storageNetworkSet(nm, pw, freq, (int8_t)pwr)) {
                EfirNetwork &n = network();
                radioHalApplyNetwork(n.freq_mhz, n.syncword, n.power_dbm);
            }
        }
        JsonDocument r;
        r["ev"] = "net";
        r["on"] = network().enabled;
        r["name"] = network().name;
        r["freq"] = network().freq_mhz;
        String o; serializeJson(r, o);
        replyFrame(BLE_KIND_JSON, (const uint8_t *)o.c_str(), o.length());

    } else if (!strcmp(cmd, "paircode")) {
        // Задать постоянный код подключения. Нужен модулям без экрана: показать
        // случайный код им негде, поэтому владелец назначает его сам.
        const uint32_t code = (uint32_t)(d["code"] | 0);
        JsonDocument r;
        r["ev"] = "paircode";
        if (code >= 100000UL && code <= 999999UL) {
            settings().pair_code = code;
            storageSaveSettings();
            NimBLEDevice::setSecurityPasskey(code);   // подействует со следующего сопряжения
            pairCode = code;
            Serial.printf("[BLE] задан постоянный код подключения: %06lu\n", (unsigned long)code);
            r["ok"] = true;
        } else {
            r["ok"] = false;
            r["err"] = "код должен быть из шести цифр";
        }
        String o; serializeJson(r, o);
        replyFrame(BLE_KIND_JSON, (const uint8_t *)o.c_str(), o.length());

    } else if (!strcmp(cmd, "pwr")) {
        // Мощность передатчика. Прошивка выполняет команду как есть; предупреждение
        // о допустимом пределе и подтверждение — на стороне приложения, потому что
        // именно там пользователь видит выбранный диапазон.
        int dbm = d["dbm"] | RF_POWER_DBM;
        if (radioHalSetPower((int8_t)dbm)) {
            settings().tx_power = (int8_t)dbm;
            storageSaveSettings();
        }

    } else if (!strcmp(cmd, "delgroup")) {
        storageGroupDel((uint32_t)(d["id"] | 0));

    } else if (!strcmp(cmd, "sos")) {
        radioSendSos(d["text"] | "SOS");

    } else if (!strcmp(cmd, "geo")) {
        radioSendGeo((uint8_t)(d["ch"] | s.channel), (uint32_t)(d["dst"] | EFIR_BROADCAST),
                     d["text"] | "");

    } else if (!strcmp(cmd, "clearalarm")) {
        uiClearAlarm();

    } else if (!strcmp(cmd, "beacon")) {
        // Период маяка. Ноль выключает объявления совсем; остальное зажимаем
        // в границы: слишком частый маяк забивает общий эфир, слишком редкий
        // выводит узел из таблиц соседей, и он пропадает с карты живым.
        int sec = d["sec"] | (int)settings().beacon_sec;
        if (sec != BEACON_OFF) {
            if (sec < BEACON_MIN_SEC) sec = BEACON_MIN_SEC;
            if (sec > BEACON_MAX_SEC) sec = BEACON_MAX_SEC;
        }
        settings().beacon_sec = (uint16_t)sec;
        storageSaveSettings();
        Serial.printf("[CMD] период маяка %d с\n", sec);

    } else if (!strcmp(cmd, "reboot")) {
        // Перезагрузка без потери настроек — не путать с "reset", который
        // стирает NVS. Отвечаем ДО перезапуска: после него отвечать будет некому.
        replyFrame(BLE_KIND_JSON, (const uint8_t *)"{\"ev\":\"reboot\"}", 16);
        Serial.println("[CMD] перезагрузка по команде из приложения");
        delay(200);                     // успеть выпустить кадр в эфир BLE
        ESP.restart();

    } else if (!strcmp(cmd, "scan")) {
        // Сканер эфира. Пока он идёт, узел не слышит свою сеть — приложение
        // обязано сказать об этом человеку, здесь мы просто выполняем.
        const char *m = d["mode"] | "off";
        if (!strcmp(m, "rssi"))      scanStart(SCAN_RSSI);
        else if (!strcmp(m, "nets")) scanStart(SCAN_NETS);
        else                         scanStop();

    } else if (!strcmp(cmd, "diag")) {
        JsonDocument r;
        r["ev"]     = "diag";
        r["rst"]    = efirResetReason();
        r["crash"]  = storageLastCrash();
        r["crashn"] = storageCrashCount();
        r["heap"]   = (uint32_t)ESP.getFreeHeap();
        r["uptime"] = (uint32_t)(millis() / 1000);
        String out; serializeJson(r, out);
        replyFrame(BLE_KIND_JSON, (const uint8_t *)out.c_str(), out.length());

    } else if (!strcmp(cmd, "nodes")) {
        // Список услышанных узлов с подробностями. Счётчик соседей в статусе
        // отвечает «сколько», а человеку нужно «кто и насколько хорошо слышно».
        EfirNeighborInfo list[NEIGHBOR_MAX];
        const uint8_t n = radioNeighborList(list, NEIGHBOR_MAX);
        JsonDocument r;
        r["ev"] = "nodes";
        JsonArray arr = r["list"].to<JsonArray>();
        for (uint8_t i = 0; i < n; i++) {
            JsonObject o = arr.add<JsonObject>();
            o["id"]   = list[i].id;
            o["rssi"] = list[i].rssi;
            o["snr"]  = list[i].snr;
            o["hops"] = list[i].hops;
            o["age"]  = list[i].age_sec;
        }
        String out; serializeJson(r, out);
        replyFrame(BLE_KIND_JSON, (const uint8_t *)out.c_str(), out.length());

    } else if (!strcmp(cmd, "reset")) {
        storageFactoryReset();
    }
    bleNotifyStatus();
}

void efirLinkHandleFrame(uint8_t kind, const uint8_t *data, size_t len, EfirLinkReply reply) {
    linkReply = reply;
    if (kind == BLE_KIND_PACKET) {
        EfirPacket p;
        if (!efirParse(data, len, p)) return;
        radioSeen(p.h.src, p.h.msg_id, true);
        radioEnqueueRaw(data, len, efirType(p.h) == EFIR_T_SOS);
    } else if (kind == BLE_KIND_JSON) {
        handleJson(data, len);
    }
    linkReply = nullptr;
}

// Очередь кадров от телефона. Одного места хватает: команды приходят по нажатию
// человека, а не потоком, и главный цикл разбирает их быстрее, чем они поступают.
// Если всё же пришло раньше, чем разобрали предыдущее, — теряем новое и говорим
// об этом в журнал, но не портим память.
static uint8_t  qBuf[EFIR_FRAME_MAX + 8];
static volatile uint16_t qLen = 0;
static volatile bool     qBusy = false;

static void queueFrame(const uint8_t *data, uint16_t len) {
    if (qLen || len > sizeof(qBuf)) {
        Serial.println("[BLE] очередь занята — команда потеряна");
        return;
    }
    qBusy = true;
    memcpy(qBuf, data, len);
    qLen = len;
    qBusy = false;
}

static void handleFrame(uint8_t kind, const uint8_t *data, size_t len) {
    linkReply = bleSendFrame;
    if (kind == BLE_KIND_PACKET) {
        // Телефон уже собрал и зашифровал кадр сам — плата только выпускает его в эфир.
        EfirPacket p;
        if (!efirParse(data, len, p)) return;
        radioSeen(p.h.src, p.h.msg_id, true);
        radioEnqueueRaw(data, len, efirType(p.h) == EFIR_T_SOS);
    } else if (kind == BLE_KIND_JSON) {
        handleJson(data, len);
    }
}

/**
 * Разбор отложенной команды. Вызывается из главной задачи — и только оттуда.
 *
 * Всё, что делает обработка команды (ответ уведомлением, перестройка радио,
 * запись в NVS), должно происходить в обычной задаче, а не в колбэке стека
 * Bluetooth. Стек к такому не готов, и плата перезагружается.
 */
void bleTick() {
    if (!qLen || qBusy) return;
    const uint16_t n = qLen;
    handleFrame(qBuf[0], qBuf + 1, n - 1);
    qLen = 0;
}

class RxCallbacks : public NimBLECharacteristicCallbacks {
    void onWrite(NimBLECharacteristic *c) override {
        std::string v = c->getValue();
        const uint8_t *p = (const uint8_t *)v.data();
        size_t n = v.size();

        while (n) {
            if (rxNeed == 0) {                       // начало нового фрейма
                if (n < 2) return;
                rxNeed = (uint16_t)(p[0] | (p[1] << 8));
                if (rxNeed == 0 || rxNeed > sizeof(rxBuf)) { rxNeed = 0; return; }
                p += 2; n -= 2; rxHave = 0;
            }
            size_t take = min((size_t)(rxNeed - rxHave), n);
            memcpy(rxBuf + rxHave, p, take);
            rxHave = (uint16_t)(rxHave + take);
            p += take; n -= take;

            if (rxHave == rxNeed) {
                // Раньше команда разбиралась прямо здесь. Здесь — это внутри
                // обработчика записи NimBLE, то есть в задаче стека Bluetooth.
                // Оттуда мы и отвечали уведомлениями, и трогали радио, и писали
                // NVS. Измерено на живых платах: те же команды, пришедшие
                // по USB (то есть исполненные в главной задаче), проходят
                // шестнадцать циклов подряд без единого сбоя, а пришедшие
                // по Bluetooth роняют модуль. Разница только в задаче.
                //
                // Поэтому здесь мы лишь откладываем кадр, а разбирает его
                // главная задача в bleTick().
                queueFrame(rxBuf, rxNeed);
                rxNeed = rxHave = 0;
            }
        }
    }
};

class SrvCallbacks : public NimBLEServerCallbacks {
    void onConnect(NimBLEServer *s) override {
        Serial.println("[BLE] телефон подключается, ожидаю код");
    }
    void onMTUChange(uint16_t newMtu, ble_gap_conn_desc *desc) override {
        mtu = newMtu;
        Serial.printf("[BLE] размер пакета согласован: %u\n", (unsigned)newMtu);
    }

    void onDisconnect(NimBLEServer *s) override {
        connected = false;
        mtu = 23;                                    // следующий телефон согласует заново
        rxNeed = rxHave = 0;
        uiSetPairCode(pairCode, true);               // код снова на экране
        NimBLEDevice::startAdvertising();            // иначе после отключения плата пропадёт из эфира
        Serial.println("[BLE] телефон отключён");
    }

    /** Мы — сторона, которая показывает код. Возвращаем тот, что на экране. */
    uint32_t onPassKeyRequest() override {
        Serial.printf("[BLE] запрошен код подключения: %06lu\n", (unsigned long)pairCode);
        return pairCode;
    }

    void onAuthenticationComplete(ble_gap_conn_desc *desc) override {
        if (!desc->sec_state.encrypted) {
            Serial.println("[BLE] код не подошёл — связь отклонена");
            NimBLEDevice::getServer()->disconnect(desc->conn_handle);
            return;
        }
        connected = true;
        uiSetPairCode(0, false);                     // код с экрана убираем
        Serial.println("[BLE] телефон подключён, код принят");
    }
};

void bleBegin() {
    // Имя в рекламе — короткое и латиницей. Кириллическое «Узел-CE50» занимает
    // 13 байт из 31 доступных, и вместе со 128-битным UUID реклама перестаёт
    // помещаться: телефон видит либо имя, либо сервис, но не оба сразу.
    // Человеческое имя узла приложение всё равно получает в JSON-статусе.
    char advName[20];
    snprintf(advName, sizeof(advName), "EFIRNET-%04X", (unsigned)(settings().node_id & 0xFFFF));
    NimBLEDevice::init(advName);
    NimBLEDevice::setMTU(BLE_MTU_WANTED);
    NimBLEDevice::setPower(ESP_PWR_LVL_P9);

#if defined(HAS_DISPLAY)
    // Есть экран — новый код при каждом включении: если модуль побывал в чужих
    // руках, старая договорённость перестаёт работать сама собой.
    pairCode = (uint32_t)esp_random() % 1000000UL;
    if (pairCode < 100000UL) pairCode += 100000UL;   // всегда ровно шесть цифр
#else
    // Экрана нет, показать случайный код негде. Первое подключение идёт по заводскому,
    // дальше действует тот, что владелец задал из приложения.
    pairCode = settings().pair_code ? settings().pair_code : PAIR_CODE_FIRST;
    if (!settings().pair_code) {
        Serial.println("[BLE] код не задан, действует заводской — задайте свой в приложении");
    }
#endif

    // bonding — телефон запомнит связь и не будет спрашивать код каждый раз;
    // mitm — код обязателен, иначе сопряжение проходит молча и защиты нет;
    // sc — защищённое соединение LE Secure Connections.
    NimBLEDevice::setSecurityAuth(true, true, true);
    NimBLEDevice::setSecurityIOCap(BLE_HS_IO_DISPLAY_ONLY);
    NimBLEDevice::setSecurityPasskey(pairCode);
    Serial.printf("[BLE] код подключения: %06lu\n", (unsigned long)pairCode);

    srv = NimBLEDevice::createServer();
    srv->setCallbacks(new SrvCallbacks());

    // Флаги _AUTHEN означают: доступ только по подтверждённой кодом связи.
    // Без них сопряжение было бы формальностью — читать и писать смог бы любой.
    NimBLEService *svc = srv->createService(BLE_SVC_UUID);
    chTx = svc->createCharacteristic(BLE_CHR_TX_UUID,
                                     NIMBLE_PROPERTY::NOTIFY | NIMBLE_PROPERTY::READ_AUTHEN);
    chRx = svc->createCharacteristic(BLE_CHR_RX_UUID,
                                     NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_AUTHEN);
    chSt = svc->createCharacteristic(BLE_CHR_ST_UUID,
                                     NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::READ_AUTHEN |
                                     NIMBLE_PROPERTY::NOTIFY);
    chRx->setCallbacks(new RxCallbacks());
    svc->start();

    uiSetPairCode(pairCode, true);       // показываем код на экране модуля

    NimBLEAdvertising *adv = NimBLEDevice::getAdvertising();
    adv->addServiceUUID(BLE_SVC_UUID);
    adv->setScanResponse(true);          // имя уходит в scan response, UUID остаётся в рекламе
    adv->setMinInterval(160);            // 100 мс — модуль находится быстро
    adv->setMaxInterval(320);            // 200 мс
    adv->start();
    Serial.printf("[BLE] сервер ЭФИРНЕТ поднят, реклама «%s»\n", advName);
}
