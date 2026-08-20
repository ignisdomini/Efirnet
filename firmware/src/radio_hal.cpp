#include <Arduino.h>
#include <SPI.h>
#include "radio_hal.h"
#include "config.h"
#include "efirnet_proto.h"
#include "lora_fem.h"

// --- выбор класса RadioLib под конкретный чип ---
#if   defined(RADIO_SX1262)
  typedef SX1262 RadioChip;  static const char *CHIP_NAME = "SX1262";
#elif defined(RADIO_SX1268)
  typedef SX1268 RadioChip;  static const char *CHIP_NAME = "SX1268";
#elif defined(RADIO_LLCC68)
  typedef LLCC68 RadioChip;  static const char *CHIP_NAME = "LLCC68";
#elif defined(RADIO_SX1276)
  typedef SX1276 RadioChip;  static const char *CHIP_NAME = "SX1276";
#elif defined(RADIO_SX1278)
  typedef SX1278 RadioChip;  static const char *CHIP_NAME = "SX1278";
#elif defined(RADIO_RFM95)
  typedef RFM95  RadioChip;  static const char *CHIP_NAME = "RFM95";
#endif

// Конструкция Module у семейств разная:
//   SX126x: (cs, irq=DIO1, rst, busy)
//   SX127x: (cs, irq=DIO0, rst, gpio=DIO1)
#if defined(RADIO_IS_SX126X)
  static RadioChip radio = new Module(LORA_NSS, LORA_DIO1, LORA_RST, LORA_BUSY);
#else
  static RadioChip radio = new Module(LORA_NSS, LORA_DIO0, LORA_RST, LORA_DIO1);
#endif

const char *radioHalChipName() { return CHIP_NAME; }

bool radioHalInit() {
    SPI.begin(LORA_SCK, LORA_MISO, LORA_MOSI, LORA_NSS);

    int16_t st;
#if defined(RADIO_IS_SX126X)
    // У SX126x TCXO питается с DIO3: если указать 0 В там, где стоит TCXO,
    // чип не запустит опорный генератор и begin() вернёт ошибку -706.
    st = radio.begin(RF_FREQ_MHZ, RF_BW_KHZ, RF_SF, RF_CR,
                     RF_SYNCWORD, RF_POWER_DBM, RF_PREAMBLE, RADIO_TCXO_V, false);
#else
    st = radio.begin(RF_FREQ_MHZ, RF_BW_KHZ, RF_SF, RF_CR,
                     RF_SYNCWORD, RF_POWER_DBM, RF_PREAMBLE, 0 /* AGC */);
#endif
    if (st != RADIOLIB_ERR_NONE) {
        Serial.printf("[RADIO] %s begin() = %d\n", CHIP_NAME, st);
        return false;
    }

#if defined(RADIO_DIO2_RF_SWITCH)
    radio.setDio2AsRfSwitch(true);          // антенный переключатель платы
#endif
#if defined(PIN_RF_RXEN) && defined(PIN_RF_TXEN)
    radio.setRfSwitchPins(PIN_RF_RXEN, PIN_RF_TXEN);   // внешний тракт (модули E22)
#endif
#if defined(RADIO_IS_SX126X)
    radio.setRxBoostedGainMode(true);       // +2..3 дБ чувствительности, стоит ~2 мА
#endif
    // Аппаратная CRC поверх нашей CRC16. Сигнатуры у семейств разные:
    // у SX126x это длина в байтах, у SX127x — просто вкл/выкл.
#if defined(RADIO_IS_SX126X)
    radio.setCRC(2);
#else
    radio.setCRC(true);
#endif

    Serial.printf("[RADIO] %s на %.3f МГц, SF%d BW%.0f, %d дБм\n",
                  CHIP_NAME, RF_FREQ_MHZ, RF_SF, RF_BW_KHZ, RF_POWER_DBM);
    return true;
}

void radioHalSetIrqCallback(void (*cb)()) {
    // setPacketReceivedAction сам знает, какой пин у семейства отвечает за RxDone.
    radio.setPacketReceivedAction(cb);
}

int16_t radioHalTransmit(const uint8_t *buf, size_t len) {
    // На платах с выходным усилителем тракт передачи и тракт приёма — разные
    // цепи одной микросхемы, и переключить их обязан процессор. Забыть об этом
    // означает подать передачу во вход малошумящего усилителя: в эфир ничего
    // не выйдет, а входному каскаду такое не на пользу. Передача блокирующая,
    // поэтому вернуть тракт в приём можно сразу же следующей строкой.
    femTx();
    const int16_t st = radio.transmit((uint8_t *)buf, len);
    femRx();
    return st;
}

uint32_t radioHalIrqRaw() { return radio.getIrqFlags(); }

bool radioHalAirBusy() {
    // Признак, что прямо сейчас идёт чужая посылка: пойман преамбул или принят
    // заголовок. Регистр режима чипа RadioLib наружу не отдаёт, но этого достаточно,
    // чтобы не оборвать приём собственным переармированием.
#if defined(RADIO_IS_SX126X)
    const uint32_t irq = radio.getIrqFlags();
    return (irq & (RADIOLIB_SX126X_IRQ_PREAMBLE_DETECTED | RADIOLIB_SX126X_IRQ_HEADER_VALID)) != 0;
#else
    return false;
#endif
}

bool radioHalHasData() {
    // Флаг RxDone в статусе прерываний чипа — то же событие, что поднимает DIO1,
    // но прочитанное по SPI, без опоры на разводку платы.
#if defined(RADIO_IS_SX126X)
    return (radio.getIrqFlags() & RADIOLIB_SX126X_IRQ_RX_DONE) != 0;
#else
    return (radio.getIrqFlags() & RADIOLIB_SX127X_CLEAR_IRQ_FLAG_RX_DONE) != 0;
#endif
}

int16_t radioHalRead(uint8_t *buf, size_t &len) {
    size_t n = radio.getPacketLength();
    if (n == 0 || n > EFIR_FRAME_MAX) { len = 0; return RADIOLIB_ERR_UNKNOWN; }
    int16_t st = radio.readData(buf, n);
    len = (st == RADIOLIB_ERR_NONE) ? n : 0;
    return st;
}

bool radioHalFreqAllowed(float freqMhz) {
    // Занятая полоса — это несущая ±BW/2, а не одна точка. Проверяем именно её:
    // несущая у самого края диапазона формально «внутри», а половина сигнала —
    // уже снаружи. Приложение фильтрует то же самое, но последнее слово за платой:
    // с ней в эфир выходит владелец, и отвечает за диапазон тоже он.
    const float half = (RF_BW_KHZ / 2.0f) / 1000.0f;
    return (freqMhz - half) >= RF_FREQ_MIN_MHZ && (freqMhz + half) <= RF_FREQ_MAX_MHZ;
}

bool radioHalApplyNetwork(float freqMhz, uint16_t syncword, int8_t powerDbm) {
    float f = (freqMhz > 1.0f) ? freqMhz : RF_FREQ_MHZ;
    if (!radioHalFreqAllowed(f)) {
        Serial.printf("[RADIO] %.3f МГц вне разрешённого участка %.3f–%.3f — беру %.3f\n",
                      f, (float)RF_FREQ_MIN_MHZ, (float)RF_FREQ_MAX_MHZ, (float)RF_FREQ_MHZ);
        f = RF_FREQ_MHZ;
    }
    const int8_t p = powerDbm ? powerDbm : (int8_t)RF_POWER_DBM;

    radio.standby();
    int16_t st = radio.setFrequency(f);
    if (st != RADIOLIB_ERR_NONE) { Serial.printf("[RADIO] setFrequency(%.3f) = %d\n", f, st); return false; }

    st = radio.setOutputPower(p);
    if (st != RADIOLIB_ERR_NONE) { Serial.printf("[RADIO] setOutputPower(%d) = %d\n", p, st); return false; }

    // У SX127x синхрослово однобайтовое, у SX126x — двухбайтовое.
    // Берём старший байт, чтобы одна и та же криптосеть работала на обоих семействах.
#if defined(RADIO_IS_SX126X)
    radio.setSyncWord(syncword ? (uint8_t)(syncword >> 8) : (uint8_t)RF_SYNCWORD,
                      syncword ? (uint8_t)(syncword & 0xFF) : 0x44);
#else
    radio.setSyncWord(syncword ? (uint8_t)(syncword >> 8) : (uint8_t)RF_SYNCWORD);
#endif

    radio.startReceive();
    Serial.printf("[RADIO] параметры сети: %.3f МГц, %d дБм, syncword 0x%04X\n", f, p, syncword);
    return true;
}

bool radioHalSetPower(int8_t dbm) {
    if (dbm < -9) dbm = -9;
    if (dbm > radioHalMaxPower()) dbm = radioHalMaxPower();
    radio.standby();
    int16_t st = radio.setOutputPower(dbm);
    radio.startReceive();
    if (st != RADIOLIB_ERR_NONE) { Serial.printf("[RADIO] setOutputPower(%d) = %d\n", dbm, st); return false; }
    Serial.printf("[RADIO] мощность %d дБм\n", dbm);
    return true;
}

int8_t radioHalMaxPower() {
    // Потолок самого чипа. Разрешённый в эфире предел заметно ниже и задаётся
    // диапазоном, а не железом — эту границу держит интерфейс приложения.
#if defined(RADIO_IS_SX126X)
    return 22;
#else
    return 20;
#endif
}

void radioHalStartReceive() {
    femRx();
    // Код возврата раньше молча игнорировался: если чип не встал в приём,
    // это выглядело как «эфир пустой», и искать причину было негде.
    const int16_t st = radio.startReceive();
    static int16_t lastErr = 0;
    if (st != RADIOLIB_ERR_NONE && st != lastErr) {
        lastErr = st;
        Serial.printf("[RADIO] startReceive() = %d\n", st);
    }
}
uint32_t radioHalTimeOnAirUs(size_t len)   { return radio.getTimeOnAir(len); }
float    radioHalRssi()                    { return radio.getRSSI(); }
float    radioHalSnr()                     { return radio.getSNR(); }

// ------------------------------------------------------------------ сканер
// Перестройка на произвольный профиль. Нужна только сканеру: на время обхода
// узел уходит со своей сети и её трафика не слышит — это плата за обзор.
bool radioHalScanTune(float freqMhz, float bwKhz, uint8_t sf, uint16_t syncword) {
    radio.standby();
    // Диапазон приёма шире разрешённого для передачи, и это не оплошность:
    // слушать можно где угодно, ограничение накладывается на излучение.
    // Именно поэтому сканер видит и сети, стоящие вне российского участка.
    if (radio.setFrequency(freqMhz) != RADIOLIB_ERR_NONE) return false;
    if (radio.setBandwidth(bwKhz)   != RADIOLIB_ERR_NONE) return false;
    if (radio.setSpreadingFactor(sf) != RADIOLIB_ERR_NONE) return false;
#if defined(RADIO_IS_SX126X)
    radio.setSyncWord((uint8_t)(syncword >> 8), (uint8_t)(syncword & 0xFF));
#else
    radio.setSyncWord((uint8_t)(syncword >> 8));
#endif
    radio.startReceive();

#if defined(RADIO_IS_SX126X)
    // Без этой строки сканер считает нули, и это не сразу видно.
    //
    // startReceive() в RadioLib разрешает записывать только четыре прерывания:
    // RX_DONE, TIMEOUT, CRC_ERR и HEADER_VALID. Прерывание преамбулы в набор
    // не входит, а SX126x регистрирует в IrqStatus ТОЛЬКО разрешённые события.
    // То есть getIrqFlags() никогда не покажет преамбулу, сколько бы её
    // ни ловил приёмник. Обнаружено на живых платах: сканер бодро обходил
    // профили и стабильно отчитывался «тихо», стоя рядом с работающим узлом.
    radio.setIrqFlags(RADIOLIB_SX126X_IRQ_RX_DONE |
                      RADIOLIB_SX126X_IRQ_TIMEOUT |
                      RADIOLIB_SX126X_IRQ_CRC_ERR |
                      RADIOLIB_SX126X_IRQ_HEADER_VALID |
                      RADIOLIB_SX126X_IRQ_PREAMBLE_DETECTED);

    // Начинаем выдержку с чистого листа. Флаги защёлкиваются и переживают
    // перестройку, поэтому событие, случившееся на прошлом профиле, было бы
    // засчитано следующему. Ошибка не абстрактная: на живых платах посылка
    // ЭФИРНЕТа на 868.95 оказалась записана Meshtastic — сканер отвечал
    // на вопрос «кто в эфире» уверенно и неверно.
    radio.clearIrqFlags(RADIOLIB_SX126X_IRQ_ALL);
#endif
    return true;
}

/**
 * Мгновенный уровень в эфире, а не уровень последнего принятого пакета.
 * Разница существенная: getRSSI() без аргумента отдаёт замер по пакету, и на
 * пустой частоте он покажет то, что осталось от прошлой посылки.
 */
float radioHalRssiNow() {
#if defined(RADIO_IS_SX126X)
    return radio.getRSSI(false);
#else
    return radio.getRSSI(false, false);
#endif
}

/**
 * Услышал ли приёмник хоть что-то с момента прошлого вызова.
 *
 * Считаем три события, и каждое означает своё:
 *   преамбула   — кто-то передаёт этой модуляцией, синхрослово ещё не сверено;
 *   заголовок   — синхрослово совпало, то есть это именно данная сеть;
 *   принят кадр — пакет дошёл целиком.
 * Для ответа «здесь кто-то есть» годится любое, поэтому объединяем: полагаться
 * на одну преамбулу нельзя, у SX127x её отдельного флага нет вовсе.
 */
bool radioHalPreambleSeen() {
#if defined(RADIO_IS_SX126X)
    const uint32_t mask = RADIOLIB_SX126X_IRQ_PREAMBLE_DETECTED |
                          RADIOLIB_SX126X_IRQ_HEADER_VALID |
                          RADIOLIB_SX126X_IRQ_RX_DONE;
    const uint32_t irq = radio.getIrqFlags();
    const bool seen = (irq & mask) != 0;
    if (seen) radio.clearIrqFlags(mask);
    return seen;
#else
    // У SX127x флага преамбулы нет — довольствуемся признаком принятого кадра.
    const bool seen = (radio.getIrqFlags() & RADIOLIB_SX127X_CLEAR_IRQ_FLAG_RX_DONE) != 0;
    if (seen) radio.clearIrqFlags(RADIOLIB_SX127X_CLEAR_IRQ_FLAG_RX_DONE);
    return seen;
#endif
}
