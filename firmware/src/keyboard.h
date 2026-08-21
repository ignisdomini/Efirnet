#pragma once
#include <Arduino.h>

// ЭФИРНЕТ — клавиатура T-Deck. На платах без неё (нет HAS_KEYBOARD) обе функции
// превращаются в пустышки, и остальной код об этом не знает.

void keyboardInit();   // поднять I2C к ESP32-C3 и задать подсветку по умолчанию
void keyboardPoll();   // прочитать одну клавишу, вызвать из loop()
