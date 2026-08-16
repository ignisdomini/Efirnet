<?php
// ЭФИРНЕТ — что лежит в каталоге fw/ и сколько раз этим прошивались.
declare(strict_types=1);
require_once __DIR__ . '/inc/auth.php';
adminRequire();

$fwDir = __DIR__ . '/../fw';
$builds = [];
foreach (glob($fwDir . '/*/manifest.json') ?: [] as $file) {
    $m = json_decode((string)file_get_contents($file), true);
    if (!is_array($m)) continue;
    $env = basename(dirname($file));
    $size = 0;
    foreach ($m['parts'] ?? [] as $p) {
        $f = dirname($file) . '/' . basename((string)$p['path']);
        if (is_file($f)) $size += filesize($f);
    }
    $builds[$env] = ['env' => $env, 'm' => $m, 'size' => $size, 'mtime' => filemtime($file)];
}
ksort($builds);

$stats = [];
foreach (qall("SELECT target, type, COUNT(*) c FROM events WHERE type IN ('flash_ok','flash_error') GROUP BY 1,2") as $r) {
    $stats[$r['target']][$r['type']] = (int)$r['c'];
}
$errors = qall("SELECT value, COUNT(*) c FROM events WHERE type='flash_error' GROUP BY value ORDER BY c DESC LIMIT 10");

adminHeader('Прошивки');
?>
<p class="adm__hint">
  Список формируется из каталога <code>fw/</code>: каждая подпапка с <code>manifest.json</code>
  автоматически появляется на странице прошивки. Обновить после сборки —
  <code>tools/collect_firmware.ps1</code>.
</p>

<table class="tbl">
  <thead><tr><th>Плата</th><th>Чип</th><th>Версия</th><th>Диапазон</th><th>Размер</th><th>Обновлено</th><th>Прошивок</th></tr></thead>
  <tbody>
  <?php foreach ($builds as $b): ?>
    <tr>
      <td><b><?= e($b['m']['name'] ?? $b['env']) ?></b><br><small class="mono"><?= e($b['env']) ?></small></td>
      <td><?= e($b['m']['chip'] ?? '') ?></td>
      <td class="mono"><?= e($b['m']['version'] ?? '') ?></td>
      <td><?= e($b['m']['band'] ?? '') ?></td>
      <td class="mono"><?= round($b['size'] / 1024) ?> КБ</td>
      <td class="mono"><?= date('Y-m-d H:i', (int)$b['mtime']) ?></td>
      <td class="mono">
        <?= (int)($stats[$b['env']]['flash_ok'] ?? 0) ?> ок
        <?php if (!empty($stats[$b['env']]['flash_error'])): ?>
          / <span class="danger"><?= (int)$stats[$b['env']]['flash_error'] ?> ошибок</span>
        <?php endif; ?>
      </td>
    </tr>
  <?php endforeach; ?>
  <?php if (!$builds): ?><tr><td colspan="7">В каталоге <code>fw/</code> пусто.</td></tr><?php endif; ?>
  </tbody>
</table>

<?php if ($errors): ?>
  <h2 class="adm__h2">Частые ошибки прошивки</h2>
  <p class="adm__hint">Текст ошибки от браузера. По нему обычно сразу понятно, кабель это, порт или чип.</p>
  <table class="tbl tbl--sm"><thead><tr><th>Сообщение</th><th class="right">Раз</th></tr></thead><tbody>
    <?php foreach ($errors as $er): ?>
      <tr><td class="mono"><?= e($er['value'] !== '' ? $er['value'] : '(без текста)') ?></td><td class="right mono"><?= (int)$er['c'] ?></td></tr>
    <?php endforeach; ?>
  </tbody></table>
<?php endif; ?>
<?php adminFooter();
