<?php
// ЭФИРНЕТ — отправка сообщения из веб-чата в сеть.
// Сообщение отсюда занимает такое же время в эфире, как и любое другое,
// поэтому здесь есть жёсткие ограничения на длину и частоту.
declare(strict_types=1);
require_once __DIR__ . '/../inc/db.php';
require_once __DIR__ . '/../inc/EfirPacket.php';
require_once __DIR__ . '/../inc/tracker.php';

header('Content-Type: application/json; charset=utf-8');

function out(array $a, int $code = 200): never {
    http_response_code($code);
    echo json_encode($a, JSON_UNESCAPED_UNICODE);
    exit;
}

const WEB_RATE_PER_MIN = 6;      // эфир общий: один браузер не должен его занять целиком
const WEB_ID_BASE      = 0x7F000000;

$in = json_decode((string)file_get_contents('php://input'), true);
if (!is_array($in)) out(['ok' => false, 'err' => 'bad json'], 400);

$ch   = (int)($in['ch'] ?? 2);
$text = trim((string)($in['text'] ?? ''));
$nick = trim((string)($in['nick'] ?? ''));
$who  = (int)($in['who'] ?? 0);

if ($ch < 1 || $ch > EFIR_CH_MAX) out(['ok' => false, 'err' => 'нет такого канала'], 400);
if ($text === '') out(['ok' => false, 'err' => 'пустое сообщение'], 400);

// Большинство каналов через интернет не ходит вовсе — только эфир.
if (!efirChannelOnline($ch)) {
    out(['ok' => false, 'err' => 'Этот канал работает только в эфире. Через интернет доступны ЧС и «Поиск и спасение».'], 403);
}

// Веб-клиент шифровать не может: ключей каналов у сервера нет и не будет.
$chRow = q1('SELECT is_encrypted, enabled, title FROM channels WHERE n = ?', [$ch]);
if (!$chRow || !(int)$chRow['enabled']) out(['ok' => false, 'err' => 'канал выключен'], 403);
if ((int)$chRow['is_encrypted']) {
    out(['ok' => false, 'err' => 'Это шифрованный канал. Писать в него можно только из приложения — ключ есть только у вас.'], 403);
}

// Длина в БАЙТАХ: кириллица в UTF-8 занимает два байта, и в 200 байт влезает ~100 символов.
if (strlen($text) > EFIR_MAX_PAYLOAD) {
    out(['ok' => false, 'err' => 'Слишком длинно: до ' . EFIR_MAX_PAYLOAD . ' байт (около 100 символов кириллицей)'], 400);
}

// Идентификатор веб-собеседника: свой диапазон, чтобы не пересечься с настоящими узлами.
if ($who < WEB_ID_BASE || $who > 0x7FFFFFFF) {
    $who = WEB_ID_BASE + random_int(0, 0xFFFFFF);
}

$recent = (int)(q1('SELECT COUNT(*) c FROM messages WHERE src = ? AND created_at > NOW() - INTERVAL 1 MINUTE',
                   [$who])['c'] ?? 0);
if ($recent >= WEB_RATE_PER_MIN) {
    out(['ok' => false, 'err' => 'Слишком часто. Эфир общий: не больше ' . WEB_RATE_PER_MIN . ' сообщений в минуту.'], 429);
}

q("INSERT INTO nodes (id, name, last_seen, kind) VALUES (?,?,NOW(),'web')
   ON DUPLICATE KEY UPDATE name = VALUES(name), last_seen = NOW()",
  [$who, substr($nick !== '' ? $nick : 'Гость', 0, 48)]);

$msgId = random_int(1, 0xFFFF);
q('INSERT IGNORE INTO messages (channel, src, dst, type, msg_id, hops, payload, is_encrypted)
   VALUES (?,?,?,?,?,0,?,0)',
  [$ch, $who, EFIR_BROADCAST, EFIR_T_TEXT, $msgId, $text]);

$id = (int)db()->lastInsertId();
if (!$id) out(['ok' => false, 'err' => 'повтор сообщения'], 409);

// Событие для статистики: видно, сколько эфира создаёт сам сайт.
try {
    $v = q1('SELECT id FROM visits WHERE session = ? ORDER BY id DESC LIMIT 1', [trackerStartSession()]);
    if ($v) trackerEvent((int)$v['id'], 'web_send', 'ch' . $ch, (string)strlen($text));
} catch (Throwable $ex) { /* статистика не должна мешать отправке */ }

out(['ok' => true, 'id' => $id, 'who' => $who]);
