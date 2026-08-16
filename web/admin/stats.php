<?php
// ЭФИРНЕТ — статистика посещений. Считается по своим таблицам, без внешних счётчиков.
declare(strict_types=1);
require_once __DIR__ . '/inc/auth.php';
adminRequire();

$days = (int)($_GET['d'] ?? 30);
if (!in_array($days, [1, 7, 30, 90], true)) $days = 30;
$bots = !empty($_GET['bots']);          // показывать ботов отдельно
$botFilter = $bots ? '' : ' AND is_bot = 0';

$since = "NOW() - INTERVAL $days DAY";

$sum = q1("SELECT COUNT(*) views, COUNT(DISTINCT session) sessions, COUNT(DISTINCT ip_hash) uniques
           FROM visits WHERE ts > $since $botFilter");
$botCount = (int)(q1("SELECT COUNT(*) c FROM visits WHERE ts > $since AND is_bot=1")['c'] ?? 0);

// среднее время на странице — из событий dwell
$dwell = q1("SELECT AVG(CAST(value AS UNSIGNED)) a FROM events WHERE type='dwell' AND ts > $since");

// «отказ» = сессия с одним просмотром и без единого события скролла
$bounce = q1("SELECT
    (SELECT COUNT(*) FROM (
        SELECT v.session FROM visits v WHERE v.ts > $since $botFilter
        GROUP BY v.session HAVING COUNT(*) = 1) t) one,
    (SELECT COUNT(DISTINCT session) FROM visits WHERE ts > $since $botFilter) total");

$byDay = qall("SELECT DATE(ts) d, COUNT(*) v, COUNT(DISTINCT session) s
               FROM visits WHERE ts > $since $botFilter GROUP BY DATE(ts) ORDER BY d");
$byHour = qall("SELECT HOUR(ts) h, COUNT(*) v FROM visits WHERE ts > $since $botFilter GROUP BY HOUR(ts) ORDER BY h");

$topPages = qall("SELECT path, COUNT(*) v, COUNT(DISTINCT session) s
                  FROM visits WHERE ts > $since $botFilter GROUP BY path ORDER BY v DESC LIMIT 15");
$refs = qall("SELECT referrer, COUNT(*) v FROM visits
              WHERE ts > $since $botFilter AND referrer <> '' GROUP BY referrer ORDER BY v DESC LIMIT 12");
$utm  = qall("SELECT utm_source, utm_medium, utm_campaign, COUNT(*) v FROM visits
              WHERE ts > $since $botFilter AND utm_source <> '' GROUP BY 1,2,3 ORDER BY v DESC LIMIT 12");
$dev  = qall("SELECT device, COUNT(*) v FROM visits WHERE ts > $since $botFilter GROUP BY device ORDER BY v DESC");
$brw  = qall("SELECT browser, COUNT(*) v FROM visits WHERE ts > $since $botFilter GROUP BY browser ORDER BY v DESC");
$os   = qall("SELECT os, COUNT(*) v FROM visits WHERE ts > $since $botFilter GROUP BY os ORDER BY v DESC");

$blocksSeen = qall("SELECT e.target type, e.value block_id, COUNT(*) v FROM events e
                    WHERE e.type='block_view' AND e.ts > $since GROUP BY 1,2 ORDER BY v DESC LIMIT 20");
$scroll = qall("SELECT target depth, COUNT(*) v FROM events WHERE type='scroll' AND ts > $since GROUP BY target ORDER BY CAST(target AS UNSIGNED)");
$clicks = qall("SELECT target, COUNT(*) v FROM events WHERE type='click' AND ts > $since GROUP BY target ORDER BY v DESC LIMIT 12");

// Воронка прошивки — считаем по сессиям, а не по событиям: иначе один упорный человек
// с пятью попытками выглядел бы как пять пользователей.
function funnelStep(string $cond, int $days): int {
    $r = q1("SELECT COUNT(DISTINCT v.session) c FROM visits v
             LEFT JOIN events e ON e.visit_id = v.id
             WHERE v.ts > NOW() - INTERVAL $days DAY AND v.is_bot = 0 AND ($cond)");
    return (int)($r['c'] ?? 0);
}
$f1 = funnelStep('1=1', $days);
$f2 = funnelStep("v.path LIKE '/flash.php%'", $days);
$f3 = funnelStep("e.type = 'flash_connected'", $days);
$f4 = funnelStep("e.type = 'flash_ok'", $days);

/** Столбчатый график без библиотек: обычный SVG. */
function bars(array $rows, string $kKey, string $vKey, int $h = 120): void {
    if (!$rows) { echo '<p class="adm__hint">Данных пока нет.</p>'; return; }
    $max = max(1, max(array_map(static fn($r) => (int)$r[$vKey], $rows)));
    $w = max(300, count($rows) * 26);
    echo '<div class="chart"><svg viewBox="0 0 ' . $w . ' ' . ($h + 26) . '" preserveAspectRatio="none" height="' . ($h + 26) . '">';
    foreach ($rows as $i => $r) {
        $bh = (int)round((int)$r[$vKey] / $max * $h);
        $x = $i * 26 + 4;
        echo '<rect x="' . $x . '" y="' . ($h - $bh) . '" width="18" height="' . max(1, $bh) . '" rx="3" fill="#FFC400" opacity=".85"><title>'
           . e((string)$r[$kKey] . ': ' . $r[$vKey]) . '</title></rect>';
        echo '<text x="' . ($x + 9) . '" y="' . ($h + 16) . '" font-size="9" fill="#5A6B80" text-anchor="middle">'
           . e(mb_substr((string)$r[$kKey], -5)) . '</text>';
    }
    echo '</svg></div>';
}

function tableRows(array $rows, string $kKey, string $vKey, string $head): void {
    echo '<table class="tbl tbl--sm"><thead><tr><th>' . e($head) . '</th><th class="right">Просмотров</th></tr></thead><tbody>';
    foreach ($rows as $r) {
        echo '<tr><td>' . e((string)($r[$kKey] !== '' ? $r[$kKey] : '—')) . '</td><td class="right mono">' . (int)$r[$vKey] . '</td></tr>';
    }
    if (!$rows) echo '<tr><td colspan="2">Пока пусто.</td></tr>';
    echo '</tbody></table>';
}

adminHeader('Статистика');
?>
<div class="adm__filters">
  <?php foreach ([1 => 'сутки', 7 => 'неделя', 30 => 'месяц', 90 => '3 месяца'] as $d => $t): ?>
    <a class="btn btn--<?= $days === $d ? 'primary' : 'ghost' ?> btn--sm" href="?d=<?= $d ?><?= $bots ? '&bots=1' : '' ?>"><?= e($t) ?></a>
  <?php endforeach; ?>
  <a class="btn btn--<?= $bots ? 'primary' : 'ghost' ?> btn--sm" href="?d=<?= $days ?><?= $bots ? '' : '&bots=1' ?>">
    <?= $bots ? 'с ботами' : 'без ботов' ?>
  </a>
</div>

<div class="tiles">
  <div class="tile"><b><?= (int)$sum['views'] ?></b><span>просмотров</span></div>
  <div class="tile"><b><?= (int)$sum['sessions'] ?></b><span>сессий</span></div>
  <div class="tile"><b><?= (int)$sum['uniques'] ?></b><span>уникальных</span></div>
  <div class="tile"><b><?= $dwell['a'] !== null ? round((float)$dwell['a']) . ' с' : '—' ?></b><span>среднее время</span></div>
  <div class="tile"><b><?= (int)$bounce['total'] ? round((int)$bounce['one'] / (int)$bounce['total'] * 100) . '%' : '—' ?></b><span>сессий с одной страницей</span></div>
  <div class="tile"><b><?= $botCount ?></b><span>заходов ботов</span></div>
</div>

<h2 class="adm__h2">По дням</h2>
<?php bars($byDay, 'd', 'v'); ?>

<h2 class="adm__h2">По часам суток</h2>
<?php bars($byHour, 'h', 'v', 90); ?>

<h2 class="adm__h2">Воронка «зашёл → прошил»</h2>
<div class="funnel">
  <?php
  $steps = [['Зашли на сайт', $f1], ['Открыли «Прошивку»', $f2], ['Подключили плату', $f3], ['Прошили успешно', $f4]];
  foreach ($steps as $i => [$t, $v]):
      $pct = $f1 ? round($v / $f1 * 100) : 0; ?>
    <div class="fstep">
      <div class="fstep__bar"><span style="width:<?= $pct ?>%"></span></div>
      <div class="fstep__t"><b><?= $v ?></b> <?= e($t) ?> <small><?= $pct ?>%</small></div>
    </div>
  <?php endforeach; ?>
</div>
<p class="adm__hint">Считается по сессиям, а не по событиям: один человек с пятью попытками прошивки — это одна сессия.</p>

<div class="cols">
  <div><h2 class="adm__h2">Страницы</h2><?php tableRows($topPages, 'path', 'v', 'Адрес'); ?></div>
  <div><h2 class="adm__h2">Источники</h2><?php tableRows($refs, 'referrer', 'v', 'Реферер'); ?></div>
</div>

<div class="cols">
  <div><h2 class="adm__h2">Устройства</h2><?php tableRows($dev, 'device', 'v', 'Тип'); ?></div>
  <div><h2 class="adm__h2">Браузеры</h2><?php tableRows($brw, 'browser', 'v', 'Браузер'); ?></div>
  <div><h2 class="adm__h2">Системы</h2><?php tableRows($os, 'os', 'v', 'ОС'); ?></div>
</div>

<div class="cols">
  <div>
    <h2 class="adm__h2">Досмотренные блоки</h2>
    <p class="adm__hint">Что действительно попало людям на экран, а не просто «загрузилось».</p>
    <table class="tbl tbl--sm"><thead><tr><th>Тип блока</th><th>ID</th><th class="right">Показов</th></tr></thead><tbody>
      <?php foreach ($blocksSeen as $b): ?>
        <tr><td><?= e($b['type']) ?></td><td class="mono">#<?= e($b['block_id']) ?></td><td class="right mono"><?= (int)$b['v'] ?></td></tr>
      <?php endforeach; ?>
      <?php if (!$blocksSeen): ?><tr><td colspan="3">Пока пусто.</td></tr><?php endif; ?>
    </tbody></table>
  </div>
  <div>
    <h2 class="adm__h2">Глубина скролла</h2>
    <?php tableRows($scroll, 'depth', 'v', 'Процент страницы'); ?>
    <h2 class="adm__h2">Клики</h2>
    <?php tableRows($clicks, 'target', 'v', 'Элемент'); ?>
  </div>
</div>

<?php if ($utm): ?>
  <h2 class="adm__h2">UTM-метки</h2>
  <table class="tbl tbl--sm"><thead><tr><th>source</th><th>medium</th><th>campaign</th><th class="right">Заходов</th></tr></thead><tbody>
    <?php foreach ($utm as $u): ?>
      <tr><td><?= e($u['utm_source']) ?></td><td><?= e($u['utm_medium']) ?></td><td><?= e($u['utm_campaign']) ?></td><td class="right mono"><?= (int)$u['v'] ?></td></tr>
    <?php endforeach; ?>
  </tbody></table>
<?php endif; ?>

<p class="adm__hint" style="margin-top:30px">
  Сырые визиты хранятся 90 дней, дальше остаются только суточные агрегаты — иначе таблица
  вырастет за лимит базы на хостинге. Свёртку выполняет <code>cron/aggregate_stats.php</code>.
  IP-адреса в базе не хранятся: только необратимый хеш с суточной солью.
</p>
<?php adminFooter();
