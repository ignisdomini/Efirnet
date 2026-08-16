#pragma once
#include <Arduino.h>
#include "efirnet_proto.h"
// ЭФИРНЕТ — вывод ключей и шифрование payload.
// Заголовок пакета НИКОГДА не шифруется: без него ретранслятор не сможет
// принять решение о пересылке, и mesh перестанет существовать.

void efirDeriveChannelKey(uint8_t channel, const char *passphrase, uint8_t key[16]);
void efirDeriveGroup(const char *name, const char *passphrase,
                     uint32_t *group_id, uint8_t key[16]);

// AES-128-CTR — шифрование и расшифровка это одна и та же операция.
// nonce = src(4) | msg_id(2) | channel(1) | dst(4) | 0x00 x5
void efirCrypt(const uint8_t key[16], const EfirHeader &h, uint8_t *data, size_t len);

// Первые 8 байт HMAC-SHA256 — для проверки команд типа EFIR_T_ADMIN.
void efirHmac8(const uint8_t key[16], const uint8_t *data, size_t len, uint8_t out[8]);

// ---------------------------------------------------------------- криптосети
// Мастер-ключ сети. PBKDF2 в 100 000 итераций занимает ~1.5 с на ESP32-S3 —
// делается один раз при настройке, зато перебор слабой фразы дорожает в 100 000 раз.
void efirNetworkKey(const char *name, const char *passphrase, uint8_t key32[32]);

// Подключи внутри сети: даже «открытый» канал недоступен из другой сети.
void efirNetworkChannelKey(const uint8_t net[32], uint8_t channel, const char *pass, uint8_t out32[32]);
void efirNetworkGroupKey(const uint8_t net[32], const char *name, const char *pass, uint8_t out32[32]);

// Синхрослово радиомодуля из мастер-ключа: чужая сеть такие кадры не примет вовсе.
uint16_t efirNetworkSyncword(const uint8_t net[32]);

#define EFIR_GCM_TAG   8      // урезанный тег: полные 16 стоили бы ещё 8 байт эфира
#define EFIR_GCM_CTR   4      // счётчик передаётся открыто — он нужен до расшифровки

// Нагрузка криптосети: [счётчик 4 Б][шифртекст][тег 8 Б].
// Возвращает итоговую длину или 0 при ошибке.
size_t efirSealGcm(const uint8_t key32[32], const EfirHeader &h, uint32_t counter,
                   const uint8_t *plain, size_t len, uint8_t *out, size_t outCap);

// Возвращает длину открытого текста или -1, если тег не сошёлся (подделка или чужой ключ).
int efirOpenGcm(const uint8_t key32[32], const EfirHeader &h,
                const uint8_t *sealed, size_t len, uint8_t *out, uint32_t *counterOut);
