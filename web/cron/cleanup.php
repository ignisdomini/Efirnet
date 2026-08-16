<?php
// ЭФИРНЕТ — срок хранения на сервере. Запускать по cron раз в час.
//
// Сообщения живут на сервере СЕМЬ ДНЕЙ и удаляются. Это не техническое ограничение,
// а осознанное свойство: сервер — транзитный узел, а не архив. Постоянная история
// лежит в телефоне и на самих модулях, где её никто, кроме владельца, не увидит.
declare(strict_types=1);
require_once __DIR__ . '/../inc/db.php';

const KEEP_MESSAGES_DAYS = 7;
const KEEP_NODES_DAYS    = 90;   // карточки узлов живут дольше: по ним строится карта

$before = (int)(q1('SELECT COUNT(*) c FROM messages')['c'] ?? 0);

q('DELETE FROM messages WHERE created_at < NOW() - INTERVAL ? DAY', [KEEP_MESSAGES_DAYS]);
$deleted = (int)(q1('SELECT ROW_COUNT() c')['c'] ?? 0);

// Узлы, которые давно не выходили на связь и не имеют позиции, на карте бесполезны.
q('DELETE FROM nodes WHERE kind = \'web\' AND last_seen < NOW() - INTERVAL ? DAY', [KEEP_MESSAGES_DAYS]);
q('DELETE FROM nodes WHERE kind = \'device\' AND lat IS NULL AND last_seen < NOW() - INTERVAL ? DAY',
  [KEEP_NODES_DAYS]);

$after = (int)(q1('SELECT COUNT(*) c FROM messages')['c'] ?? 0);
printf("сообщений было %d, стало %d (срок хранения %d дней)\n", $before, $after, KEEP_MESSAGES_DAYS);
