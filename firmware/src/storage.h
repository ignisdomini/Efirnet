#pragma once
#include <Arduino.h>
#include "efirnet_proto.h"
#include "config.h"

// ЭФИРНЕТ — всё, что переживает перезагрузку, живёт в NVS.

struct EfirGroup {
    uint32_t id;                        // адрес группы (старший бит = 1)
    uint8_t  key[16];
    char     name[GROUP_NAME_MAX];
    uint8_t  flags;                     // бит0 — «только эфир» (NOGW)
};

/**
 * Криптосеть: отдельная сеть на своей частоте со своим синхрословом.
 * Мастер-ключ считается один раз (PBKDF2, ~1.5 с) и лежит в NVS готовым —
 * пересчитывать его при каждой загрузке было бы полторы секунды чёрного экрана.
 */
struct EfirNetwork {
    bool     enabled;
    char     name[NET_NAME_MAX];
    uint8_t  key[32];
    uint16_t syncword;
    float    freq_mhz;
    int8_t   power_dbm;
    uint32_t counter;              // монотонный, не сбрасывается при перезагрузке
};

struct EfirSettings {
    uint32_t node_id;                   // из MAC, старший бит сброшен
    char     name[24];
    uint8_t  channel;                   // текущий канал 1..25 или 26 (группа)
    uint32_t active_group;              // если channel == 26
    uint32_t subs;                      // битовая маска подписок на каналы 0..25
    EfirGeo  pos;                       // последняя известная позиция (приходит с телефона)
    uint32_t pos_ts;                    // millis() последнего обновления позиции
    int8_t   tx_power;                  // мощность передатчика, дБм
    /**
     * Период маяка в секундах. 0 — не объявлять о себе вовсе.
     * Влияет на всё сразу: заметность узла на карте, расход батареи и долю
     * занятого эфира, поэтому вынесен в настройки, а не зашит константой.
     */
    uint16_t beacon_sec;
    /**
     * Постоянный код подключения для модулей без экрана. 0 — не задан, действует
     * заводской код первого подключения. У модулей с экраном не используется:
     * там код генерируется заново при каждом включении и показывается на дисплее.
     */
    uint32_t pair_code;
};

void          storageBegin();
EfirSettings &settings();
void          storageSaveSettings();

/** Отложить причину аварии, чтобы её можно было прочитать после перезагрузки. */
void        storageNoteCrash(const char *reason);
const char *storageLastCrash();
uint16_t    storageCrashCount();

// Парольные фразы каналов (для CH_F_ENC). Пустая строка = ключ не задан.
String  storageGetChannelPass(uint8_t ch);
void    storageSetChannelPass(uint8_t ch, const String &pass);
bool    storageChannelKey(uint8_t ch, uint8_t key[16]);   // false, если канал открытый или без ключа

// Приватные группы (до GROUPS_MAX штук — лимит NVS, а не протокола).
uint8_t     storageGroupCount();
EfirGroup  *storageGroupAt(uint8_t idx);
EfirGroup  *storageGroupById(uint32_t id);
bool        storageGroupAdd(const char *name, const char *passphrase, bool ether_only);
bool        storageGroupDel(uint32_t id);

// Криптосеть. Активной может быть только одна: модуль физически не слушает две частоты.
EfirNetwork &network();
bool storageNetworkSet(const char *name, const char *passphrase, float freqMhz, int8_t powerDbm);
void storageNetworkOff();
uint32_t storageNextCounter();          // счётчик отправителя против повтора записанного

void storageFactoryReset();
