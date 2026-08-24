# ЭФИРНЕТ — раскладывает собранные прошивки в web/fw/<окружение>/ и пишет manifest.json.
# Запускать после `pio run`. Сайт читает каталог fw/ сам: положил сборку — она появилась на странице.

param(
  # Прошивки чужих сетей качаются с выпусков их авторов и весят под двести
  # мегабайт. Каждый раз это не нужно, поэтому только по явной просьбе.
  [switch]$Foreign
)

$ErrorActionPreference = 'Stop'
$root  = Split-Path $PSScriptRoot -Parent
$build = Join-Path $root 'firmware\.pio\build'
$fwDir = Join-Path $root 'web\fw'
Add-Type -AssemblyName System.IO.Compression.FileSystem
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

$version = '1.2.0'   # 1.2.0 — убран Wi-Fi-шлюз, добавлен сканер эфира и настройка периода маяка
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

# =============================================================================
#  Зеркало для настольной программы.
#
#  Программа читает образы из desktop\fw, сайт — из web\fw. Раньше каталог для
#  программы наполняли руками, и он молча отставал: на сайте новая прошивка,
#  в программе старая, а понять это можно было только по версии в манифесте.
# =============================================================================

$deskFw = Join-Path $root 'desktop\fw'
if (Test-Path $fwDir) {
    New-Item -ItemType Directory -Force -Path $deskFw | Out-Null
    Get-ChildItem $fwDir -Directory | ForEach-Object {
        $dst = Join-Path $deskFw $_.Name
        New-Item -ItemType Directory -Force -Path $dst | Out-Null
        Copy-Item (Join-Path $_.FullName '*') $dst -Force
    }
    Write-Output "зеркало для программы: desktop\fw обновлён"
}

# =============================================================================
#  Прошивки чужих сетей.
#
#  Программа умеет прошивать платы Meshtastic и MeshCore. Их образы не наши,
#  весят два десятка мегабайт и в историю не кладутся — рядом с ними лежат
#  только манифесты с происхождением, версией и лицензией. Этот раздел
#  восстанавливает сами образы из выпусков авторов.
#
#  Запуск:  powershell -ExecutionPolicy Bypass -File tools\collect_firmware.ps1 -Foreign
#
#  Имена файлов в выпусках со временем меняются (в них входит хеш сборки),
#  поэтому нужный файл ищется по образцу через перечень выпуска, а не
#  собирается из строки. Иначе скрипт тихо ломается на следующей же версии.
# =============================================================================

if (-not $Foreign) {
    Write-Output ''
    Write-Output 'Прошивки чужих сетей не трогали. Чтобы скачать их заново: -Foreign'
    return
}

# Windows PowerShell 5.1 по умолчанию берёт устаревший TLS, и GitHub его не принимает.
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$MT_TAG = 'v2.7.26.54e0d8d'      # версия Meshtastic, идущая в комплекте
$MC_TAG = 'companion-v1.17.1'    # версия MeshCore

# Плата -> имя сборки у авторов. Слева наши каталоги, справа их названия:
# они не совпадают ни между собой, ни с нашими, и сводить их приходится руками.
$foreignBoards = @(
  @{ env='heltec_v3';            mt='heltec-v3';           mc='Heltec_v3';               name='Heltec WiFi LoRa 32 V3' }
  @{ env='heltec_v4';            mt='heltec-v4';           mc='heltec_v4';               name='Heltec WiFi LoRa 32 V4' }
  @{ env='heltec_v4_r8';         mt='heltec-v4-r8-oled';   mc='heltec_v4_r8';            name='Heltec WiFi LoRa 32 V4 (R8)' }
  @{ env='heltec_stick_lite_v3'; mt='heltec-wsl-v3';       mc='Heltec_WSL3';             name='Heltec Wireless Stick Lite V3' }
  @{ env='heltec_v2';            mt='';                    mc='Heltec_v2';               name='Heltec WiFi LoRa 32 V2' }
  @{ env='lilygo_t3s3';          mt='tlora-t3s3-v1';       mc='LilyGo_T3S3_sx1262';      name='LilyGO T3-S3' }
  @{ env='ttgo_lora32_v21';      mt='tlora-v2-1-1_6';      mc='LilyGo_TLora_V2_1_1_6';   name='TTGO LoRa32 V2.1' }
  @{ env='tbeam_v11';            mt='tbeam';               mc='';                        name='LilyGO T-Beam v1.1' }
)

function Get-Release([string]$repo, [string]$tag) {
    $u = "https://api.github.com/repos/$repo/releases/tags/$tag"
    return Invoke-RestMethod -Uri $u -Headers @{ 'User-Agent' = 'efirnet-collect' } -UseBasicParsing
}

function Save-Manifest([string]$dir, $obj) {
    $json = $obj | ConvertTo-Json -Depth 5
    [System.IO.File]::WriteAllText((Join-Path $dir 'manifest.json'), $json,
        (New-Object System.Text.UTF8Encoding($false)))
}

$tmp = Join-Path $env:TEMP ('efirnet-fw-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null

try {
    # ---------------------------------------------------------------- MeshCore
    Write-Output ''
    Write-Output "MeshCore $MC_TAG"
    $mcRel = Get-Release 'meshcore-dev/MeshCore' $MC_TAG
    $mcVer = $MC_TAG -replace '^companion-v', ''
    $mcMade = 0

    foreach ($b in $foreignBoards) {
        if (-not $b.mc) { continue }
        # Нужна сборка companion по USB и обязательно «merged»: в ней загрузчик,
        # разделы и приложение одним куском, который пишется с нулевого адреса.
        $pat = '^' + [regex]::Escape($b.mc) + '_companion_radio_usb-.*-merged\.bin$'
        $asset = $mcRel.assets | Where-Object { $_.name -match $pat } | Select-Object -First 1
        if (-not $asset) { Write-Output "  пропуск $($b.env): нет сборки $($b.mc)"; continue }

        $dst = Join-Path $root ('desktop\fw-meshcore\' + $b.env)
        New-Item -ItemType Directory -Force -Path $dst | Out-Null
        Invoke-WebRequest -Uri $asset.browser_download_url -OutFile (Join-Path $dst 'firmware.bin') -UseBasicParsing

        Save-Manifest $dst ([ordered]@{
            network  = 'meshcore'
            name     = 'MeshCore · ' + $b.name
            version  = $mcVer
            upstream = 'https://github.com/meshcore-dev/MeshCore'
            release  = $MC_TAG
            license  = 'MIT'
            variant  = $b.mc
            note     = 'Сборка companion по USB: плата разговаривает с программой через кабель.'
            parts    = @([ordered]@{ path = 'firmware.bin'; offset = 0 })
        })
        $kb = [math]::Round((Get-Item (Join-Path $dst 'firmware.bin')).Length / 1KB)
        Write-Output ("  готово {0,-22} {1,5} КБ" -f $b.env, $kb)
        $mcMade++
    }

    # -------------------------------------------------------------- Meshtastic
    Write-Output ''
    Write-Output "Meshtastic $MT_TAG"
    $mtRel = Get-Release 'meshtastic/firmware' $MT_TAG
    $mtVer = $MT_TAG -replace '^v', ''

    # Какой плате какой архив — берём из перечня самого выпуска, а не угадываем:
    # платы переезжают между семействами от версии к версии.
    $listAsset = $mtRel.assets | Where-Object { $_.name -eq "firmware-$mtVer.json" } | Select-Object -First 1
    $platformOf = @{}
    if ($listAsset) {
        $listFile = Join-Path $tmp 'targets.json'
        Invoke-WebRequest -Uri $listAsset.browser_download_url -OutFile $listFile -UseBasicParsing
        $targets = (Get-Content $listFile -Raw | ConvertFrom-Json).targets
        foreach ($t in $targets) { $platformOf[$t.board] = $t.platform }
    }

    # Архивы качаются по одному на семейство и переиспользуются: тот, что для
    # ESP32-S3, весит больше полутора сотен мегабайт, и тянуть его на каждую
    # плату отдельно было бы издевательством.
    $needed = @{}
    foreach ($b in $foreignBoards) {
        if (-not $b.mt) { continue }
        $plat = $platformOf[$b.mt]
        if (-not $plat) { Write-Output "  пропуск $($b.env): $($b.mt) нет в перечне выпуска"; continue }
        $needed[$plat] = $true
    }

    $zips = @{}
    foreach ($plat in $needed.Keys) {
        $a = $mtRel.assets | Where-Object { $_.name -eq "firmware-$plat-$mtVer.zip" } | Select-Object -First 1
        if (-not $a) { Write-Output "  нет архива для $plat"; continue }
        $z = Join-Path $tmp "$plat.zip"
        $mb = [math]::Round($a.size / 1MB)
        Write-Output "  качаю firmware-$plat-$mtVer.zip ($mb МБ)…"
        Invoke-WebRequest -Uri $a.browser_download_url -OutFile $z -UseBasicParsing
        $zips[$plat] = $z
    }

    $mtMade = 0
    foreach ($b in $foreignBoards) {
        if (-not $b.mt) { continue }
        $plat = $platformOf[$b.mt]
        if (-not $plat -or -not $zips.ContainsKey($plat)) { continue }

        $zip = [System.IO.Compression.ZipFile]::OpenRead($zips[$plat])
        try {
            # Нужен образ factory: в нём загрузчик, таблица разделов и приложение
            # одним куском. Обычный firmware-*.bin — только приложение, и записать
            # его с нулевого адреса значит получить плату, которая не загрузится.
            $pat = '^firmware-' + [regex]::Escape($b.mt) + '-.*\.factory\.bin$'
            $entry = $zip.Entries | Where-Object { $_.Name -match $pat } | Select-Object -First 1
            if (-not $entry) { Write-Output "  пропуск $($b.env): нет factory-образа $($b.mt)"; continue }

            $dst = Join-Path $root ('desktop\fw-meshtastic\' + $b.env)
            New-Item -ItemType Directory -Force -Path $dst | Out-Null
            [System.IO.Compression.ZipFileExtensions]::ExtractToFile(
                $entry, (Join-Path $dst 'firmware.bin'), $true)

            Save-Manifest $dst ([ordered]@{
                network  = 'meshtastic'
                name     = 'Meshtastic · ' + $b.name
                version  = $mtVer
                upstream = 'https://github.com/meshtastic/firmware'
                release  = $MT_TAG
                license  = 'GPL-3.0'
                variant  = $b.mt
                note     = 'Образ factory: загрузчик, разделы и приложение внутри, пишется с нуля.'
                parts    = @([ordered]@{ path = 'firmware.bin'; offset = 0 })
            })
            $kb = [math]::Round((Get-Item (Join-Path $dst 'firmware.bin')).Length / 1KB)
            Write-Output ("  готово {0,-22} {1,5} КБ" -f $b.env, $kb)
            $mtMade++
        } finally { $zip.Dispose() }
    }

    Write-Output ''
    Write-Output "чужие сети: Meshtastic $mtMade, MeshCore $mcMade"
    Write-Output 'Лицензии и происхождение — desktop\THIRD-PARTY.md'
} finally {
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
