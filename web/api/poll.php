<?php
// ЭФИРНЕТ — лента сообщений для веб-чата и приложения.
// Длинный опрос: держим соединение до 20 секунд, отвечаем сразу, как появятся данные.
declare(strict_types=1);
require_once __DIR__ . '/../inc/db.php';
require_once __DIR__ . '/../inc/EfirPacket.php';
require_once __DIR__ . '/../inc/cms.php';

header('Content-Type: application/json; charset=utf-8');
header('X-Accel-Buffering: no');

// КРИТИЧНО: пока сессия открыта, её файл заблокирован, и любой другой запрос
// этого же пользователя будет ждать до конца нашего цикла. Закрываем сразу.
if (session_status() === PHP_SESSION_ACTIVE) session_write_close();

$ch    = isset($_GET['ch']) ? max(0, min(EFIR_CH_MAX, (int)$_GET['ch'])) : EFIR_CH_SOS;

// Канал, которого нет в интернете, отдавать нечем: шлюз его сюда и не приносит.
// Отвечаем сразу, а не держим соединение двадцать секунд впустую.
if (!efirChannelOnline($ch)) {
    echo json_encode([
        'ok' => true, 'messages' => [], 'last' => 0, 'budget' => 0,
        'offlineOnly' => true,
        'note' => 'Канал работает только в эфире',
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

$since = max(0, (int)($_GET['since'] ?? 0));
$wait  = !empty($_GET['wait']);

// Хостинги режут max_execution_time; берём безопасное окно и говорим клиенту,
// сколько мы реально готовы ждать, чтобы он подстроил свой интервал.
$limit = (int)ini_get('max_execution_time');
$budget = ($limit > 0) ? max(2, min(20, $limit - 5)) : 20;

$sql = 'SELECT m.id, m.channel, m.src, m.dst, m.type, m.hops, m.payload, m.is_encrypted,
               m.lat, m.lon, UNIX_TIMESTAMP(m.created_at) ts, n.name, n.kind
        FROM messages m LEFT JOIN nodes n ON n.id = m.src
        WHERE m.channel = ? AND m.id > ?
        ORDER BY m.id ASC LIMIT 100';

$rows = [];
$deadline = time() + ($wait ? $budget : 0);
do {
    $rows = qall($sql, [$ch, $since]);
    if ($rows || time() >= $deadline) break;
    usleep(400000);
} while (true);

$out = [];
foreach ($rows as $r) {
    $p = new EfirPacket();
    $p->type    = (int)$r['type'];
    $p->flags   = (int)$r['is_encrypted'] ? EFIR_FLAG_ENC : 0;
    $p->payload = (string)$r['payload'];

    $item = [
        'id'   => (int)$r['id'],
        'src'  => (int)$r['src'],
        'name' => $r['name'] !== null && $r['name'] !== '' ? $r['name'] : sprintf('%08X', (int)$r['src']),
        'web'  => $r['kind'] === 'web',
        'type' => (int)$r['type'],
        'hops' => (int)$r['hops'],
        'ts'   => (int)$r['ts'],
        'enc'  => (int)$r['is_encrypted'] === 1,
    ];
    // Зашифрованное содержимое сервер не видит и не увидит — так и пишем клиенту.
    $item['text'] = $item['enc'] ? '' : $p->text();
    if ($r['lat'] !== null) { $item['lat'] = (float)$r['lat']; $item['lon'] = (float)$r['lon']; }
    $out[] = $item;
}

echo json_encode([
    'ok'       => true,
    'messages' => $out,
    'last'     => $out ? $out[count($out) - 1]['id'] : $since,
    'budget'   => $budget,
], JSON_UNESCAPED_UNICODE);
