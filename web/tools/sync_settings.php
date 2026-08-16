<?php
// ЭФИРНЕТ — добавляет в базу настройки, появившиеся после установки.
// Нужен, когда обновление сайта приносит новый ключ (например, бегущую строку),
// а переустанавливать сайт ради него нельзя: контент уже правили в админке.
//
//   php tools/sync_settings.php
//
// Существующие значения не трогаются — вставляются только отсутствующие ключи.
declare(strict_types=1);
require_once __DIR__ . '/../inc/db.php';
require_once __DIR__ . '/../inc/seed_content.php';

$ins   = db()->prepare('INSERT IGNORE INTO settings (k, v) VALUES (?, ?)');
$added = [];
foreach (seedSettings() as $k => $v) {
    $ins->execute([$k, $v]);
    if ($ins->rowCount() > 0) $added[] = $k;
}

echo $added ? "Добавлено: " . implode(', ', $added) . "\n" : "Новых настроек нет.\n";
