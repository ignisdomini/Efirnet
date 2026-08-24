#pragma once
#include <Arduino.h>
#include "efirnet_proto.h"

// Куда уходит ответ на разобранную команду. У BLE и USB обратный канал разный,
// поэтому разбор команд общий, а отправка ответа задаётся вызывающей стороной.
typedef void (*EfirLinkReply)(uint8_t kind, const uint8_t *data, size_t len);

void bleBegin();
bool bleConnected();
void blePushPacket(const EfirPacket &p);   // отдать телефону принятый кадр (как есть, шифртекстом)
void bleTick();                            // разбор команд, только из главной задачи
void bleNotifyStatus();                    // JSON-статус платы
void bleNotifyJson(const String &json);     // произвольное событие телефону

// Общие для всех транспортов: разбор кадра «клиент → плата» и сборка статуса.
// Ими пользуется и usb_link.cpp — иначе разбор команд пришлось бы держать в двух
// местах, и они разъехались бы на первой же новой команде.
void efirLinkHandleFrame(uint8_t kind, const uint8_t *data, size_t len, EfirLinkReply reply);
void efirStatusJson(String &out);
