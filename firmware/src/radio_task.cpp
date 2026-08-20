#include "radio_task.h"
#include "radio_hal.h"
#include "scanner.h"
#include "config.h"
#include "channels.h"
#include "storage.h"
#include "crypto.h"

// ---------------------------------------------------------------- состояние
struct TxItem { uint8_t buf[EFIR_FRAME_MAX]; uint8_t len; };

QueueHandle_t qUp = nullptr;              // радио -> диспетчер
static QueueHandle_t qTxHi = nullptr;     // ЧС
static QueueHandle_t qTxLo = nullptr;     // всё остальное

static volatile bool rxFlag  = false;
static volatile bool txBusy  = false;     // на время передачи прерывание DIO1 не про нас
static uint32_t txCount = 0, rxCount = 0;
static uint32_t nextTxAllowedMs = 0;      // ограничитель скважности
static uint16_t msgSeq = 0;

struct DedupEntry { uint32_t src; uint16_t id; uint32_t ts; };
static DedupEntry dedup[DEDUP_SIZE];
static uint8_t    dedupPos = 0;

struct Neighbor {
    uint32_t id;
    uint32_t ts;
    int16_t  rssi;
    float    snr;
    uint8_t  hops;      // 0 — слышим напрямую
};
static Neighbor neighbors[NEIGHBOR_MAX];

uint32_t radioTxCount() { return txCount; }
uint32_t radioRxCount() { return rxCount; }

static volatile uint32_t isrCount = 0;   // сколько раз вообще дёрнулась линия DIO1

static void IRAM_ATTR onRadioIrq() {
    isrCount++;
    if (!txBusy) rxFlag = true;           // TxDone приходит по тому же пину — отсекаем
}

// ------------------------------------------------------------- дедупликация
bool radioSeen(uint32_t src, uint16_t msg_id, bool remember) {
    const uint32_t now = millis();
    for (uint8_t i = 0; i < DEDUP_SIZE; i++) {
        if (dedup[i].src == src && dedup[i].id == msg_id && (now - dedup[i].ts) < DEDUP_TTL_MS)
            return true;
    }
    if (remember) {
        dedup[dedupPos] = { src, msg_id, now };
        dedupPos = (uint8_t)((dedupPos + 1) % DEDUP_SIZE);
    }
    return false;
}

static void noteNeighbor(uint32_t id, int16_t rssi, float snr, uint8_t hops) {
    const uint32_t now = millis();
    int free_slot = -1;
    for (uint8_t i = 0; i < NEIGHBOR_MAX; i++) {
        if (neighbors[i].id == id) {
            neighbors[i].ts = now;
            neighbors[i].rssi = rssi;
            neighbors[i].snr = snr;
            neighbors[i].hops = hops;
            return;
        }
        if (neighbors[i].id == 0 && free_slot < 0) free_slot = i;
    }
    if (free_slot >= 0) neighbors[free_slot] = { id, now, rssi, snr, hops };
}

/**
 * Выгрузка таблицы соседей. Приложению нужен не счётчик, а сам список:
 * кого слышно, как хорошо и через сколько ретрансляций. По этому списку
 * человек решает, куда идти за связью.
 */
uint8_t radioNeighborList(EfirNeighborInfo *out, uint8_t max) {
    const uint32_t now = millis();
    uint8_t n = 0;
    for (uint8_t i = 0; i < NEIGHBOR_MAX && n < max; i++) {
        if (!neighbors[i].id) continue;
        if (now - neighbors[i].ts > NEIGHBOR_STALE_MS) { neighbors[i].id = 0; continue; }
        out[n].id      = neighbors[i].id;
        out[n].rssi    = neighbors[i].rssi;
        out[n].snr     = neighbors[i].snr;
        out[n].hops    = neighbors[i].hops;
        out[n].age_sec = (now - neighbors[i].ts) / 1000;
        n++;
    }
    return n;
}

uint8_t radioNeighbors() {
    const uint32_t now = millis();
    uint8_t n = 0;
    for (uint8_t i = 0; i < NEIGHBOR_MAX; i++) {
        if (!neighbors[i].id) continue;
        if (now - neighbors[i].ts > NEIGHBOR_STALE_MS) { neighbors[i].id = 0; continue; }
        n++;
    }
    return n;
}

// ------------------------------------------------------------------ отправка
bool radioEnqueueRaw(const uint8_t *frame, size_t len, bool prio_sos) {
    if (len > EFIR_FRAME_MAX) return false;
    TxItem it;
    memcpy(it.buf, frame, len);
    it.len = (uint8_t)len;
    QueueHandle_t q = prio_sos ? qTxHi : qTxLo;
    return xQueueSend(q, &it, 0) == pdTRUE;
}

// Подбор ключа. В криптосети всё выводится из мастер-ключа сети и шифруется AES-256-GCM,
// поэтому устройство из другой сети не прочитает даже «открытый» канал.
EfirKey pickKey(uint8_t channel, uint32_t dst, uint8_t *extra_flags) {
    EfirKey k{};
    EfirNetwork &net = network();

    if (channel == EFIR_CH_GROUP) {
        EfirGroup *g = storageGroupById(dst);
        if (!g) return k;
        if (g->flags & 0x01) *extra_flags |= EFIR_FLAG_NOGW;   // «только эфир»
        if (net.enabled) {
            efirNetworkGroupKey(net.key, g->name, "", k.bytes);
            k.gcm = true;
        } else {
            memcpy(k.bytes, g->key, 16);
        }
        k.ok = true;
        return k;
    }

    if (net.enabled) {
        String pass = storageGetChannelPass(channel);
        efirNetworkChannelKey(net.key, channel, pass.c_str(), k.bytes);
        k.gcm = true;
        k.ok = true;
        return k;
    }

    k.ok = storageChannelKey(channel, k.bytes);
    return k;
}

bool radioSendPacket(uint8_t type, uint8_t channel, uint32_t dst,
                     const uint8_t *payload, uint8_t len, uint8_t extra_flags) {
    if (len > EFIR_MAX_PAYLOAD) return false;

    EfirHeader h;
    h.magic     = EFIR_MAGIC;
    h.ver_type  = efirMakeVerType(type);
    h.channel   = channel;
    h.src       = settings().node_id;
    h.dst       = dst;
    h.msg_id    = ++msgSeq;
    h.len       = len;
    h.hops      = 0;

    uint8_t flags = extra_flags;
    uint8_t ttl   = (type == EFIR_T_SOS) ? EFIR_TTL_SOS : EFIR_TTL_DEFAULT;
    if (channelFlags(channel) & CH_F_NORELAY) flags |= EFIR_FLAG_NORELAY;

    uint8_t body[EFIR_MAX_PAYLOAD];
    if (len && payload) memcpy(body, payload, len);

    // Канал ЧС не шифруется намеренно: тревогу должен прочитать любой приёмник,
    // включая тот, у которого нет ни одного нашего ключа.
    if (channel != EFIR_CH_SOS && type != EFIR_T_SOS) {
        EfirKey key = pickKey(channel, dst, &flags);
        if (key.ok) {
            flags |= EFIR_FLAG_ENC;
            h.ttl_flags = EFIR_TTLFLAGS(ttl, flags);
            if (key.gcm) {
                uint8_t sealed[EFIR_MAX_PAYLOAD];
                size_t n = efirSealGcm(key.bytes, h, storageNextCounter(), body, len,
                                       sealed, sizeof(sealed));
                if (!n) return false;
                memcpy(body, sealed, n);
                h.len = len = (uint8_t)n;
            } else {
                efirCrypt(key.bytes, h, body, len);   // nonce берётся из заполненного заголовка
            }
        } else if (channel == EFIR_CH_GROUP) {
            return false;                       // группа неизвестна — отправлять нечем
        } else if (channelFlags(channel) & CH_F_ENC) {
            return false;                       // шифрованный канал без ключа
        }
    }
    h.ttl_flags = EFIR_TTLFLAGS(ttl, flags);

    uint8_t frame[EFIR_FRAME_MAX];
    size_t  n = efirSerialize(h, body, frame);
    if (!n) return false;

    radioSeen(h.src, h.msg_id, true);           // свои пакеты не ретранслируем по кругу
    return radioEnqueueRaw(frame, n, type == EFIR_T_SOS);
}

bool radioSendText(uint8_t channel, uint32_t dst, const char *text) {
    size_t n = strlen(text);
    if (n > EFIR_MAX_PAYLOAD) n = EFIR_MAX_PAYLOAD;
    return radioSendPacket(EFIR_T_TEXT, channel, dst, (const uint8_t *)text, (uint8_t)n);
}

bool radioSendGeo(uint8_t channel, uint32_t dst, const char *comment) {
    EfirSettings &s = settings();
    if (s.pos.acc_m == 255 && s.pos.lat_e7 == 0) return false;   // позиции ещё не было

    uint8_t body[EFIR_MAX_PAYLOAD];
    EfirGeo g = s.pos;
    uint32_t age = (millis() - s.pos_ts) / 60000UL;
    g.age_min = (uint8_t)(age > 254 ? 254 : age);
    memcpy(body, &g, sizeof(EfirGeo));

    uint8_t len = sizeof(EfirGeo);
    if (comment && *comment) {
        uint8_t cl = (uint8_t)min(strlen(comment), (size_t)(EFIR_MAX_PAYLOAD - sizeof(EfirGeo)));
        memcpy(body + len, comment, cl);
        len = (uint8_t)(len + cl);
    }
    return radioSendPacket(EFIR_T_GEO, channel, dst, body, len);
}

bool radioSendSos(const char *text) {
    EfirSettings &s = settings();
    uint8_t body[EFIR_MAX_PAYLOAD];
    EfirGeo g = s.pos;
    uint32_t age = s.pos_ts ? (millis() - s.pos_ts) / 60000UL : 255;
    g.age_min = (uint8_t)(age > 254 ? 254 : age);
    memcpy(body, &g, sizeof(EfirGeo));

    uint8_t len = sizeof(EfirGeo);
    const char *t = (text && *text) ? text : "SOS";
    uint8_t tl = (uint8_t)min(strlen(t), (size_t)(EFIR_MAX_PAYLOAD - sizeof(EfirGeo)));
    memcpy(body + len, t, tl);
    len = (uint8_t)(len + tl);

    return radioSendPacket(EFIR_T_SOS, EFIR_CH_SOS, EFIR_BROADCAST, body, len);
}

void radioSendBeacon() {
    EfirSettings &s = settings();
    uint8_t body[EFIR_MAX_PAYLOAD];
    uint8_t i = 0;

    body[i++] = batteryPercent();
    body[i++] = EFIRNET_FW_MAJOR;
    body[i++] = EFIRNET_FW_MINOR;

    const bool has_pos = (s.pos_ts != 0);
    body[i++] = has_pos ? 0x01 : 0x00;
    if (has_pos) {
        EfirGeo g = s.pos;
        uint32_t age = (millis() - s.pos_ts) / 60000UL;
        g.age_min = (uint8_t)(age > 254 ? 254 : age);
        memcpy(body + i, &g, sizeof(EfirGeo));
        i = (uint8_t)(i + sizeof(EfirGeo));
    }
    uint8_t nl = (uint8_t)strlen(s.name);
    body[i++] = nl;
    memcpy(body + i, s.name, nl);
    i = (uint8_t)(i + nl);

    radioSendPacket(EFIR_T_BEACON, EFIR_CH_SYSTEM, EFIR_BROADCAST, body, i);
}

// ------------------------------------------------------------------- приём
static void handleIncoming(const uint8_t *frame, size_t n, int16_t rssi, float snr) {
    EfirPacket p;
    if (!efirParse(frame, n, p)) return;        // чужой или битый кадр
    if (p.h.src == settings().node_id) return;  // собственное эхо

    p.rssi = rssi; p.snr = snr; p.from_radio = true;
    rxCount++;

    if (radioSeen(p.h.src, p.h.msg_id, true)) return;
    noteNeighbor(p.h.src, rssi, snr, p.h.hops);

    const uint8_t flags = EFIR_FLAGS(p.h.ttl_flags);
    const uint8_t ttl   = EFIR_TTL(p.h.ttl_flags);

    // 1) наверх — если это нам (или всем) и мы подписаны
    const bool for_me = (p.h.dst == settings().node_id) || (p.h.dst == EFIR_BROADCAST);
    const bool my_group = EFIR_ADDR_IS_GROUP(p.h.dst) && storageGroupById(p.h.dst) != nullptr;
    const bool subscribed = (p.h.channel <= EFIR_CH_MAX) && (settings().subs & (1UL << p.h.channel));

    if (for_me || my_group || subscribed)
        xQueueSend(qUp, &p, 0);

    // 2) ретрансляция — даже для групп и каналов, которых мы не знаем.
    //    Расшифровать не можем, но перенести дальше обязаны, иначе mesh не работает.
    if (ttl > 0 && !(flags & EFIR_FLAG_NORELAY)) {
        EfirHeader h = p.h;
        h.ttl_flags = EFIR_TTLFLAGS(ttl - 1, flags);
        h.hops      = (uint8_t)(h.hops + 1);

        uint8_t out[EFIR_FRAME_MAX];
        size_t  m = efirSerialize(h, p.payload, out);
        if (m) {
            // Случайная задержка: без неё все соседи, услышавшие пакет одновременно,
            // ретранслируют одновременно и глушат друг друга.
            vTaskDelay(pdMS_TO_TICKS(random(RELAY_DELAY_MIN_MS, RELAY_DELAY_MAX_MS)));
            radioEnqueueRaw(out, m, efirType(h) == EFIR_T_SOS);
        }
    }
}

// -------------------------------------------------------------------- задача
bool radioBegin() {
    qUp   = xQueueCreate(12, sizeof(EfirPacket));
    qTxHi = xQueueCreate(4,  sizeof(TxItem));
    qTxLo = xQueueCreate(12, sizeof(TxItem));
    memset(dedup, 0, sizeof(dedup));
    memset(neighbors, 0, sizeof(neighbors));

    if (!radioHalInit()) return false;
    radioHalSetIrqCallback(onRadioIrq);
    radioHalStartReceive();
    return true;
}

void radioTask(void *arg) {
    uint8_t frame[EFIR_FRAME_MAX];
    for (;;) {
        // Сканер перестраивает радио на чужие профили, поэтому пока он идёт,
        // ни принимать своё, ни передавать нельзя: очередь подождёт.
        if (scanTick()) { vTaskDelay(pdMS_TO_TICKS(5)); continue; }

        // --- приём ---
        if (rxFlag) {
            rxFlag = false;
            size_t n = 0;
            if (radioHalRead(frame, n) == RADIOLIB_ERR_NONE && n)
                handleIncoming(frame, n, (int16_t)radioHalRssi(), radioHalSnr());
            radioHalStartReceive();
        }

        // --- передача с учётом скважности ---
        TxItem it;
        const bool have = (xQueueReceive(qTxHi, &it, 0) == pdTRUE) ||
                          (xQueueReceive(qTxLo, &it, 0) == pdTRUE);
        if (have) {
            const int32_t wait = (int32_t)(nextTxAllowedMs - millis());
            if (wait > 0) vTaskDelay(pdMS_TO_TICKS(wait));

            txBusy = true;
            int16_t st = radioHalTransmit(it.buf, it.len);
            txBusy = false;
            rxFlag = false;                       // сбрасываем TxDone, если он всё же прилетел

            if (st == RADIOLIB_ERR_NONE) {
                txCount++;
                // Скважность 10% = после передачи молчим девять её длительностей.
                const uint32_t toa_ms = radioHalTimeOnAirUs(it.len) / 1000UL;
                nextTxAllowedMs = millis() + toa_ms * (100 / RF_DUTY_PERCENT - 1);
                Serial.printf("[TX] %u Б, эфир %lu мс, всего %lu\n",
                              it.len, (unsigned long)toa_ms, (unsigned long)txCount);
            } else {
                Serial.printf("[RADIO] transmit = %d\n", st);
            }
            radioHalStartReceive();
        }

        // Подстраховка на случай, если прерывание DIO1 не пришло: раз в секунду
        // спрашиваем чип напрямую. На части плат линия DIO1 разведена иначе,
        // чем указано в паспорте, и приём тогда работает только опросом.
        static uint32_t lastPoll = 0;
        if (millis() - lastPoll > 1000) {
            lastPoll = millis();
            if (!txBusy && radioHalHasData()) rxFlag = true;

            // Периодически возвращаем чип в приём. Он может выпасть из режима после
            // сбойной посылки, и снаружи это неотличимо от пустого эфира: узел просто
            // навсегда перестаёт слышать соседей. Пропускаем момент, когда в воздухе
            // уже идёт чужая посылка, чтобы не оборвать её на середине.
            static uint32_t lastRearm = 0;
            if (!txBusy && !rxFlag && (millis() - lastRearm > 5000) && !radioHalAirBusy()) {
                lastRearm = millis();
                radioHalStartReceive();
            }
        }

        vTaskDelay(pdMS_TO_TICKS(5));
    }
}
