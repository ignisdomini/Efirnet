#include "usb_link.h"
#include "ble_service.h"
#include "config.h"
#include <ArduinoJson.h>

// ---------------------------------------------------------------------------
//  Рамки в потоке, где уже живут логи
//
//  По этому же порту прошивка печатает человекочитаемые строки, и настольное
//  приложение должно уметь отличить кадр от лога. Решение — COBS: кодировка
//  гарантирует, что внутри кадра не встретится нулевой байт, а логи — обычный
//  UTF-8, где нуля тоже нет. Значит нуль однозначно означает границу кадра.
//
//  Формат: 0x00 | COBS(kind, данные) | 0x00. Ноль ставится и перед кадром:
//  если клиент подключился в середине печати лога, он не примет обрывок строки
//  за начало кадра, а просто выбросит мусор до первого нуля.
// ---------------------------------------------------------------------------

static uint8_t  rxRaw[EFIR_FRAME_MAX + 16];   // накопитель COBS-блока
static size_t   rxLen = 0;
static bool     overflow = false;             // блок не влез: досматриваем до нуля и выбрасываем
static uint32_t lastSeen = 0;                 // когда последний раз приходила команда

/** COBS: кодирует так, что нулевых байтов на выходе нет. */
static size_t cobsEncode(const uint8_t *in, size_t len, uint8_t *out) {
    size_t rd = 0, wr = 1, code_i = 0;
    uint8_t code = 1;
    while (rd < len) {
        if (in[rd] == 0) {
            out[code_i] = code;
            code_i = wr++;
            code = 1;
            rd++;
        } else {
            out[wr++] = in[rd++];
            if (++code == 0xFF) {             // максимум 254 ненулевых подряд
                out[code_i] = code;
                code_i = wr++;
                code = 1;
            }
        }
    }
    out[code_i] = code;
    return wr;
}

/** Обратное преобразование. Возвращает 0, если блок битый. */
static size_t cobsDecode(const uint8_t *in, size_t len, uint8_t *out, size_t outMax) {
    size_t rd = 0, wr = 0;
    while (rd < len) {
        uint8_t code = in[rd++];
        if (code == 0) return 0;
        for (uint8_t i = 1; i < code; i++) {
            if (rd >= len || wr >= outMax) return 0;
            out[wr++] = in[rd++];
        }
        // Ноль дописывается после группы, кроме случая полной группы 0xFF
        // и кроме самого конца блока.
        if (code != 0xFF && rd < len) {
            if (wr >= outMax) return 0;
            out[wr++] = 0;
        }
    }
    return wr;
}

static void usbSendFrame(uint8_t kind, const uint8_t *data, size_t len) {
    if (len > EFIR_FRAME_MAX) return;
    uint8_t plain[EFIR_FRAME_MAX + 4];
    plain[0] = kind;
    memcpy(plain + 1, data, len);

    uint8_t enc[EFIR_FRAME_MAX + 16];
    size_t n = cobsEncode(plain, len + 1, enc);

    const uint8_t zero = 0;
    Serial.write(&zero, 1);
    Serial.write(enc, n);
    Serial.write(&zero, 1);
}

bool usbLinkActive() { return lastSeen && (millis() - lastSeen < 15000UL); }

void usbLinkBegin() {
    rxLen = 0;
    overflow = false;
    lastSeen = 0;
}

void usbLinkPushPacket(const EfirPacket &p) {
    // Кадр отдаём как есть, шифртекстом: расшифровка — работа приложения.
    // Метаданные приёма идут отдельным JSON, как и по Bluetooth.
    if (!usbLinkActive()) return;
    uint8_t frame[EFIR_FRAME_MAX];
    size_t n = efirSerialize(p.h, p.payload, frame);
    if (!n) return;
    usbSendFrame(BLE_KIND_PACKET, frame, n);

    JsonDocument d;
    d["ev"] = "rx"; d["src"] = p.h.src; d["mid"] = p.h.msg_id;
    d["rssi"] = p.rssi; d["snr"] = p.snr; d["hops"] = p.h.hops;
    String s; serializeJson(d, s);
    usbSendFrame(BLE_KIND_JSON, (const uint8_t *)s.c_str(), s.length());
}

void usbLinkNotifyJson(const String &json) {
    if (!usbLinkActive()) return;
    usbSendFrame(BLE_KIND_JSON, (const uint8_t *)json.c_str(), json.length());
}

void usbLinkNotifyStatus() {
    if (!usbLinkActive()) return;
    String out;
    efirStatusJson(out);
    usbSendFrame(BLE_KIND_JSON, (const uint8_t *)out.c_str(), out.length());
}

static void handleBlock() {
    uint8_t plain[EFIR_FRAME_MAX + 4];
    size_t n = cobsDecode(rxRaw, rxLen, plain, sizeof(plain));
    rxLen = 0;
    if (n < 1) return;                     // мусор или обрывок лога — молча выбрасываем

    lastSeen = millis();
    efirLinkHandleFrame(plain[0], plain + 1, n - 1, usbSendFrame);
    usbLinkNotifyStatus();                 // клиент всегда видит результат команды
}

void usbLinkPoll() {
    while (Serial.available()) {
        int c = Serial.read();
        if (c < 0) return;

        if (c == 0) {                      // граница кадра
            if (overflow) { overflow = false; rxLen = 0; continue; }
            if (rxLen) handleBlock();
            continue;
        }
        if (rxLen >= sizeof(rxRaw)) {      // длиннее максимального кадра быть не может
            overflow = true;
            continue;
        }
        rxRaw[rxLen++] = (uint8_t)c;
    }
}
