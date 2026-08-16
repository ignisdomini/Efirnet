<?php
// ЭФИРНЕТ — добавляет в базу страницы, появившиеся после установки.
// Установщик наполняет только чистую базу, поэтому новая страница сайта
// (например, «ЭФИРНЕТ для Windows») сама по себе на работающем сайте не возникнет.
//
//   php tools/sync_pages.php          — показать, что будет добавлено
//   php tools/sync_pages.php --apply  — добавить
//
// Существующие страницы не трогаются вообще: их мог править человек в админке,
// и перезаписать его правку «обновлением» было бы хуже, чем не обновить ничего.
declare(strict_types=1);
require_once __DIR__ . '/../inc/db.php';
require_once __DIR__ . '/../inc/seed_content.php';

$apply = in_array('--apply', $argv, true);

$have = array_column(qall('SELECT slug FROM pages'), 'slug');
$added = 0;

$insPage  = db()->prepare(
    'INSERT INTO pages (slug, title, meta_title, meta_desc, is_published) VALUES (?,?,?,?,1)');
$insBlock = db()->prepare(
    'INSERT INTO blocks (page_id, type, data, sort, visible) VALUES (?,?,?,?,1)');

foreach (seedPages() as $p) {
    if (in_array($p['slug'], $have, true)) continue;
    $added++;
    echo "страница /{$p['slug']} — «{$p['title']}», блоков: " . count($p['blocks']) . "\n";
    if (!$apply) continue;

    $insPage->execute([$p['slug'], $p['title'], $p['meta_title'] ?? '', $p['meta_desc'] ?? '']);
    $pageId = (int)db()->lastInsertId();
    foreach ($p['blocks'] as $i => [$type, $data]) {
        $insBlock->execute([$pageId, $type, json_encode($data, JSON_UNESCAPED_UNICODE), $i]);
    }
}

echo $added === 0 ? "Новых страниц нет.\n"
    : ($apply ? "Добавлено страниц: $added\n" : "Найдено страниц: $added (запустите с --apply)\n");
