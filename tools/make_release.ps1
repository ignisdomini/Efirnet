# ЭФИРНЕТ — сборка комплекта для распространения.
# Кладёт в release\ всё, что отдаётся наружу: приложение, сайт с установщиком,
# прошивки и материалы карточки магазина.
#
#   powershell -ExecutionPolicy Bypass -File tools\make_release.ps1
#
# Перед запуском должны быть собраны: релизный APK (gradle assembleRelease)
# и прошивки (pio run + tools\collect_firmware.ps1).
#
# ВНИМАНИЕ при правке этого файла: он обязан лежать в UTF-8 С BOM.
# Windows PowerShell 5.1 без BOM читает его как ANSI и падает на кириллице
# в первой же строковой константе.

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$ver  = '1.2'
$out  = Join-Path $root 'release'

Add-Type -AssemblyName System.IO.Compression.FileSystem

# Свой упаковщик вместо Compress-Archive.
#
# Compress-Archive в Windows PowerShell 5.1 пишет в имена записей ОБРАТНЫЕ слэши.
# Windows это переваривает, а unzip на Linux — нет: он создаёт один файл с именем
# «inc\config.php» вместо каталога inc с файлом внутри. Сайт после распаковки
# на хостинге просто не запускается, и причина совершенно неочевидна.
# Здесь имена записей собираются вручную через прямой слэш.
function New-Zip([string]$src, [string]$dest) {
    if (Test-Path $dest) { Remove-Item $dest -Force }
    $zip = [System.IO.Compression.ZipFile]::Open($dest, 'Create')
    try {
        $base = (Resolve-Path $src).Path.TrimEnd('\') + '\'
        # -Force обязателен: без него в архив не попадут .htaccess и прочие точечные файлы.
        Get-ChildItem -Path $src -Recurse -File -Force | ForEach-Object {
            $rel = $_.FullName.Substring($base.Length) -replace '\\', '/'
            [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $zip, $_.FullName, $rel, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
        }
    } finally { $zip.Dispose() }
}

# Каталог пересобираем с нуля: иначе в комплект незаметно доедет файл от прошлой версии.
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force -Path $out | Out-Null

# ---------------------------------------------------------------- приложение
$apk = Join-Path $root 'android\app\build\outputs\apk\release\app-release.apk'
if (-not (Test-Path $apk)) { throw 'Нет релизного APK. Сначала: gradle assembleRelease' }
Copy-Item $apk (Join-Path $out "efirnet-$ver.apk")

# Экземпляр в web\dl\ — тот, что отдаёт кнопка «скачать» на сайте.
# Этой строки не было, и сайт молча раздавал APK прошлого выпуска: сборка
# проходила, размеры выглядели правдоподобно, ничего не падало. Заметить
# можно было, только сравнив размер файла внутри архива и рядом с ним.
Copy-Item $apk (Join-Path $root 'web\dl\efirnet.apk') -Force

# Сверка: то, что уезжает на сайт, обязано совпадать со сборкой. Оба файла
# раздаются людям, и разъехаться молча они больше не должны.
$siteApk = Join-Path $root 'web\dl\efirnet.apk'
if ((Get-Item $apk).Length -ne (Get-Item $siteApk).Length) {
    throw 'APK на сайте не совпадает со сборкой'
}

# ------------------------------------------------------ приложение Windows
# Экземпляр в web\dl\ — тот, что отдаёт сайт; в release кладём копию, чтобы
# комплект можно было передать целиком, не разбирая сайт по каталогам.
$exe = Join-Path $root 'desktop\dist\EFIRNET 1.2.0.exe'
if (Test-Path $exe) {
    Copy-Item $exe (Join-Path $root 'web\dl\efirnet-windows.exe') -Force
    Copy-Item $exe (Join-Path $out "efirnet-windows-$ver.exe")
} else {
    Write-Output 'ВНИМАНИЕ: exe для Windows не собран (npm run dist в desktop\) — в комплект не попадёт'
}

# ---------------------------------------------------------------------- сайт
# Временная копия, из которой вычищается всё, чему на чужом сервере делать нечего.
$tmp = Join-Path $env:TEMP "efirnet-site-$ver"
if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
Copy-Item (Join-Path $root 'web') $tmp -Recurse

# КРИТИЧНО: inc\config.php содержит пароль к базе разработчика. В чужой архив
# он попасть не должен ни при каких обстоятельствах — установщик создаст свой.
Remove-Item (Join-Path $tmp 'inc\config.php') -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $tmp 'tools\fake_node.php') -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $tmp 'CONTENT.md') -Force -ErrorAction SilentlyContinue
Get-ChildItem (Join-Path $tmp 'assets\uploads') -File -ErrorAction SilentlyContinue | Remove-Item -Force

if (Test-Path (Join-Path $tmp 'inc\config.php')) { throw 'config.php остался в комплекте, сборка прервана' }

New-Zip $tmp (Join-Path $out "efirnet-site-$ver.zip")

# ------------------------------------------------- пакет обновления сайта
# Тот же набор файлов, но без установщика: на работающем сайте install.php
# не нужен, а лежащий рядом с живой базой он опасен. Обновление намеренно
# сделано полной заменой файлов, а не выборкой изменённых: угадывать, что
# именно стоит на чужом сервере, — верный способ оставить половину сайта старой.
Remove-Item (Join-Path $tmp 'install.php') -Force -ErrorAction SilentlyContinue

$howto = @"
ЭФИРНЕТ $ver — обновление работающего сайта

1. Сделайте копию базы и файлов. Дальше действия необратимы.

2. Распакуйте архив в корень сайта поверх существующих файлов.
   Файл inc/config.php в архиве отсутствует — ваши настройки базы уцелеют.

3. Удалите вручную три файла, если они остались от прежних версий:
      chat.php
      assets/css/chat.css
      assets/js/chat.js
   Раздел «Эфир» снят с сайта, и ссылок на них больше нет.

4. Выполните в каталоге сайта (через SSH или планировщик хостинга):
      php tools/sync_settings.php
      php tools/sync_menu.php
      php tools/sync_pages.php --apply
      php tools/sync_frequency.php --apply
      php tools/bump_assets.php

   Что делает каждый:
      sync_settings  — добавляет настройки, появившиеся в новой версии
      sync_menu      — приводит меню к текущему набору разделов
      sync_pages     — добавляет новые страницы (сейчас «ЭФИРНЕТ для Windows»)
      sync_frequency — переписывает частоты: в РФ разрешён участок 868,7-869,2 МГц
      bump_assets    — поднимает версию CSS и JS, чтобы браузеры перечитали оформление

   Все они безопасно запускаются повторно и не трогают то, что вы правили в админке.

5. Проверьте:
      https://ваш-домен/?p=windows        — страница загрузки appears в меню
      https://ваш-домен/dl/efirnet-windows.exe  — файл скачивается
      https://ваш-домен/flash.php         — в списке плат стоит версия 1.1.0

ЕСЛИ SSH НЕТ (обычное дело на дешёвом хостинге) — пункт 4 делается из браузера:

   а) войдите в админку: https://ваш-домен/admin/
   б) откройте https://ваш-домен/update.php
   в) страница сама проверит, доехали ли файлы, и выполнит все пять шагов
      по кнопке «Обновить базу»
   г) удалите update.php с сервера

ВАЖНО, ПОЧЕМУ БЕЗ ПУНКТА 4 «НИЧЕГО НЕ МЕНЯЕТСЯ». Меню, страницы, тексты блоков
и даже версия CSS хранятся в базе, а не в файлах. Заливка архива обновляет файлы,
но база остаётся прежней — и сайт выглядит точно так же, как до обновления.
Это не поломка, а порядок вещей: пункт 4 обязателен.
"@
[System.IO.File]::WriteAllText((Join-Path $tmp 'КАК-ОБНОВИТЬ.txt'), $howto,
    (New-Object System.Text.UTF8Encoding($true)))

New-Zip $tmp (Join-Path $out "efirnet-site-update-$ver.zip")

# --------------------------------------------- лёгкий пакет: только код и тексты
# Полный архив на 80 МБ — это почти целиком приложение для Windows и прошивки,
# которые меняются редко. Гонять их по FTP при каждой правке сайта незачем,
# поэтому есть второй вариант: страницы, стили, скрипты и админка, и ничего тяжёлого.
# Прошивки и приложение для Windows выкидываем: вместе они дают 80 МБ и меняются
# редко. А вот APK остаётся — он весит двенадцать мегабайт и обновляется вместе
# с приложением, то есть чаще всего именно ради него обновление и делается.
Remove-Item (Join-Path $tmp 'fw') -Recurse -Force -ErrorAction SilentlyContinue
Get-ChildItem (Join-Path $tmp 'dl') -Filter *.exe -ErrorAction SilentlyContinue | Remove-Item -Force

$lite = @"
ЭФИРНЕТ $ver — обновление сайта, только код и тексты

В этом архиве НЕТ двух тяжёлых частей:
   fw/                      образы прошивок для страницы «Прошивка»
   dl/efirnet-windows.exe   приложение для Windows (73 МБ)

Они меняются редко, и гонять 80 МБ по FTP ради правки страницы незачем.
Если обновились и они — берите efirnet-site-update-$ver.zip целиком
или залейте эти две части отдельно из полного архива.

Приложение для Android (dl/efirnet.apk) в архиве ЕСТЬ: оно весит двенадцать
мегабайт и обновляется вместе с приложением.

ПОРЯДОК

1. Сделайте копию базы и файлов.

2. Распакуйте архив в корень сайта поверх существующих файлов.
   inc/config.php в архиве отсутствует — ваши настройки базы уцелеют.
   Проверьте, что доехал .htaccess: файловые менеджеры хостингов часто
   прячут файлы, начинающиеся с точки.

3. Удалите вручную, если остались от прежних версий:
      chat.php
      assets/css/chat.css
      assets/js/chat.js

4. ОБЯЗАТЕЛЬНО обновите базу — иначе на сайте не изменится ничего.
   Меню, страницы, тексты блоков и версия CSS хранятся в базе, а не в файлах.

   Есть SSH — выполните в каталоге сайта:
      php tools/sync_settings.php
      php tools/sync_menu.php
      php tools/sync_pages.php --apply
      php tools/sync_frequency.php --apply
      php tools/bump_assets.php

   Нет SSH — сделайте это из браузера:
      войдите в https://ваш-домен/admin/
      откройте https://ваш-домен/update.php
      нажмите «Обновить базу»
      удалите update.php с сервера

5. Проверьте:
      /?p=manifest    новая страница «Манифест»
      /?p=windows     страница приложения для Windows
      /               в меню появились «Манифест» и «Для Windows»
"@
[System.IO.File]::WriteAllText((Join-Path $tmp 'КАК-ОБНОВИТЬ.txt'), $lite,
    (New-Object System.Text.UTF8Encoding($true)))

New-Zip $tmp (Join-Path $out "efirnet-site-update-code-$ver.zip")
Remove-Item -Recurse -Force $tmp

# ------------------------------------------------------------------ прошивки
$fw = Join-Path $root 'web\fw'
if (-not (Get-ChildItem $fw -Directory -ErrorAction SilentlyContinue)) { throw 'Нет прошивок в web\fw' }
New-Zip $fw (Join-Path $out "efirnet-firmware-$ver.zip")

# ------------------------------------------------------- материалы магазина
$store = Join-Path $out 'store'
New-Item -ItemType Directory -Force -Path $store | Out-Null
Copy-Item (Join-Path $root 'store\icon-512.png')   $store
Copy-Item (Join-Path $root 'store\DESCRIPTION.md') $store
Copy-Item (Join-Path $root 'store\RUSTORE.md')     $store
# Скриншоты в комплект намеренно не кладутся, пока их не пересняли под 1.1.
# Снимки от 1.0 показывают приложение без вкладки «ЛС», со старыми пузырями чата
# и другими настройками. Приложить их к карточке хуже, чем не приложить ничего:
# человек загрузит в магазин картинки, не совпадающие с тем, что он ставит.
$shots = Join-Path $root 'store\screenshots'
if (Test-Path $shots) {
    Copy-Item $shots $store -Recurse
} else {
    $note = @'
Скриншоты для карточки RuStore ещё не сняты.

Магазин требует не меньше трёх — без них карточку не опубликуют.

Снимки от версии 1.0 лежат в store\screenshots-1.0-устаревшие\ и в комплект
намеренно не включены: на них приложение без вкладки «ЛС», со старым оформлением
чата и другими настройками.

Что снимать в первую очередь: переписку с сообщениями от собеседника и карту
с подписанными узлами. Для обоих нужны два включённых модуля рядом — на пустой
сети чат пуст, а на карте нет ни одного узла с позицией.
'@
    New-Item -ItemType Directory -Force -Path (Join-Path $store 'screenshots') | Out-Null
    [System.IO.File]::WriteAllText(
        (Join-Path $store 'screenshots\ПРОЧИТАЙТЕ.txt'), $note,
        (New-Object System.Text.UTF8Encoding($true)))
}

# Памятка получателю. Исходник живёт в репозитории: каталог release\ скрипт
# каждый раз сносит целиком, и файл, лежащий только там, пропал бы при первой пересборке.
Copy-Item (Join-Path $root 'RELEASE.md') (Join-Path $out 'README.md')

Get-ChildItem $out -Recurse -File |
    Select-Object @{n='file';e={$_.FullName.Replace("$out\", '')}},
                  @{n='MB';e={[math]::Round($_.Length / 1MB, 2)}} |
    Format-Table -AutoSize
Write-Output "готово: $out"
