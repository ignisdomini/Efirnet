<?php
// ЭФИРНЕТ — слой CMS. Ни одного текста в шаблонах: всё приходит отсюда.
declare(strict_types=1);
require_once __DIR__ . '/db.php';

function e(?string $s): string { return htmlspecialchars((string)$s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'); }

/** Глобальные строки сайта (контакты, подписи кнопок, дисклеймеры). */
function settings(): array {
    static $s = null;
    if ($s !== null) return $s;
    $s = [];
    foreach (qall('SELECT k, v FROM settings') as $row) $s[$row['k']] = $row['v'];
    return $s;
}

function setting(string $key, string $default = ''): string {
    $s = settings();
    return $s[$key] ?? $default;
}

function menu(): array {
    return qall('SELECT title, url FROM menu WHERE visible = 1 ORDER BY sort, id');
}

function getPage(string $slug): ?array {
    return q1('SELECT * FROM pages WHERE slug = ? AND is_published = 1', [$slug]);
}

/** Блоки страницы в порядке сортировки. data лежит в JSON — распаковываем здесь. */
function getBlocks(int $pageId): array {
    $rows = qall('SELECT * FROM blocks WHERE page_id = ? AND visible = 1 ORDER BY sort, id', [$pageId]);
    foreach ($rows as &$r) {
        $r['data'] = json_decode((string)$r['data'], true) ?: [];
    }
    return $rows;
}

/**
 * Живые цифры для блока `numbers`. Значение блока может быть либо статикой,
 * либо именем метрики — тогда оно считается из БД, а не выдумывается в тексте.
 */
function liveMetric(string $name): ?string {
    try {
        switch ($name) {
            case 'nodes_online':
                $r = q1('SELECT COUNT(*) c FROM nodes WHERE last_seen > (NOW() - INTERVAL 15 MINUTE)');
                return (string)($r['c'] ?? 0);
            case 'nodes_total':
                $r = q1('SELECT COUNT(*) c FROM nodes');
                return (string)($r['c'] ?? 0);
            case 'messages_24h':
                $r = q1('SELECT COUNT(*) c FROM messages WHERE created_at > (NOW() - INTERVAL 1 DAY)');
                return (string)($r['c'] ?? 0);
            case 'flashed_total':
                $r = q1("SELECT COUNT(*) c FROM events WHERE type = 'flash_ok'");
                return (string)($r['c'] ?? 0);
        }
    } catch (Throwable $ex) {
        return null;   // таблицы ещё нет — блок просто покажет статику
    }
    return null;
}
