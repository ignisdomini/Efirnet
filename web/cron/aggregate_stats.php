<?php
// ЭФИРНЕТ — суточная свёртка аналитики. Запускать по cron раз в сутки.
// Без этого таблица visits на shared-хостинге растёт до упора в лимит базы.
declare(strict_types=1);
require_once __DIR__ . '/../inc/db.php';

$keepDays = 90;
$day = gmdate('Y-m-d', time() - 86400);   // сворачиваем вчерашний день

$metrics = [
    'visits'   => "SELECT '' k, COUNT(*) v FROM visits WHERE DATE(ts)=? AND is_bot=0",
    'sessions' => "SELECT '' k, COUNT(DISTINCT session) v FROM visits WHERE DATE(ts)=? AND is_bot=0",
    'uniques'  => "SELECT '' k, COUNT(DISTINCT ip_hash) v FROM visits WHERE DATE(ts)=? AND is_bot=0",
    'bots'     => "SELECT '' k, COUNT(*) v FROM visits WHERE DATE(ts)=? AND is_bot=1",
    'path'     => "SELECT path k, COUNT(*) v FROM visits WHERE DATE(ts)=? AND is_bot=0 GROUP BY path",
    'device'   => "SELECT device k, COUNT(*) v FROM visits WHERE DATE(ts)=? AND is_bot=0 GROUP BY device",
    'browser'  => "SELECT browser k, COUNT(*) v FROM visits WHERE DATE(ts)=? AND is_bot=0 GROUP BY browser",
    'os'       => "SELECT os k, COUNT(*) v FROM visits WHERE DATE(ts)=? AND is_bot=0 GROUP BY os",
    'referrer' => "SELECT referrer k, COUNT(*) v FROM visits WHERE DATE(ts)=? AND is_bot=0 AND referrer<>'' GROUP BY referrer",
    'utm'      => "SELECT utm_source k, COUNT(*) v FROM visits WHERE DATE(ts)=? AND is_bot=0 AND utm_source<>'' GROUP BY utm_source",
    'event'    => "SELECT CONCAT(e.type,':',e.target) k, COUNT(*) v FROM events e WHERE DATE(e.ts)=? GROUP BY 1",
];

$ins = db()->prepare('INSERT INTO stats_daily (d, metric, k, v) VALUES (?,?,?,?)
                      ON DUPLICATE KEY UPDATE v = VALUES(v)');
$rows = 0;
foreach ($metrics as $metric => $sql) {
    foreach (qall($sql, [$day]) as $r) {
        $ins->execute([$day, $metric, substr((string)$r['k'], 0, 190), (int)$r['v']]);
        $rows++;
    }
}

// Сырьё старше срока хранения больше не нужно: агрегаты уже посчитаны.
$cut = gmdate('Y-m-d H:i:s', time() - $keepDays * 86400);
q('DELETE e FROM events e JOIN visits v ON v.id = e.visit_id WHERE v.ts < ?', [$cut]);
q('DELETE FROM visits WHERE ts < ?', [$cut]);

echo "свёрнут $day: строк агрегатов $rows\n";
