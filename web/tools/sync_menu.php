<?php
// ЭФИРНЕТ — приводит меню в базе к текущему seedMenu().
// Нужен, когда со страниц сайта убрали раздел: сам файл удалён, а строка меню
// осталась в базе с прошлой установки и ведёт в никуда.
//
//   php tools/sync_menu.php
//
// Пункты, добавленные вручную в админке, не трогаются — удаляются только те,
// что когда-то пришли из seedMenu() и оттуда исчезли.
declare(strict_types=1);
require_once __DIR__ . '/../inc/db.php';
require_once __DIR__ . '/../inc/seed_content.php';

const GONE_URLS = ['/chat.php'];   // разделы, снятые с сайта

// Порядок пунктов в базе — от seedMenu(): новый раздел встаёт на своё место,
// а не в конец списка, где его никто не заметит.

$del = db()->prepare('DELETE FROM menu WHERE url = ?');
$removed = [];
foreach (GONE_URLS as $u) {
    $del->execute([$u]);
    if ($del->rowCount() > 0) $removed[] = $u;
}

$have = array_column(qall('SELECT url FROM menu'), 'url');
$ins  = db()->prepare('INSERT INTO menu (title, url, sort, visible) VALUES (?,?,?,1)');
$sort = db()->prepare('UPDATE menu SET sort = ?, title = ? WHERE url = ?');
$added = [];
foreach (seedMenu() as $i => [$title, $url]) {
    if (in_array($url, $have, true)) {
        // Порядок выравниваем всегда: иначе новый раздел встанет в конец списка,
        // хотя по смыслу его место в середине.
        // Заодно выравниваем название: короткий пункт может понадобиться,
        // когда меню перестаёт помещаться в строку.
        $sort->execute([$i, $title, $url]);
        continue;
    }
    $ins->execute([$title, $url, $i]);
    $added[] = $url;
}

echo ($removed ? 'Убрано: ' . implode(', ', $removed) . "\n" : '')
   . ($added ? 'Добавлено: ' . implode(', ', $added) . "\n" : '')
   . (!$removed && !$added ? "Меню уже соответствует сайту.\n" : '');
