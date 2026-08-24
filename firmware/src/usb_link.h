#pragma once
#include <Arduino.h>
#include "efirnet_proto.h"

// ЭФИРНЕТ — тот же протокол, что по Bluetooth, только через USB-кабель.
// Нужен настольному приложению: у Windows работа с BLE ненадёжна, а USB-порт
// есть у любой платы и не требует ни сопряжения, ни кода подключения —
// физический доступ к кабелю и есть проверка прав.

void usbLinkBegin();
void usbLinkPoll();                        // разбирает входящий поток, звать из loop()
void usbLinkPushPacket(const EfirPacket &p);
void usbLinkNotifyStatus();
void usbLinkNotifyJson(const String &json);
bool usbLinkActive();                      // клиент отвечал в последние секунды
