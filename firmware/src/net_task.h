#pragma once
#include <Arduino.h>
#include "efirnet_proto.h"

void        netBegin();
void        netTask(void *arg);
bool        netOnline();
const char *netStateText();                 // строка для экрана
void        netEnqueueUplink(const EfirPacket &p);   // мост LoRa -> сервер
