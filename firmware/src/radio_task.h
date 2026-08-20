#pragma once
#include <Arduino.h>
#include "efirnet_proto.h"

/** Ключ и способ шифрования: в общей сети AES-128-CTR, в криптосети AES-256-GCM. */
struct EfirKey {
    uint8_t bytes[32];
    bool    gcm;
    bool    ok;
};

EfirKey pickKey(uint8_t channel, uint32_t dst, uint8_t *extra_flags);

bool radioBegin();
void radioTask(void *arg);

// Постановка кадра в эфир. prio_sos=true — очередь ЧС, она разбирается первой.
bool radioEnqueueRaw(const uint8_t *frame, size_t len, bool prio_sos);

// Сборка + шифрование + постановка в очередь. dst = EFIR_BROADCAST или адрес узла/группы.
bool radioSendPacket(uint8_t type, uint8_t channel, uint32_t dst,
                     const uint8_t *payload, uint8_t len, uint8_t extra_flags = 0);

bool radioSendText(uint8_t channel, uint32_t dst, const char *text);
bool radioSendGeo(uint8_t channel, uint32_t dst, const char *comment);
bool radioSendSos(const char *text);
void radioSendBeacon();

// Приёмная очередь: сюда радио кладёт всё, что предназначено этому узлу.
extern QueueHandle_t qUp;

uint32_t radioTxCount();
uint32_t radioRxCount();
uint8_t  radioNeighbors();

/** Сосед в том виде, в каком его показывает приложение. */
struct EfirNeighborInfo {
    uint32_t id;
    int16_t  rssi;
    float    snr;
    uint8_t  hops;
    uint32_t age_sec;
};
uint8_t  radioNeighborList(EfirNeighborInfo *out, uint8_t max);
bool     radioSeen(uint32_t src, uint16_t msg_id, bool remember);  // общий дедуп для эфира и сети
