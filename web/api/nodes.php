<?php
// ЭФИРНЕТ — узлы для карты. Отдаём только те, у кого есть позиция.
declare(strict_types=1);
require_once __DIR__ . '/../inc/db.php';
require_once __DIR__ . '/../inc/EfirPacket.php';

header('Content-Type: application/json; charset=utf-8');

$nodes = qall("SELECT id, name, batt, rssi, snr, fw, lat, lon, pos_age,
                      UNIX_TIMESTAMP(last_seen) seen,
                      TIMESTAMPDIFF(MINUTE, last_seen, NOW()) mins
               FROM nodes
               WHERE kind = 'device' AND lat IS NOT NULL AND lon IS NOT NULL
               ORDER BY last_seen DESC LIMIT 500");

$out = [];
foreach ($nodes as $n) {
    $mins = $n['mins'] === null ? 99999 : (int)$n['mins'];
    $out[] = [
        'id'     => sprintf('%08X', (int)$n['id']),
        'name'   => $n['name'] !== '' ? $n['name'] : sprintf('%08X', (int)$n['id']),
        'lat'    => (float)$n['lat'],
        'lon'    => (float)$n['lon'],
        'batt'   => (int)$n['batt'],
        'rssi'   => (int)$n['rssi'],
        'snr'    => (float)$n['snr'],
        'fw'     => (string)$n['fw'],
        'mins'   => $mins,
        'online' => $mins < 15,
    ];
}

// Тревоги за сутки — их на карте видно отдельным слоем.
$alarms = [];
foreach (qall('SELECT src, lat, lon, payload, UNIX_TIMESTAMP(created_at) ts FROM messages
               WHERE type = ? AND lat IS NOT NULL AND created_at > NOW() - INTERVAL 1 DAY
               ORDER BY id DESC LIMIT 50', [EFIR_T_SOS]) as $a) {
    $alarms[] = [
        'id'   => sprintf('%08X', (int)$a['src']),
        'lat'  => (float)$a['lat'],
        'lon'  => (float)$a['lon'],
        'text' => mb_substr(substr((string)$a['payload'], 12), 0, 80),
        'ts'   => (int)$a['ts'],
    ];
}

echo json_encode(['ok' => true, 'nodes' => $out, 'alarms' => $alarms], JSON_UNESCAPED_UNICODE);
