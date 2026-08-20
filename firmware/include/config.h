#pragma once
// ЭФИРНЕТ — параметры по умолчанию. Всё, что можно менять из приложения, лежит в NVS (storage.h),
// здесь только заводские значения на случай чистой платы.

#define EFIR_NAME_SHORT   "ЭФИРНЕТ"

// ---------- Радио ----------
// Диапазон задаётся флагом сборки. Значения по умолчанию — законные для своего региона,
// но ответственность за соответствие местным правилам всё равно на владельце устройства.
#if defined(RF_BAND_RU868)
  // В РФ для устройств малого радиуса действия открыт участок 868.7–869.2 МГц.
  // При полосе 125 кГц несущая занимает ±62.5 кГц, поэтому берём точный центр
  // участка: до каждого края остаётся 250 кГц — вчетверо больше половины полосы.
  // Край диапазона дал бы ту же скорость, но без запаса на уход опорного генератора.
  #define RF_FREQ_MHZ     868.95f    // 868.7–869.2 МГц, SRD, 25 мВт, скважность 10%
  #define RF_FREQ_MIN_MHZ 868.7f
  #define RF_FREQ_MAX_MHZ 869.2f
  // Мощность может быть переопределена профилем платы: у моделей с выходным
  // усилителем 14 дБм на выводе чипа означают куда больше на антенне.
  #ifndef RF_POWER_DBM
    #define RF_POWER_DBM  14         // 25 мВт = 14 дБм
  #endif
  #define RF_DUTY_PERCENT 10
#elif defined(RF_BAND_EU868)
  #define RF_FREQ_MHZ     869.525f   // ЕС: 869.4–869.65 МГц, 500 мВт, скважность 10%
  #define RF_FREQ_MIN_MHZ 869.4f
  #define RF_FREQ_MAX_MHZ 869.65f
  #define RF_POWER_DBM    14
  #define RF_DUTY_PERCENT 10
#elif defined(RF_BAND_US915)
  #define RF_FREQ_MHZ     906.875f   // ISM 902–928, скважности нет, но есть dwell time
  #define RF_FREQ_MIN_MHZ 902.0f
  #define RF_FREQ_MAX_MHZ 928.0f
  #define RF_POWER_DBM    20
  #define RF_DUTY_PERCENT 100
#elif defined(RF_BAND_AS433)
  #define RF_FREQ_MHZ     433.775f   // 433.05–434.79 МГц, 10 мВт
  #define RF_FREQ_MIN_MHZ 433.05f
  #define RF_FREQ_MAX_MHZ 434.79f
  #define RF_POWER_DBM    10
  #define RF_DUTY_PERCENT 10
#else
  #error "ЭФИРНЕТ: не выбран диапазон. Укажите -D RF_BAND_RU868 (или EU868/US915/AS433)"
#endif

#define RF_BW_KHZ         125.0f
#define RF_SF             9
#define RF_CR             5          // 4/5
#define RF_SYNCWORD       0x12       // приватный: не LoRaWAN (0x34) и не Meshtastic (0x2B)
#define RF_PREAMBLE       8

// Антиколлизия: случайная пауза перед ретрансляцией.
#define RELAY_DELAY_MIN_MS  50
#define RELAY_DELAY_MAX_MS  400

// ---------- Дедупликация ----------
#define DEDUP_SIZE        64
#define DEDUP_TTL_MS      (5 * 60 * 1000UL)

// ---------- Соседи ----------
#define NEIGHBOR_MAX      32
#define NEIGHBOR_STALE_MS (10 * 60 * 1000UL)

// ---------- Тайминги ----------
#define BEACON_PERIOD_MS  (60 * 1000UL)
// Разброс интервала маяка. Без него узлы, включённые одновременно, попадают
// в один и тот же момент передачи и не слышат друг друга — приёмник глух,
// пока работает собственный передатчик.
#define BEACON_JITTER_MS  (15 * 1000L)
#define STATUS_PERIOD_MS  2000UL
#define BATT_PERIOD_MS    10000UL
#define UI_FPS            5
#define SPLASH_MS         2000UL

// Гашение экрана по неактивности. OLED — самый прожорливый узел платы: сам чип
// в приёме берёт единицы миллиампер, а светящаяся матрица — больше десятка,
// то есть экран съедает около четверти всего потребления. Смысла жечь его
// в рюкзаке нет: модуль слушает эфир и будит экран, когда есть что показать.
// 0 — не гасить никогда.
#define DISPLAY_SLEEP_MS  (45 * 1000UL)
#define BTN_LONG_MS       3000UL     // длинное нажатие PRG = SOS
#define SOS_REPEATS       3
#define SOS_REPEAT_MS     30000UL

// ---------- Приватные группы ----------
#define GROUPS_MAX        8          // сколько групп плата может расшифровать сама (лимит NVS)
#define GROUP_NAME_MAX    24

// ---------- Криптосети ----------
// 100 000 итераций PBKDF2 на ESP32-S3 — примерно полторы секунды. Считается один раз
// при настройке сети, результат лежит в NVS.
#define EFIR_PBKDF2_ITERS 100000
#define NET_NAME_MAX      24
// Счётчик отправителя против повтора записанного: помним последних N собеседников.
#define NET_PEERS_MAX     32
// Сколько номеров счётчика резервировать в NVS за одну запись. Компромисс:
// меньше — чаще пишем во флеш, больше — крупнее прыжок счётчика при каждом
// включении. Сто сообщений это примерно час активной переписки.
#define NET_COUNTER_RESERVE 100

// ---------- BLE ----------
#define BLE_SVC_UUID      "e71a0001-5e17-4b1e-9f1a-000000000001"
#define BLE_CHR_TX_UUID   "e71a0002-5e17-4b1e-9f1a-000000000002"  // плата -> телефон, NOTIFY
#define BLE_CHR_RX_UUID   "e71a0003-5e17-4b1e-9f1a-000000000003"  // телефон -> плата, WRITE
#define BLE_CHR_ST_UUID   "e71a0004-5e17-4b1e-9f1a-000000000004"  // статус JSON, NOTIFY+READ
#define BLE_MTU_WANTED    247

// Заводской код первого подключения для модулей без экрана: показать код им негде,
// поэтому первая связь идёт по известному значению, а дальше владелец задаёт свой
// из приложения. Окно уязвимости — до первой настройки, и приложение об этом прямо просит.
#define PAIR_CODE_FIRST   111111UL

// Вид BLE-фрейма: [uint16 len][uint8 kind][данные]
#define BLE_KIND_PACKET   0x01       // сырой кадр EfirPacket
#define BLE_KIND_JSON     0x02       // команда/статус в JSON

// ---------- Сеть (онлайн-режим) ----------
#define DEFAULT_SERVER    "https://efirnet.ru"
#define SYNC_FAST_MS      5000UL     // активный чат
#define SYNC_IDLE_MS      30000UL    // покой
#define WIFI_TIMEOUT_MS   12000UL
#define SYNC_TIMEOUT_MS   8000UL
#define NET_RETRY_MS      60000UL
#define OTA_CHECK_MS      (6UL * 3600UL * 1000UL)

// ---------- Режимы ----------
enum EfirMode : uint8_t { MODE_OFFLINE = 0, MODE_ONLINE = 1, MODE_AUTO = 2 };

// Разброс выборок АЦП, выше которого считаем, что аккумулятора нет и точка VBAT
// висит в воздухе. Измерено на живых платах: с батареей ~10 мВ, без неё ~137 мВ.
#define BATT_FLOAT_SPREAD_MV  40

// Определены в main.cpp, нужны радио-задаче (beacon), экрану и BLE (статус).
uint8_t batteryPercent();
bool    batteryExternal();
