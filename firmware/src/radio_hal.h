#pragma once
#include <RadioLib.h>
#include "board_pins.h"
// ЭФИРНЕТ — тонкая прослойка над RadioLib.
// Существует ровно для того, чтобы остальной код не знал, SX1262 у него или SX1276:
// у семейств разная конструкция Module (BUSY против DIO0) и разная сигнатура begin().

bool     radioHalInit();                                   // false — чип не отвечает
int16_t  radioHalTransmit(const uint8_t *buf, size_t len); // блокирующая передача
int16_t  radioHalRead(uint8_t *buf, size_t &len);          // забрать принятый кадр
void     radioHalStartReceive();
bool     radioHalHasData();      // опрос флага RxDone по SPI, без опоры на DIO1
uint32_t radioHalIrqRaw();       // сырые флаги прерываний — для диагностики приёма
bool     radioHalAirBusy();      // прямо сейчас идёт чужая посылка — не мешать
uint32_t radioHalTimeOnAirUs(size_t len);
float    radioHalRssi();
float    radioHalSnr();
void     radioHalSetIrqCallback(void (*cb)());
const char *radioHalChipName();

// Переезд на параметры криптосети: своя частота, своё синхрослово, своя мощность.
// syncword=0 или freq=0 — вернуться к параметрам общей сети из config.h.
bool radioHalApplyNetwork(float freqMhz, uint16_t syncword, int8_t powerDbm);

// Влезает ли занятая полоса (несущая ±BW/2) в разрешённый участок диапазона.
bool radioHalFreqAllowed(float freqMhz);

// Мощность передатчика. Потолок чипа выше разрешённого в эфире — ограничение
// накладывает приложение, а не HAL: здесь мы только выполняем команду.
bool  radioHalSetPower(int8_t dbm);
int8_t radioHalMaxPower();          // предел конкретного чипа, для подсказки в интерфейсе

// ---- сканер эфира ----
// Перестройка на чужой профиль. На время обхода узел не слышит свою сеть.
bool  radioHalScanTune(float freqMhz, float bwKhz, uint8_t sf, uint16_t syncword);
float radioHalRssiNow();        // мгновенный уровень, а не уровень последнего пакета
bool  radioHalPreambleSeen();   // сработала ли преамбула с прошлого вызова
