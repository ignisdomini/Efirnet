<?php
// ЭФИРНЕТ — приём событий аналитики. Принимает sendBeacon, отвечает пустотой и 204.
declare(strict_types=1);
require_once __DIR__ . '/../inc/tracker.php';

header('Content-Type: application/json; charset=utf-8');

$raw = file_get_contents('php://input') ?: '';
$in  = json_decode($raw, true);
if (!is_array($in)) { http_response_code(400); echo '{"ok":false}'; exit; }

try {
    if (($in['t'] ?? '') === 'pv') {
        $id = trackerPageview($in);
        echo json_encode(['ok' => true, 'v' => $id]);
        exit;
    }

    // События привязываются к визиту. Если id визита потерян (перезагрузка вкладки),
    // подбираем последний визит этой сессии — иначе событие осталось бы висеть в воздухе.
    $visitId = (int)($in['v'] ?? 0);
    if ($visitId <= 0) {
        $r = q1('SELECT id FROM visits WHERE session = ? ORDER BY id DESC LIMIT 1', [trackerStartSession()]);
        $visitId = (int)($r['id'] ?? 0);
    }
    if ($visitId > 0) {
        trackerEvent($visitId, (string)($in['type'] ?? 'ev'),
                     (string)($in['target'] ?? ''), (string)($in['value'] ?? ''));
    }
    http_response_code(204);
} catch (Throwable $ex) {
    // Аналитика не имеет права ломать сайт: молча глотаем и отвечаем 204.
    http_response_code(204);
}
