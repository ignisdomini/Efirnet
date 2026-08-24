#pragma once
#include <Arduino.h>
#include "efirnet_proto.h"

// ЭФИРНЕТ — экран. На платах без OLED все функции превращаются в пустышки,
// и остальной код об этом не знает.

void uiBegin();
void uiSplash();                                     // заставка «ЭФИРНЕТ»
void uiTick();                                       // отрисовка кадра, вызывать из задачи UI
void uiSetBattery(uint8_t pct, bool charging);
void uiSetSignal(int16_t rssi, float snr);
void uiSetNeighbors(uint8_t n);
void uiSetNetState(const char *mode_text, bool wifi_ok);
void uiCounters(uint32_t tx, uint32_t rx);
void uiPushLine(const char *who, const char *text);  // последняя строка чата
void uiCompose(const char *text, bool rus);          // набираемый текст + язык (пусто = нет ввода)
void uiSent();                                       // короткая вспышка «отправлено» после своей отправки
void uiSetPairCode(uint32_t code, bool show);        // код подключения по Bluetooth
void uiSosAlarm(uint32_t from, const EfirGeo *geo, const char *text);
void uiClearAlarm();
bool uiAlarmActive();

// Гашение по неактивности (DISPLAY_SLEEP_MS).
void uiWake();          // разбудить экран и сбросить отсчёт простоя
bool uiDisplayOn();     // горит ли экран прямо сейчас
