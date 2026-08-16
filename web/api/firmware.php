<?php
// ЭФИРНЕТ — список доступных прошивок для страницы заливки.
// Читается прямо из каталога fw/: положил новую сборку — она появилась на сайте.
declare(strict_types=1);
require_once __DIR__ . '/../inc/cms.php';

header('Content-Type: application/json; charset=utf-8');

$fwDir = __DIR__ . '/../fw';
$out   = [];

foreach (glob($fwDir . '/*/manifest.json') ?: [] as $file) {
    $m = json_decode((string)file_get_contents($file), true);
    if (!is_array($m)) continue;
    $env = basename(dirname($file));
    $out[] = [
        'env'    => $env,
        'name'   => $m['name']    ?? $env,
        'chip'   => $m['chip']    ?? '',
        'version'=> $m['version'] ?? '',
        'band'   => $m['band']    ?? '',
        'display'=> $m['display'] ?? '',
        'notes'  => $m['notes']   ?? '',
        'parts'  => array_map(static function (array $p) use ($env) {
            return ['path' => '/fw/' . $env . '/' . basename((string)$p['path']),
                    'offset' => (int)$p['offset']];
        }, $m['parts'] ?? []),
    ];
}

usort($out, static fn($a, $b) => strcmp($a['name'], $b['name']));
echo json_encode(['ok' => true, 'builds' => $out], JSON_UNESCAPED_UNICODE);
