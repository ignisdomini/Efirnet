<?php
// ЭФИРНЕТ — обновление работающего сайта из браузера.
//
// Зачем нужен отдельный файл. Сайт почти целиком лежит в базе: меню, страницы,
// блоки и даже версия статики — это записи MySQL, а не файлы. Поэтому «залил
// архив поверх, и ничего не изменилось» — не поломка, а ожидаемое поведение:
// новые файлы приехали, а база осталась прежней. Скрипты в tools/ делают ровно
// то, что нужно, но требуют SSH, которого на дешёвом хостинге обычно нет.
//
// Открывается по адресу /update.php после входа в админку. После обновления
// файл надо удалить — он сам об этом напомнит.
declare(strict_types=1);
require_once __DIR__ . '/admin/inc/auth.php';
adminRequire();

/**
 * Скрипты обслуживания написаны как консольные: читают $argv и печатают отчёт.
 * Здесь мы их не переписываем, а подсовываем аргументы и перехватываем вывод —
 * иначе одна и та же логика жила бы в двух местах и разъехалась бы при первой правке.
 */
function runTool(string $file, array $args = []): string {
    global $argv;
    $argv = array_merge(['update.php'], $args);
    ob_start();
    try {
        require __DIR__ . '/tools/' . $file;
    } catch (Throwable $e) {
        echo 'ОШИБКА: ' . $e->getMessage();
    }
    return trim((string)ob_get_clean());
}

$steps = [];
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrfCheck();
    $steps = [
        ['Настройки',   runTool('sync_settings.php')],
        ['Меню',        runTool('sync_menu.php')],
        ['Страницы',    runTool('sync_pages.php', ['--apply'])],
        ['Частоты',     runTool('sync_frequency.php', ['--apply'])],
        ['Тексты',      runTool('sync_texts.php', ['--apply'])],
        ['Список плат', runTool('sync_boards.php', ['--apply'])],
        ['Снятие онлайна', runTool('sync_offline.php', ['--apply'])],
        ['Версия статики', runTool('bump_assets.php')],
    ];
    adminLog('site_update', 'update.php');
}

// ------------------------------------------------------------- диагностика
// Три проверки, которые сразу отвечают на вопрос «а файлы-то доехали?».
$css   = __DIR__ . '/assets/css/site.css';
$cssOk = is_file($css) && str_contains((string)file_get_contents($css), 'Авангард и техника');
$exe   = __DIR__ . '/dl/efirnet-windows.exe';
$exeOk = is_file($exe) && filesize($exe) > 10_000_000;
$fwOk  = is_file(__DIR__ . '/fw/heltec_v3/manifest.json');
$chat  = array_filter([
    'chat.php'            => is_file(__DIR__ . '/chat.php'),
    'assets/css/chat.css' => is_file(__DIR__ . '/assets/css/chat.css'),
    'assets/js/chat.js'   => is_file(__DIR__ . '/assets/js/chat.js'),
]);

// Файлы снятого онлайн-контура. Архив обновления умеет только добавлять
// и перезаписывать, поэтому приёмные точки остаются на сервере живыми
// и продолжают принимать данные — ровно то, ради отсутствия чего контур
// и убирали. Это не косметика: пока sync.php на месте, платы старых версий
// продолжат сливать туда позиции.
$stale = array_filter([
    'api/sync.php'       => is_file(__DIR__ . '/api/sync.php'),
    'api/poll.php'       => is_file(__DIR__ . '/api/poll.php'),
    'api/send.php'       => is_file(__DIR__ . '/api/send.php'),
    'api/nodes.php'      => is_file(__DIR__ . '/api/nodes.php'),
    'map.php'            => is_file(__DIR__ . '/map.php'),
    'assets/js/map.js'   => is_file(__DIR__ . '/assets/js/map.js'),
    'admin/devices.php'  => is_file(__DIR__ . '/admin/devices.php'),
    'admin/traffic.php'  => is_file(__DIR__ . '/admin/traffic.php'),
    'cron/cleanup.php'   => is_file(__DIR__ . '/cron/cleanup.php'),
]);

adminHeader('Обновление сайта');
?>
<p class="adm__hint">
  Файлы сайта вы уже заменили. Здесь обновляется база: настройки, меню, страницы
  и частоты. Все действия можно повторять — они не трогают то, что вы правили в админке.
</p>

<h2 class="adm__h2">Что приехало с архивом</h2>
<table class="tbl tbl--sm">
  <tr><th>Новое оформление (assets/css/site.css)</th>
      <td><?= $cssOk ? '<span class="tag ok">на месте</span>'
                     : '<span class="tag" style="color:#FF2B12">старый файл — архив не распаковался сюда</span>' ?></td></tr>
  <tr><th>Приложение для Windows (dl/efirnet-windows.exe)</th>
      <td><?= $exeOk ? '<span class="tag ok">' . round(filesize($exe) / 1048576) . ' МБ</span>'
                     : '<span class="tag" style="color:#FF2B12">нет файла</span>' ?></td></tr>
  <tr><th>Прошивки (fw/)</th>
      <td><?= $fwOk ? '<span class="tag ok">на месте</span>'
                    : '<span class="tag" style="color:#FF2B12">нет</span>' ?></td></tr>
</table>

<?php if (!$cssOk): ?>
  <div class="warn">
    Файлы не доехали до корня сайта. Чаще всего архив распаковали в подпапку —
    проверьте, что <code>index.php</code> и <code>assets/</code> лежат прямо в корне,
    а не внутри каталога вроде <code>efirnet-site-1.1/</code>.
  </div>
<?php endif; ?>

<?php if ($chat): ?>
  <div class="warn">
    Остались файлы снятого раздела «Эфир» — удалите вручную, архив умеет добавлять
    файлы, но не удалять:<br>
    <code><?= e(implode('</code>, <code>', array_keys($chat))) ?></code>
  </div>
<?php endif; ?>

<?php if ($stale): ?>
  <div class="warn">
    <b>Остались файлы снятого онлайн-контура — удалите их с сервера.</b><br>
    Архив обновления добавляет и перезаписывает файлы, но не удаляет. Пока эти
    приёмные точки лежат на месте, они продолжают работать: платы со старой
    прошивкой будут сливать туда позиции, и сеть останется видимой снаружи.<br><br>
    <code><?= e(implode('</code>, <code>', array_keys($stale))) ?></code>
    <br><br>
    После удаления файлов запустите из командной строки
    <code>php tools/sync_drop_online.php --apply</code> — он удалит из базы
    накопленные позиции узлов, тексты каналов и идентификаторы устройств.
    Операция необратима, сделайте дамп базы заранее.
  </div>
<?php endif; ?>

<h2 class="adm__h2">Обновить базу</h2>
<?php if ($steps): ?>
  <div class="ok">Готово. Ниже отчёт по каждому шагу.</div>
  <table class="tbl">
    <?php foreach ($steps as [$name, $out]): ?>
      <tr><th style="width:180px"><?= e($name) ?></th>
          <td class="mono"><?= nl2br(e($out ?: '—')) ?></td></tr>
    <?php endforeach; ?>
  </table>
  <p class="adm__hint">
    Проверьте: <a href="/?p=windows" target="_blank">страница «ЭФИРНЕТ для Windows»</a> ·
    <a href="/flash.php" target="_blank">список плат</a> ·
    <a href="/" target="_blank">главная</a>.
  </p>
  <div class="warn"><b>Удалите файл <code>update.php</code> с сервера.</b>
    Он выполняет изменения в базе, и держать его на работающем сайте незачем.</div>
<?php else: ?>
  <form method="post">
    <input type="hidden" name="csrf" value="<?= e(csrf()) ?>">
    <p class="adm__hint">Будут выполнены пять шагов: новые настройки, меню, страницы,
      частоты (в РФ разрешён участок 868,7–869,2 МГц) и версия статики.</p>
    <button class="btn btn--primary">Обновить базу</button>
  </form>
<?php endif; ?>
<?php adminFooter();
