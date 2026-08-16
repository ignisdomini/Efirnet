<?php
// ЭФИРНЕТ — своя аналитика. Внешних счётчиков на сайте нет принципиально:
// проект про независимость от чужой инфраструктуры, Google Analytics тут был бы противоречием.
declare(strict_types=1);
require_once __DIR__ . '/db.php';

const TRK_COOKIE = 'efn_s';

function trackerStartSession(): string {
    $sid = $_COOKIE[TRK_COOKIE] ?? '';
    if (!preg_match('/^[a-f0-9]{32}$/', $sid)) {
        $sid = bin2hex(random_bytes(16));
        setcookie(TRK_COOKIE, $sid, [
            'expires'  => time() + 1800,        // 30 минут — граница сессии
            'path'     => '/',
            'httponly' => false,                // читает и JS-трекер
            'samesite' => 'Lax',
        ]);
        $_COOKIE[TRK_COOKIE] = $sid;
    }
    return $sid;
}

/**
 * IP не хранится. В БД идёт хеш с суточной солью: адрес восстановить нельзя,
 * а посчитать уникальных за день — можно.
 */
function trackerIpHash(): string {
    $ip   = $_SERVER['REMOTE_ADDR'] ?? '0.0.0.0';
    $salt = trackerDailySalt();
    return hash('sha256', $ip . '|' . $salt);
}

function trackerDailySalt(): string {
    $day = gmdate('Y-m-d');
    $row = q1('SELECT v FROM settings WHERE k = ?', ['salt_' . $day]);
    if ($row) return $row['v'];
    $salt = bin2hex(random_bytes(16));
    q('INSERT IGNORE INTO settings (k, v) VALUES (?, ?)', ['salt_' . $day, $salt]);
    // Соли старше 30 дней бесполезны — чистим сразу, чтобы не копить мусор.
    q("DELETE FROM settings WHERE k LIKE 'salt_%' AND k < ?", ['salt_' . gmdate('Y-m-d', time() - 30 * 86400)]);
    return $salt;
}

function trackerParseUa(string $ua): array {
    $l = mb_strtolower($ua);
    $bot = (bool)preg_match('/bot|crawler|spider|curl|wget|headless|preview|monitor|python-requests/i', $ua);

    $device = 'desktop';
    if (preg_match('/tablet|ipad/i', $ua))                       $device = 'tablet';
    elseif (preg_match('/mobi|android|iphone|phone/i', $ua))      $device = 'mobile';

    $browser = 'other';
    foreach (['yabrowser' => 'Yandex', 'edg/' => 'Edge', 'opr/' => 'Opera', 'firefox' => 'Firefox',
              'chrome' => 'Chrome', 'safari' => 'Safari'] as $needle => $name) {
        if (str_contains($l, $needle)) { $browser = $name; break; }
    }

    $os = 'other';
    foreach (['windows' => 'Windows', 'android' => 'Android', 'iphone' => 'iOS', 'ipad' => 'iOS',
              'mac os' => 'macOS', 'linux' => 'Linux'] as $needle => $name) {
        if (str_contains($l, $needle)) { $os = $name; break; }
    }
    return [$device, $browser, $os, $bot];
}

function trackerPageview(array $in): int {
    $ua = substr((string)($_SERVER['HTTP_USER_AGENT'] ?? ''), 0, 255);
    [$device, $browser, $os, $bot] = trackerParseUa($ua);

    q('INSERT INTO visits (ts, session, ip_hash, ua, device, browser, os, referrer,
                           utm_source, utm_medium, utm_campaign, path, screen_w, is_bot)
       VALUES (NOW(), ?,?,?,?,?,?,?,?,?,?,?,?,?)', [
        trackerStartSession(), trackerIpHash(), $ua, $device, $browser, $os,
        substr((string)($in['ref'] ?? ''), 0, 255),
        substr((string)($in['utm_source'] ?? ''), 0, 64),
        substr((string)($in['utm_medium'] ?? ''), 0, 64),
        substr((string)($in['utm_campaign'] ?? ''), 0, 64),
        substr((string)($in['path'] ?? '/'), 0, 190),
        (int)($in['sw'] ?? 0),
        $bot ? 1 : 0,
    ]);
    return (int)db()->lastInsertId();
}

function trackerEvent(int $visitId, string $type, string $target = '', string $value = ''): void {
    q('INSERT INTO events (visit_id, ts, type, target, value) VALUES (?, NOW(), ?, ?, ?)',
      [$visitId, substr($type, 0, 32), substr($target, 0, 190), substr($value, 0, 190)]);
}
