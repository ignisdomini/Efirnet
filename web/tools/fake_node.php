<?php
// ЭФИРНЕТ — эмулятор узла для проверки онлайн-контура без железа.
// Собирает настоящие кадры тем же кодом, что и сервер, и ходит в api/sync.php по HTTP.
//
//   php tools/fake_node.php http://localhost:8823 4F2A0001 "Узел-Тест"
//
// Файл лежит в tools/ и на боевой сервер не заливается.
declare(strict_types=1);
require_once __DIR__ . '/../inc/EfirPacket.php';

$base   = rtrim($argv[1] ?? 'http://localhost:8823', '/');
$nodeId = hexdec($argv[2] ?? '4F2A0001') & 0x7FFFFFFF;
$name   = $argv[3] ?? 'Узел-Тест';
$tokFile = sys_get_temp_dir() . '/efirnet_fake_' . dechex($nodeId) . '.tok';
$token  = is_file($tokFile) ? trim((string)file_get_contents($tokFile)) : '';

function post(string $url, array $body): array {
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => json_encode($body, JSON_UNESCAPED_UNICODE),
        CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 20,
    ]);
    $out = curl_exec($ch);
    $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return [$code, json_decode((string)$out, true) ?: ['raw' => $out]];
}

// --- маяк: имя, батарея, версия и позиция (Москва) ---
$beacon = new EfirPacket();
$beacon->type    = EFIR_T_BEACON;
$beacon->channel = EFIR_CH_SYSTEM;
$beacon->src     = $nodeId;
$beacon->msgId   = random_int(1, 0xFFFF);
$beacon->payload = pack('CCCC', 87, 1, 0, 0x01)
                 . pack('llsCC', (int)round(55.7512 * 1e7), (int)round(37.6184 * 1e7), 150, 8, 0)
                 . chr(strlen($name)) . $name;

// --- текст в общий канал ---
$text = new EfirPacket();
$text->type    = EFIR_T_TEXT;
$text->channel = 2;
$text->src     = $nodeId;
$text->msgId   = random_int(1, 0xFFFF);
$text->hops    = 1;
$text->payload = 'Проверка связи из эфира, ' . date('H:i:s');

// --- координата в канал «Туризм» ---
$geo = new EfirPacket();
$geo->type    = EFIR_T_GEO;
$geo->channel = 4;
$geo->src     = $nodeId;
$geo->msgId   = random_int(1, 0xFFFF);
$geo->payload = pack('llsCC', (int)round(55.7601 * 1e7), (int)round(37.6094 * 1e7), 155, 12, 0) . 'стоянка';

$packets = array_map(static fn(EfirPacket $p) => base64_encode($p->serialize()), [$beacon, $text, $geo]);

[$code, $resp] = post($base . '/api/sync.php', [
    'node' => $nodeId, 'token' => $token, 'name' => $name, 'fw' => '1.0',
    'rssi' => -92, 'snr' => 8.5, 'packets' => $packets,
]);

echo "HTTP $code\n";
if (!empty($resp['token'])) {
    file_put_contents($tokFile, $resp['token']);
    echo "токен сохранён в $tokFile\n";
}
echo "принято сервером: " . (int)($resp['accepted'] ?? 0) . "\n";
echo "получено для эфира: " . count($resp['packets'] ?? []) . "\n";

foreach ($resp['packets'] ?? [] as $b64) {
    $p = EfirPacket::parse((string)base64_decode($b64, true));
    if (!$p) { echo "  [битый кадр]\n"; continue; }
    printf("  CH%-2d от %08X: %s%s\n", $p->channel, $p->src,
        $p->isEncrypted() ? '<зашифровано>' : $p->text(),
        ($p->flags & EFIR_FLAG_GW) ? ' [через шлюз]' : '');
}
