#include <Arduino.h>
#include "lora_fem.h"
#include "board_pins.h"
#include "config.h"

#if !defined(HAS_LORA_FEM)

void        femBegin() {}
void        femTx()    {}
void        femRx()    {}
void        femSleep() {}
EfirFem     femType()  { return FEM_NONE; }
const char *femName()  { return "нет"; }
int8_t      femLegalInputDbm() { return (int8_t)RF_POWER_DBM; }

#else

static EfirFem fem = FEM_NONE;

EfirFem     femType() { return fem; }
const char *femName() {
    switch (fem) {
        case FEM_GC1109:   return "GC1109";
        case FEM_KCT8103L: return "KCT8103L";
        default:           return "не опознан";
    }
}

void femBegin() {
    // Сначала питание. LDO усилителя висит на Vext, а Vext поднимается
    // в boardPowerOn() до вызова сюда — иначе определять было бы нечего.
    pinMode(PIN_FEM_POWER, OUTPUT);
    digitalWrite(PIN_FEM_POWER, HIGH);
    delay(2);

#if defined(FEM_AUTODETECT)
    // Ревизии платы 4.2 и 4.3 внешне неотличимы, а усилители на них разные.
    // Отличает их уровень на выводе разрешения, пока он не выведен на выход:
    // у KCT8103L он подтянут вверх, у GC1109 — вниз. Способ взят из прошивки
    // Meshtastic, где он проверен на живых платах обеих ревизий.
    pinMode(PIN_FEM_CSD, INPUT);
    delay(2);
    fem = (digitalRead(PIN_FEM_CSD) == HIGH) ? FEM_KCT8103L : FEM_GC1109;
#elif defined(FEM_FIXED_KCT8103L)
    fem = FEM_KCT8103L;
#elif defined(FEM_FIXED_GC1109)
    fem = FEM_GC1109;
#endif

    pinMode(PIN_FEM_CSD, OUTPUT);
    digitalWrite(PIN_FEM_CSD, HIGH);          // микросхема включена

    if (fem == FEM_KCT8103L) {
        pinMode(PIN_FEM_CTX, OUTPUT);
    } else if (fem == FEM_GC1109) {
#if defined(PIN_FEM_CPS)
        pinMode(PIN_FEM_CPS, OUTPUT);
#endif
    }
    femRx();

    Serial.printf("[FEM] усилитель %s, на выводе чипа %d дБм\n", femName(), femLegalInputDbm());
}

// Переключение тракта.
//
// Обе микросхемы имеют три управляющих входа: разрешение (CSD), выбор
// приёма/передачи и выбор «через усилитель / в обход». Один из этих входов
// у обеих заведён на DIO2 радиочипа и переключается им автоматически — но
// только ОДИН. Второй обязан переключать процессор, и именно на нём легко
// ошибиться: при неверном уровне передача уходит во вход малошумящего
// усилителя вместо антенны.
//
//   GC1109  (ревизия 4.2): CTX от DIO2, CPS от нас — 1 передача, 0 приём.
//   KCT8103L(ревизия 4.3): CPS от DIO2, CTX от нас — 1 передача, 0 приём.
void femTx() {
    if (fem == FEM_KCT8103L)      digitalWrite(PIN_FEM_CTX, HIGH);
#if defined(PIN_FEM_CPS)
    else if (fem == FEM_GC1109)   digitalWrite(PIN_FEM_CPS, HIGH);
#endif
}

void femRx() {
    // На приёме ведём сигнал через малошумящий усилитель, а не в обход:
    // 17–21 дБ усиления при шуме около 2 дБ — это и есть половина смысла платы.
    if (fem == FEM_KCT8103L)      digitalWrite(PIN_FEM_CTX, LOW);
#if defined(PIN_FEM_CPS)
    else if (fem == FEM_GC1109)   digitalWrite(PIN_FEM_CPS, LOW);
#endif
}

void femSleep() {
    digitalWrite(PIN_FEM_CSD, LOW);           // потребление падает до микроампер
}

int8_t femLegalInputDbm() {
    // В РФ на этот участок разрешены 25 мВт, то есть 14 дБм НА АНТЕННЕ.
    // Усилитель добавляет своё, и ставить на вывод чипа привычные 14 дБм нельзя:
    // на антенне вышло бы в десяток с лишним раз больше.
    switch (fem) {
        case FEM_GC1109:
            // Усиление измерено (прошивка Meshtastic, комментарий в variant.h):
            // +11 дБ во всём диапазоне входной мощности 0…15 дБм. 14 - 11 = 3.
            return 3;
        case FEM_KCT8103L:
            // Для этой микросхемы измеренного усиления передачи у нас нет —
            // известно только усиление приёмного тракта. Берём запас: при +14 дБ
            // получится ровно 25 мВт, при +10 дБ — 10 мВт. Оба варианта законны.
            return 0;
        default:
            // Микросхема не опознана: тракт неизвестен, лезть в эфир на полной
            // мощности нельзя. Минимум чипа.
            return -9;
    }
}

#endif
