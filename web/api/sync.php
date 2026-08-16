<?php
// ЭФИРНЕТ — синхронизация узла с сервером. Замена MQTT: обычный HTTPS-обмен,
// потому что на shared-хостинге нельзя держать брокер и открытые порты.
//
// Запрос:  {"node":123, "token":"…", "name":"Узел-4F2A", "fw":"1.0", "packets":["<base64>", …]}
// Ответ:   {"ok":true, "token":"…", "packets":["<base64>", …], "time":1699999999}
declare(strict_types=1);
require_once __DIR__ . '/../inc/db.php';
require_once __DIR__ . '/../inc/EfirPacket.php';

header('Content-Type: application/json; charset=utf-8');

function out(array $a, int $code = 200): never {
    http_response_code($code);
    echo json_encode($a, JSON_UNESCAPED_UNICODE);
    exit;
}

$in = json_decode((string)file_get_contents('php://input'), true);
if (!is_array($in)) out(['ok' => false, 'err' => 'bad json'], 400);

$nodeId = (int)($in['node'] ?? 0);
if ($nodeId <= 0 || $nodeId > 0x7FFFFFFF) out(['ok' => false, 'err' => 'bad node id'], 400);

// ---------------------------------------------------------------- аутентификация
// Доверие при первом обращении: неизвестный узел регистрируется и получает токен,
// дальше обязан присылать именно его. Это не защищает от подмены в самый первый раз,
// но закрывает главный сценарий — чужой шлёт трафик от имени зарегистрированного узла.
// Ключи каналов сервер всё равно не знает, поэтому читать чужую переписку это не даёт.
$row = q1('SELECT token FROM device_tokens WHERE node_id = ?', [$nodeId]);
$token = (string)($in['token'] ?? '');

if ($row) {
    if (!hash_equals($row['token'], $token)) out(['ok' => false, 'err' => 'bad token'], 403);
} else {
    $token = bin2hex(random_bytes(32));
    q('INSERT INTO device_tokens (node_id, token) VALUES (?, ?)', [$nodeId, $token]);
}

// ---------------------------------------------------------------- карточка узла
q("INSERT INTO nodes (id, name, fw, last_seen, kind)
   VALUES (?, ?, ?, NOW(), 'device')
   ON DUPLICATE KEY UPDATE
     name = IF(VALUES(name) = '', name, VALUES(name)),
     fw = VALUES(fw), last_seen = NOW()",
  [$nodeId, substr((string)($in['name'] ?? ''), 0, 48), substr((string)($in['fw'] ?? ''), 0, 16)]);

// ---------------------------------------------------------------- приём из эфира
$accepted = 0;
foreach ((array)($in['packets'] ?? []) as $b64) {
    if (!is_string($b64)) continue;
    $raw = base64_decode($b64, true);
    if ($raw === false) continue;

    $p = EfirPacket::parse($raw);
    if (!$p) continue;                                   // битый или чужой кадр
    if (($p->flags & EFIR_FLAG_NOGW) !== 0) continue;    // «только эфир» — наружу не выпускаем

    // Большинство каналов в интернет не выходит вовсе. Отбрасываем их прямо здесь,
    // на входе шлюза: если пустить их в базу, они утекут и в веб-чат, и в поллинг.
    if (!efirChannelOnline($p->channel)) continue;

    $geo = $p->geo();

    // Дедупликация на сервере — тем же ключом, что и в прошивке: src + msg_id.
    // INSERT IGNORE опирается на UNIQUE-индекс, поэтому гонка двух шлюзов безопасна.
    q('INSERT IGNORE INTO messages (channel, src, dst, type, msg_id, hops, payload, is_encrypted, lat, lon)
       VALUES (?,?,?,?,?,?,?,?,?,?)', [
        $p->channel, $p->src, $p->dst, $p->type, $p->msgId, $p->hops,
        $p->payload, $p->isEncrypted() ? 1 : 0,
        $geo['lat'] ?? null, $geo['lon'] ?? null,
    ]);
    if (db()->lastInsertId()) $accepted++;

    // Маяк обновляет карточку автора: имя, заряд, версию и позицию для карты.
    if ($b = $p->beacon()) {
        q("INSERT INTO nodes (id, name, fw, batt, lat, lon, pos_age, last_seen, kind)
           VALUES (?,?,?,?,?,?,?,NOW(),'device')
           ON DUPLICATE KEY UPDATE
             name = IF(VALUES(name) = '', name, VALUES(name)),
             fw = VALUES(fw), batt = VALUES(batt),
             lat = COALESCE(VALUES(lat), lat), lon = COALESCE(VALUES(lon), lon),
             pos_age = VALUES(pos_age), last_seen = NOW()",
          [$p->src, substr($b['name'], 0, 48), $b['fw'], $b['batt'],
           $b['pos']['lat'] ?? null, $b['pos']['lon'] ?? null, $b['pos']['age'] ?? null]);
    }

    // Качество приёма фиксируем у того, кто нам это принёс.
    if ($p->hops === 0) {
        q('UPDATE nodes SET rssi = ?, snr = ? WHERE id = ?',
          [(int)($in['rssi'] ?? 0), (float)($in['snr'] ?? 0), $nodeId]);
    }
}

// ---------------------------------------------------------------- отдача в эфир
// Каждому узлу отдаём только то, чего он ещё не получал, и не возвращаем ему его же пакеты.
$cur = (int)(q1('SELECT `cursor` FROM nodes WHERE id = ?', [$nodeId])['cursor'] ?? 0);

$down = qall('SELECT id, channel, src, dst, type, msg_id, hops, payload, is_encrypted
              FROM messages
              WHERE id > ? AND src <> ?
              ORDER BY id ASC LIMIT 12', [$cur, $nodeId]);

$outPackets = [];
$maxId = $cur;
foreach ($down as $m) {
    $maxId = max($maxId, (int)$m['id']);
    $p = new EfirPacket();
    $p->channel = (int)$m['channel'];
    $p->src     = (int)$m['src'];
    $p->dst     = (int)$m['dst'];
    $p->type    = (int)$m['type'];
    $p->msgId   = (int)$m['msg_id'];
    $p->hops    = (int)$m['hops'];
    $p->payload = (string)$m['payload'];
    // Флаг «прошёл через шлюз» обязателен: без него пакет будет вечно
    // кружить между эфиром и сервером, когда шлюзов больше одного.
    $p->flags   = EFIR_FLAG_GW | ((int)$m['is_encrypted'] ? EFIR_FLAG_ENC : 0);
    $p->ttl     = EFIR_TTL_DEFAULT;
    $outPackets[] = base64_encode($p->serialize());
}
if ($maxId > $cur) q('UPDATE nodes SET `cursor` = ? WHERE id = ?', [$maxId, $nodeId]);

out([
    'ok'      => true,
    'token'   => $token,        // узел сохранит его в NVS и будет присылать дальше
    'packets' => $outPackets,
    'accepted'=> $accepted,
    'time'    => time(),
]);
