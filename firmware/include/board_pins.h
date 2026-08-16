#pragma once
// ============================================================================
//  ЭФИРНЕТ — профили плат. Прошивка одна на все поддерживаемые модули LoRa.
//
//  Плата выбирается флагом сборки: -D BOARD_HELTEC_V3 (см. platformio.ini).
//  Каждый профиль обязан определить:
//     RADIO_*        — какой чип (SX1262/SX1268/LLCC68/SX1276/SX1278/RFM95)
//     LORA_*         — пины радио
//     HAS_DISPLAY    — есть ли OLED (+ тип и пины)
//     HAS_BATTERY    — можно ли мерить батарею (+ пин и делитель)
//     HAS_BUTTON / HAS_LED
//  Всё, чего у платы нет, просто не определяется — код обходит это #ifdef'ами.
//
//  Область применимости: ESP32 / ESP32-S3 / ESP32-C3. BLE, Wi-Fi и OTA завязаны
//  на ESP32, поэтому платы на nRF52 (RAK4631) и RP2040 сюда не входят —
//  на них поедет только LoRa-часть, но не приложение целиком.
// ============================================================================

// ---------------------------------------------------------------- Heltec V3
#if defined(BOARD_HELTEC_V3)
  #define BOARD_NAME     "Heltec V3"
  #define RADIO_SX1262
  #define LORA_SCK       9
  #define LORA_MISO      11
  #define LORA_MOSI      10
  #define LORA_NSS       8
  #define LORA_RST       12
  #define LORA_BUSY      13
  #define LORA_DIO1      14
  #define RADIO_HAS_TCXO
  #define RADIO_TCXO_V   1.8f
  #define RADIO_DIO2_RF_SWITCH
  #define HAS_DISPLAY
  #define DISPLAY_SSD1306
  #define OLED_SDA       17
  #define OLED_SCL       18
  #define OLED_RST       21
  #define PIN_VEXT       36           // питание OLED, активный уровень НИЗКИЙ
  #define VEXT_ON        LOW
  #define HAS_BATTERY
  #define PIN_VBAT_ADC   1
  #define PIN_ADC_CTRL   37
  // Проверено замером на живой плате (MAC ac:a7:04:09:ce:50):
  // при HIGH на АЦП приходит 773 мВ (3.79 В после делителя), при LOW — ноль.
  #define ADC_CTRL_ENABLE HIGH
  #define VBAT_DIVIDER   4.9f
  #define HAS_BUTTON
  #define PIN_BUTTON     0
  #define HAS_LED
  #define PIN_LED        35

// ---------------------------------------------------------------- Heltec V4
// ЗАГОТОВКА, СОБИРАТЬ НЕЛЬЗЯ. Распиновка V4 не подтверждена: в espressif32
// нет board ID новее heltec_wifi_lora_32_V3, схемы платы у меня тоже нет.
// Числа ниже скопированы с V3 и являются догадкой, а не данными.
//
// Неверный пин не ломает сборку: прошивка соберётся, зальётся и запустится,
// а радио будет молчать — на модуле чрезвычайной связи это худший из отказов.
// Поэтому профиль закрыт барьером: чтобы его собрать, нужно сверить каждый
// пин со схемой платы и добавить -D HELTEC_V4_PINS_CONFIRMED в окружение.
#elif defined(BOARD_HELTEC_V4)
  #ifndef HELTEC_V4_PINS_CONFIRMED
    #error "ЭФИРНЕТ: распиновка Heltec V4 не подтверждена. Сверьте пины со схемой платы (или с variants/*/pins_arduino.h из пакета Heltec) и добавьте -D HELTEC_V4_PINS_CONFIRMED"
  #endif
  #define BOARD_NAME     "Heltec V4"
  #define RADIO_SX1262                // ? чип: SX1262 или что-то новее
  #define LORA_SCK       9            // ?
  #define LORA_MISO      11           // ?
  #define LORA_MOSI      10           // ?
  #define LORA_NSS       8            // ?
  #define LORA_RST       12           // ?
  #define LORA_BUSY      13           // ?
  #define LORA_DIO1      14           // ?
  #define RADIO_HAS_TCXO              // ? есть ли TCXO и на каком напряжении
  #define RADIO_TCXO_V   1.8f         // ?
  #define RADIO_DIO2_RF_SWITCH        // ? управляет ли DIO2 антенным ключом
  #define HAS_DISPLAY                 // ? есть ли экран и какой
  #define DISPLAY_SSD1306             // ?
  #define OLED_SDA       17           // ?
  #define OLED_SCL       18           // ?
  #define OLED_RST       21           // ?
  #define PIN_VEXT       36           // ?
  #define VEXT_ON        LOW          // ?
  #define HAS_BATTERY
  #define PIN_VBAT_ADC   1            // ?
  #define PIN_ADC_CTRL   37           // ?
  #define ADC_CTRL_ENABLE HIGH        // ? полярность проверяется строкой [BATT] замер
  #define VBAT_DIVIDER   4.9f         // ?
  #define HAS_BUTTON
  #define PIN_BUTTON     0            // ?
  #define HAS_LED
  #define PIN_LED        35           // ?

// ------------------------------------------- Heltec Wireless Stick Lite V3
#elif defined(BOARD_HELTEC_STICK_LITE_V3)
  #define BOARD_NAME     "Stick Lite V3"
  #define RADIO_SX1262
  #define LORA_SCK       9
  #define LORA_MISO      11
  #define LORA_MOSI      10
  #define LORA_NSS       8
  #define LORA_RST       12
  #define LORA_BUSY      13
  #define LORA_DIO1      14
  #define RADIO_HAS_TCXO
  #define RADIO_TCXO_V   1.8f
  #define RADIO_DIO2_RF_SWITCH
  // Экрана нет — весь UI уходит в приложение по BLE.
  #define HAS_BATTERY
  #define PIN_VBAT_ADC   1
  #define PIN_ADC_CTRL   37
  // Та же схема питания, что у V3, где HIGH проверен замером. На живом
  // Stick Lite не проверялось — если заряд читается как 0%, смотрите строку
  // «[BATT] замер» в мониторе при старте: там видно оба варианта сразу.
  #define ADC_CTRL_ENABLE HIGH
  #define VBAT_DIVIDER   4.9f
  #define HAS_BUTTON
  #define PIN_BUTTON     0
  #define HAS_LED
  #define PIN_LED        35

// ---------------------------------------------------------------- Heltec V2
#elif defined(BOARD_HELTEC_V2)
  #define BOARD_NAME     "Heltec V2"
  #define RADIO_SX1276
  #define LORA_SCK       5
  #define LORA_MISO      19
  #define LORA_MOSI      27
  #define LORA_NSS       18
  #define LORA_RST       14
  #define LORA_DIO0      26
  #define LORA_DIO1      35
  #define HAS_DISPLAY
  #define DISPLAY_SSD1306
  #define OLED_SDA       4
  #define OLED_SCL       15
  #define OLED_RST       16
  #define PIN_VEXT       21
  #define VEXT_ON        LOW
  #define HAS_BATTERY
  #define PIN_VBAT_ADC   37
  #define VBAT_DIVIDER   4.9f
  #define HAS_BUTTON
  #define PIN_BUTTON     0
  #define HAS_LED
  #define PIN_LED        25

// -------------------------------------------------- LilyGO TTGO LoRa32 V1
#elif defined(BOARD_TTGO_LORA32_V1)
  #define BOARD_NAME     "TTGO LoRa32 V1"
  #define RADIO_SX1276
  #define LORA_SCK       5
  #define LORA_MISO      19
  #define LORA_MOSI      27
  #define LORA_NSS       18
  #define LORA_RST       14
  #define LORA_DIO0      26
  #define LORA_DIO1      33
  #define HAS_DISPLAY
  #define DISPLAY_SSD1306
  #define OLED_SDA       4
  #define OLED_SCL       15
  #define OLED_RST       16
  #define HAS_BUTTON
  #define PIN_BUTTON     0
  #define HAS_LED
  #define PIN_LED        2

// ------------------------------------------------ LilyGO TTGO LoRa32 V2.1
#elif defined(BOARD_TTGO_LORA32_V21)
  #define BOARD_NAME     "TTGO LoRa32 V2.1"
  #define RADIO_SX1276
  #define LORA_SCK       5
  #define LORA_MISO      19
  #define LORA_MOSI      27
  #define LORA_NSS       18
  #define LORA_RST       23
  #define LORA_DIO0      26
  #define LORA_DIO1      33
  #define HAS_DISPLAY
  #define DISPLAY_SSD1306
  #define OLED_SDA       21
  #define OLED_SCL       22
  #define OLED_RST       -1            // сброса нет, экран стартует сам
  #define HAS_BATTERY
  #define PIN_VBAT_ADC   35
  #define VBAT_DIVIDER   2.0f
  #define HAS_BUTTON
  #define PIN_BUTTON     0
  #define HAS_LED
  #define PIN_LED        25

// -------------------------------------------------------- LilyGO T3-S3 (S3)
#elif defined(BOARD_LILYGO_T3S3)
  #define BOARD_NAME     "LilyGO T3-S3"
  #define RADIO_SX1262
  #define LORA_SCK       5
  #define LORA_MISO      3
  #define LORA_MOSI      6
  #define LORA_NSS       7
  #define LORA_RST       8
  #define LORA_BUSY      34
  #define LORA_DIO1      33
  #define RADIO_HAS_TCXO
  #define RADIO_TCXO_V   1.8f
  #define RADIO_DIO2_RF_SWITCH
  #define HAS_DISPLAY
  #define DISPLAY_SSD1306
  #define OLED_SDA       18
  #define OLED_SCL       17
  #define OLED_RST       -1
  #define HAS_BATTERY
  #define PIN_VBAT_ADC   1
  #define VBAT_DIVIDER   2.0f
  #define HAS_BUTTON
  #define PIN_BUTTON     0
  #define HAS_LED
  #define PIN_LED        37

// ------------------------------------------------------ LilyGO T-Beam v1.1
#elif defined(BOARD_TBEAM_V11)
  #define BOARD_NAME     "T-Beam v1.1"
  #define RADIO_SX1276
  #define LORA_SCK       5
  #define LORA_MISO      19
  #define LORA_MOSI      27
  #define LORA_NSS       18
  #define LORA_RST       23
  #define LORA_DIO0      26
  #define LORA_DIO1      33
  #define HAS_DISPLAY
  #define DISPLAY_SSD1306
  #define OLED_SDA       21
  #define OLED_SCL       22
  #define OLED_RST       -1
  // Питанием экрана и радио заведует контроллер AXP192 по той же шине I2C.
  // Без его инициализации плата выглядит мёртвой — см. boardPowerOn() в main.cpp.
  #define HAS_AXP192
  #define AXP192_ADDR    0x34
  #define HAS_BUTTON
  #define PIN_BUTTON     38
  #define HAS_LED
  #define PIN_LED        4

// ------------------------- Обобщённая ESP32 + RFM95/SX1276 (самосбор, шилды)
#elif defined(BOARD_GENERIC_SX1276)
  #define BOARD_NAME     "ESP32 + SX1276"
  #define RADIO_SX1276
  #ifndef LORA_SCK
    #define LORA_SCK     18
    #define LORA_MISO    19
    #define LORA_MOSI    23
    #define LORA_NSS     5
    #define LORA_RST     14
    #define LORA_DIO0    26
    #define LORA_DIO1    33
  #endif
  #define HAS_BUTTON
  #define PIN_BUTTON     0

// ------------------- Обобщённая ESP32-S3 + SX1262/SX1268/LLCC68 (E22, Ra-01)
#elif defined(BOARD_GENERIC_SX126X)
  #ifndef BOARD_NAME
    #define BOARD_NAME   "ESP32 + SX126x"
  #endif
  #if !defined(RADIO_SX1262) && !defined(RADIO_SX1268) && !defined(RADIO_LLCC68)
    #define RADIO_SX1262
  #endif
  #ifndef LORA_SCK
    #define LORA_SCK     12
    #define LORA_MISO    13
    #define LORA_MOSI    11
    #define LORA_NSS     10
    #define LORA_RST     5
    #define LORA_BUSY    4
    #define LORA_DIO1    6
  #endif
  #define HAS_BUTTON
  #define PIN_BUTTON     0
  // У модулей E22 антенный тракт переключается внешними ножками RXEN/TXEN.
  // Если они есть — задайте -D PIN_RF_RXEN=.. -D PIN_RF_TXEN=.., HAL их подхватит.

#else
  #error "ЭФИРНЕТ: не выбрана плата. Укажите -D BOARD_HELTEC_V3 (или другой профиль из board_pins.h)"
#endif

// ---- значения по умолчанию для необязательных вещей ----
#ifndef VEXT_ON
  #define VEXT_ON LOW
#endif
#ifndef OLED_RST
  #define OLED_RST -1
#endif
#ifndef RADIO_TCXO_V
  #define RADIO_TCXO_V 0.0f     // 0 = кварц, а не TCXO
#endif

// Семейство чипа — чтобы дальше по коду не перечислять все модели.
#if defined(RADIO_SX1262) || defined(RADIO_SX1268) || defined(RADIO_LLCC68)
  #define RADIO_IS_SX126X
#elif defined(RADIO_SX1276) || defined(RADIO_SX1278) || defined(RADIO_RFM95)
  #define RADIO_IS_SX127X
#else
  #error "ЭФИРНЕТ: не задан тип радиочипа"
#endif
