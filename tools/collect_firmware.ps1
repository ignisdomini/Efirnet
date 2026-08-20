# ЭФИРНЕТ — раскладывает собранные прошивки в web/fw/<окружение>/ и пишет manifest.json.
# Запускать после `pio run`. Сайт читает каталог fw/ сам: положил сборку — она появилась на странице.

$ErrorActionPreference = 'Stop'
$root  = Split-Path $PSScriptRoot -Parent
$build = Join-Path $root 'firmware\.pio\build'
$fwDir = Join-Path $root 'web\fw'
$bootApp0 = "$env:USERPROFILE\.platformio\packages\framework-arduinoespressif32\tools\partitions\boot_app0.bin"

# Смещение загрузчика зависит от семейства: у ESP32-S3 это 0x0, у обычного ESP32 — 0x1000.
$boards = @(
  @{ env='heltec_v3';            name='Модуль чрезвычайной связи · Heltec WiFi LoRa 32 V3';     chip='ESP32-S3 + SX1262'; s3=$true;  display='экран SSD1306'; notes='' }
  @{ env='heltec_v4';             name='Модуль чрезвычайной связи · Heltec WiFi LoRa 32 V4';           chip='ESP32-S3 + SX1262 + усилитель'; s3=$true;  display='экран SSD1315'; notes='мощность выставляется по найденному усилителю, прошивка только через режим загрузчика' }
  @{ env='heltec_v4_r8';          name='Модуль чрезвычайной связи · Heltec WiFi LoRa 32 V4 (R8)';     chip='ESP32-S3 + SX1262 + усилитель'; s3=$true;  display='экран SSD1315'; notes='мощность занижена под усилитель, прошивка только через режим загрузчика' }
  @{ env='heltec_stick_lite_v3'; name='Модуль чрезвычайной связи · Heltec Stick Lite V3';       chip='ESP32-S3 + SX1262'; s3=$true;  display='без экрана';    notes='' }
  @{ env='heltec_v2';            name='Модуль чрезвычайной связи · Heltec WiFi LoRa 32 V2';     chip='ESP32 + SX1276';    s3=$false; display='экран SSD1306'; notes='' }
  @{ env='lilygo_t3s3';          name='Модуль чрезвычайной связи · LilyGO T3-S3';               chip='ESP32-S3 + SX1262'; s3=$true;  display='экран SSD1306'; notes='' }
  @{ env='tdeck_plus';           name='Модуль чрезвычайной связи · LilyGO T-Deck Plus';          chip='ESP32-S3 + SX1262 + PSRAM'; s3=$true; display='цветной ST7789 320×240'; notes='клавиатура/трекбол; прошивка только через режим загрузчика' }
  @{ env='ttgo_lora32_v1';       name='Модуль чрезвычайной связи · TTGO LoRa32 V1';             chip='ESP32 + SX1276';    s3=$false; display='экран SSD1306'; notes='без измерения батареи' }
  @{ env='ttgo_lora32_v21';      name='Модуль чрезвычайной связи · TTGO LoRa32 V2.1';           chip='ESP32 + SX1276';    s3=$false; display='экран SSD1306'; notes='' }
  @{ env='tbeam_v11';            name='Модуль чрезвычайной связи · LilyGO T-Beam v1.1';         chip='ESP32 + SX1276';    s3=$false; display='экран SSD1306'; notes='питание через AXP192' }
  @{ env='generic_sx1276';       name='Модуль чрезвычайной связи · самосбор ESP32 + SX1276';    chip='ESP32 + SX1276';    s3=$false; display='экран опционально'; notes='пины по умолчанию, см. board_pins.h' }
  @{ env='generic_sx1262';       name='Модуль чрезвычайной связи · самосбор ESP32-S3 + SX1262'; chip='ESP32-S3 + SX1262'; s3=$true;  display='экран опционально'; notes='пины по умолчанию, см. board_pins.h' }
  @{ env='generic_sx1268_433';   name='Модуль чрезвычайной связи · самосбор SX1268 (433 МГц)';chip='ESP32 + SX1268';    s3=$false; display='экран опционально'; notes='диапазон 433 МГц' }
)

$version = '1.1.0'   # 1.1.0 — несущая 868.950 МГц вместо 869.525
$made = 0

foreach ($b in $boards) {
  $src = Join-Path $build $b.env
  if (-not (Test-Path (Join-Path $src 'firmware.bin'))) {
    Write-Output "пропуск $($b.env): не собрано"
    continue
  }
  $dst = Join-Path $fwDir $b.env
  New-Item -ItemType Directory -Force -Path $dst | Out-Null

  Copy-Item (Join-Path $src 'firmware.bin')   (Join-Path $dst 'firmware.bin')   -Force
  Copy-Item (Join-Path $src 'bootloader.bin') (Join-Path $dst 'bootloader.bin') -Force
  Copy-Item (Join-Path $src 'partitions.bin') (Join-Path $dst 'partitions.bin') -Force
  Copy-Item $bootApp0                          (Join-Path $dst 'boot_app0.bin')  -Force

  $bootOffset = if ($b.s3) { 0 } else { 4096 }
  $manifest = [ordered]@{
    name    = $b.name
    chip    = $b.chip
    version = $version
    band    = if ($b.env -eq 'generic_sx1268_433') { '433 МГц' } else { '868.950 МГц' }
    display = $b.display
    notes   = $b.notes
    parts   = @(
      [ordered]@{ path='bootloader.bin'; offset=$bootOffset }
      [ordered]@{ path='partitions.bin'; offset=32768 }
      [ordered]@{ path='boot_app0.bin';  offset=57344 }
      [ordered]@{ path='firmware.bin';   offset=65536 }
    )
  }
  $json = $manifest | ConvertTo-Json -Depth 5
  [System.IO.File]::WriteAllText((Join-Path $dst 'manifest.json'), $json, (New-Object System.Text.UTF8Encoding($false)))

  $kb = [math]::Round((Get-Item (Join-Path $dst 'firmware.bin')).Length / 1KB)
  # Write-Output, а не Write-Host: иначе вывод не попадает в конвейер,
  # и `collect_firmware.ps1 | Out-File` записывает пустой лог.
  Write-Output ("готово {0,-22} {1,5} КБ  загрузчик 0x{2:x}" -f $b.env, $kb, $bootOffset)
  $made++
}

Write-Output "собрано манифестов: $made"
