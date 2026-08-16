<?php
// ЭФИРНЕТ — увеличивает asset_ver: браузеры перечитывают CSS и JS.
// Запускать после каждой правки статики, иначе у постоянных посетителей
// останется старое оформление из кэша.
//
//   php tools/bump_assets.php
declare(strict_types=1);
require_once __DIR__ . '/../inc/db.php';

$cur = (int)(q1("SELECT v FROM settings WHERE k = 'asset_ver'")['v'] ?? 1);
$new = $cur + 1;
q("INSERT INTO settings (k, v) VALUES ('asset_ver', ?) ON DUPLICATE KEY UPDATE v = VALUES(v)", [(string)$new]);
echo "asset_ver: $cur → $new\n";
