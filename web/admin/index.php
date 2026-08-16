<?php
declare(strict_types=1);
require_once __DIR__ . '/inc/auth.php';
adminRequire();

$today = q1("SELECT COUNT(*) v, COUNT(DISTINCT session) s FROM visits WHERE DATE(ts)=CURDATE() AND is_bot=0");
$week  = q1("SELECT COUNT(*) v, COUNT(DISTINCT ip_hash) u FROM visits WHERE ts > NOW()-INTERVAL 7 DAY AND is_bot=0");
$pages = (int)(q1('SELECT COUNT(*) c FROM pages')['c'] ?? 0);
$blocks= (int)(q1('SELECT COUNT(*) c FROM blocks')['c'] ?? 0);
$nodes = (int)(q1("SELECT COUNT(*) c FROM nodes WHERE last_seen > NOW()-INTERVAL 15 MINUTE")['c'] ?? 0);
$msgs  = (int)(q1("SELECT COUNT(*) c FROM messages WHERE created_at > NOW()-INTERVAL 1 DAY")['c'] ?? 0);
$flash = (int)(q1("SELECT COUNT(*) c FROM events WHERE type='flash_ok'")['c'] ?? 0);
$log   = qall('SELECT l.*, a.login FROM admin_log l LEFT JOIN admins a ON a.id=l.admin_id ORDER BY l.id DESC LIMIT 12');

adminHeader('Обзор');
flashBox();
?>
<div class="tiles">
  <div class="tile"><b><?= (int)($today['v'] ?? 0) ?></b><span>просмотров сегодня</span></div>
  <div class="tile"><b><?= (int)($today['s'] ?? 0) ?></b><span>сессий сегодня</span></div>
  <div class="tile"><b><?= (int)($week['u'] ?? 0) ?></b><span>уникальных за неделю</span></div>
  <div class="tile"><b><?= $flash ?></b><span>успешных прошивок</span></div>
  <div class="tile"><b><?= $nodes ?></b><span>узлов онлайн</span></div>
  <div class="tile"><b><?= $msgs ?></b><span>сообщений за сутки</span></div>
  <div class="tile"><b><?= $pages ?> / <?= $blocks ?></b><span>страниц / блоков</span></div>
</div>

<h2 class="adm__h2">Быстрые действия</h2>
<p class="adm__hint">
  <a class="btn btn--primary btn--sm" href="/admin/pages.php">Править контент</a>
  <a class="btn btn--ghost btn--sm" href="/admin/stats.php">Подробная статистика</a>
  <a class="btn btn--ghost btn--sm" href="/admin/devices.php">Устройства сети</a>
  <a class="btn btn--ghost btn--sm" href="/admin/firmware.php">Прошивки</a>
</p>

<?php if (is_file(__DIR__ . '/../install.php')): ?>
  <div class="warn" style="margin-top:22px">
    <b>На сервере остался <code>install.php</code>.</b>
    Пока он лежит в корне, любой может переустановить сайт и сменить пароль администратора. Удалите его.
  </div>
<?php endif; ?>

<h2 class="adm__h2">Последние изменения</h2>
<table class="tbl">
  <thead><tr><th>Когда</th><th>Кто</th><th>Что</th><th>Объект</th></tr></thead>
  <tbody>
  <?php foreach ($log as $l): ?>
    <tr><td class="mono"><?= e($l['ts']) ?></td><td><?= e($l['login'] ?? '—') ?></td>
        <td><?= e($l['action']) ?></td><td><?= e($l['entity']) ?> <?= $l['entity_id'] ? '#' . (int)$l['entity_id'] : '' ?></td></tr>
  <?php endforeach; ?>
  <?php if (!$log): ?><tr><td colspan="4">Пока пусто.</td></tr><?php endif; ?>
  </tbody>
</table>
<?php adminFooter();
