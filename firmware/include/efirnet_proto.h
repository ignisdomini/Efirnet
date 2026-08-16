#pragma once
// ============================================================================
//  ЭФИРНЕТ — описание протокола EFIRNET/1.
//  ЭТОТ ФАЙЛ — ЕДИНЫЙ КОНТРАКТ. Его зеркала:
//    Android: proto/EfirPacket.kt   (ByteBuffer LITTLE_ENDIAN)
//    Сервер:  inc/EfirPacket.php    (pack/unpack, формат 'V' = uint32 LE)
//  Любое изменение здесь обязано быть повторено в обоих зеркалах.
// ============================================================================
#include <stdint.h>
#include <string.h>
#include <stddef.h>

#define EFIR_MAGIC        0xE7
#define EFIR_VERSION      0x01
#define EFIR_HDR_SIZE     16
#define EFIR_TAIL_SIZE    2                 // CRC16
#define EFIR_MAX_PAYLOAD  200
#define EFIR_FRAME_MAX    (EFIR_HDR_SIZE + EFIR_MAX_PAYLOAD + EFIR_TAIL_SIZE)  // 218

#define EFIR_BROADCAST    0xFFFFFFFFu
#define EFIR_CH_SYSTEM    0                 // beacon / nodeinfo / позиции
#define EFIR_CH_SOS       1                 // ЧС: постоянный, отключить нельзя
#define EFIR_CH_MAX       25
#define EFIR_CH_GROUP     26                // приватные группы (адрес группы — в dst)

// Адресное пространство dst:
//   0x00000000..0x7FFFFFFF — узлы   (старший бит ID узла принудительно сброшен)
//   0x80000000..0xFFFFFFFE — группы (старший бит установлен)
//   0xFFFFFFFF             — широковещательный
#define EFIR_ADDR_IS_GROUP(a) ((((a) & 0x80000000u) != 0u) && ((a) != EFIR_BROADCAST))

// ---- типы пакетов (младшие 4 бита ver_type) ----
enum : uint8_t {
    EFIR_T_BEACON   = 0x0,
    EFIR_T_TEXT     = 0x1,
    EFIR_T_ACK      = 0x2,
    EFIR_T_NODEINFO = 0x3,
    EFIR_T_CHANINFO = 0x4,
    EFIR_T_ADMIN    = 0x5,
    EFIR_T_OTA_NOTE = 0x6,
    EFIR_T_PING     = 0x7,
    EFIR_T_PONG     = 0x8,
    EFIR_T_GEO      = 0x9,
    EFIR_T_SOS      = 0xA,
    EFIR_T_RAW      = 0xF
};

// ---- байт ttl_flags: биты 7..5 — TTL (0..7), биты 4..0 — флаги ----
#define EFIR_TTL(b)          (uint8_t)(((b) >> 5) & 0x07)
#define EFIR_FLAGS(b)        (uint8_t)((b) & 0x1F)
#define EFIR_TTLFLAGS(t, f)  (uint8_t)(((uint8_t)((t) & 0x07) << 5) | ((uint8_t)(f) & 0x1F))

#define EFIR_FLAG_ENC      0x01
#define EFIR_FLAG_ACK_REQ  0x02
#define EFIR_FLAG_GW       0x04   // пакет уже прошёл через шлюз (антипетля LoRa <-> HTTP)
#define EFIR_FLAG_NORELAY  0x08   // не ретранслировать по LoRa
#define EFIR_FLAG_NOGW     0x10   // «только эфир»: шлюзу запрещено выпускать наружу

#define EFIR_TTL_DEFAULT   3
#define EFIR_TTL_SOS       7

#pragma pack(push, 1)
typedef struct {
    uint8_t  magic;      // 0xE7
    uint8_t  ver_type;   // старшие 4 бита — версия, младшие — тип
    uint8_t  channel;    // 0..26
    uint8_t  ttl_flags;
    uint32_t src;        // LE
    uint32_t dst;        // LE
    uint16_t msg_id;     // LE
    uint8_t  len;        // длина payload
    uint8_t  hops;
} EfirHeader;            // ровно 16 байт

typedef struct {
    int32_t lat_e7;      // широта  x 1e7
    int32_t lon_e7;      // долгота x 1e7
    int16_t alt_m;       // -32768 = нет данных
    uint8_t acc_m;       // точность, м (255 = неизвестна)
    uint8_t age_min;     // возраст фикса, мин (255 = давно)
} EfirGeo;               // 12 байт
#pragma pack(pop)

static_assert(sizeof(EfirHeader) == EFIR_HDR_SIZE, "EfirHeader должен быть ровно 16 байт");
static_assert(sizeof(EfirGeo) == 12, "EfirGeo должен быть ровно 12 байт");

// Разобранный пакет + метаданные приёма (по эфиру не передаются).
typedef struct {
    EfirHeader h;
    uint8_t    payload[EFIR_MAX_PAYLOAD];
    int16_t    rssi;
    float      snr;
    bool       from_radio;   // true — принят из эфира, false — из BLE/сети
} EfirPacket;

// ---- CRC16-CCITT (0x1021, init 0xFFFF) ----
static inline uint16_t efirCrc16(const uint8_t *d, size_t n) {
    uint16_t crc = 0xFFFF;
    for (size_t i = 0; i < n; i++) {
        crc ^= (uint16_t)d[i] << 8;
        for (uint8_t b = 0; b < 8; b++)
            crc = (crc & 0x8000) ? (uint16_t)((crc << 1) ^ 0x1021) : (uint16_t)(crc << 1);
    }
    return crc;
}

static inline uint8_t efirType(const EfirHeader &h)    { return (uint8_t)(h.ver_type & 0x0F); }
static inline uint8_t efirVersion(const EfirHeader &h) { return (uint8_t)(h.ver_type >> 4); }
static inline uint8_t efirMakeVerType(uint8_t type)    { return (uint8_t)((EFIR_VERSION << 4) | (type & 0x0F)); }

// Сборка кадра в буфер (нужно >= EFIR_FRAME_MAX). Возвращает длину кадра или 0 при ошибке.
static inline size_t efirSerialize(const EfirHeader &h, const uint8_t *payload, uint8_t *out) {
    if (h.len > EFIR_MAX_PAYLOAD) return 0;
    memcpy(out, &h, EFIR_HDR_SIZE);
    if (h.len && payload) memcpy(out + EFIR_HDR_SIZE, payload, h.len);
    size_t n = EFIR_HDR_SIZE + h.len;
    uint16_t crc = efirCrc16(out, n);
    out[n]     = (uint8_t)(crc & 0xFF);        // CRC little-endian
    out[n + 1] = (uint8_t)(crc >> 8);
    return n + EFIR_TAIL_SIZE;
}

// Разбор кадра. Проверяет длину, magic, версию и CRC. Возвращает false, если кадр не наш.
static inline bool efirParse(const uint8_t *in, size_t n, EfirPacket &p) {
    if (n < EFIR_HDR_SIZE + EFIR_TAIL_SIZE || n > EFIR_FRAME_MAX) return false;
    memcpy(&p.h, in, EFIR_HDR_SIZE);
    if (p.h.magic != EFIR_MAGIC)            return false;
    if (efirVersion(p.h) != EFIR_VERSION)   return false;
    if (p.h.len > EFIR_MAX_PAYLOAD)         return false;
    if ((size_t)(EFIR_HDR_SIZE + p.h.len + EFIR_TAIL_SIZE) != n) return false;

    uint16_t got  = (uint16_t)in[n - 2] | ((uint16_t)in[n - 1] << 8);
    uint16_t calc = efirCrc16(in, n - EFIR_TAIL_SIZE);
    if (got != calc) return false;

    if (p.h.len) memcpy(p.payload, in + EFIR_HDR_SIZE, p.h.len);
    p.rssi = 0; p.snr = 0; p.from_radio = false;
    return true;
}
