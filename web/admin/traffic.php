<?php
// ЭФИРНЕТ — лента пакетов, прошедших через сервер.
declare(strict_types=1);
require_once __DIR__ . '/inc/auth.php';
adminRequire();

$types = [0=>'маяк',1=>'текст',2=>'подтверждение',3=>'карточка узла',4=>'канал',5=>'команда',
          6=>'обновление',7=>'ping',8=>'pong',9=>'координаты',10=>'ТРЕВОГА',15=>'данные'];

$ch = isset($_GET['ch']) && $_GET['ch'] !== '' ? (int)$_GET['ch'] : null;
$where = $ch !== null ? 'WHERE channel = ?' : '';
$args  = $ch !== null ? [$ch] : [];

$rows = qall("SELECT * FROM messages $where ORDER BY id DESC LIMIT 200", $args);
$byCh = qall('SELECT channel, COUNT(*) c FROM messages GROUP BY channel ORDER BY c DESC');

adminHeader('Трафик');
?>
<p class="adm__hint">
  Здесь видно только то, что прошло через шлюзы в онлайн-режиме. Содержимое шифрованных каналов
  и приватных групп серверу недоступно — и не станет доступным: ключи существуют только
  на устройствах участников.
</p>

<div class="adm__filters">
  <a class="btn btn--<?= $ch === null ? 'primary' : 'ghost' ?> btn--sm" href="?">все каналы</a>
  <?php foreach ($byCh as $c): ?>
    <a class="btn btn--<?= $ch === (int)$c['channel'] ? 'primary' : 'ghost' ?> btn--sm"
       href="?ch=<?= (int)$c['channel'] ?>">CH<?= (int)$c['channel'] ?> (<?= (int)$c['c'] ?>)</a>
  <?php endforeach; ?>
</div>

<table class="tbl tbl--sm">
  <thead><tr><th>Время</th><th>Канал</th><th>Тип</th><th>От → кому</th><th>Хопов</th><th>Содержимое</th></tr></thead>
  <tbody>
  <?php foreach ($rows as $m):
      $isGroup = ((int)$m['dst'] & 0x80000000) && (int)$m['dst'] !== 0xFFFFFFFF;
      $dst = (int)$m['dst'] === -1 || sprintf('%u', $m['dst']) === '4294967295'
             ? 'всем' : ($isGroup ? 'группа #' . sprintf('%08X', (int)$m['dst']) : sprintf('%08X', (int)$m['dst'])); ?>
    <tr class="<?= (int)$m['type'] === 10 ? 'row--alarm' : '' ?>">
      <td class="mono"><?= e($m['created_at']) ?></td>
      <td class="mono"><?= (int)$m['channel'] === 26 ? 'группа' : 'CH' . (int)$m['channel'] ?></td>
      <td><?= e($types[(int)$m['type']] ?? (string)(int)$m['type']) ?></td>
      <td class="mono"><?= sprintf('%08X', (int)$m['src']) ?> → <?= e($dst) ?></td>
      <td class="mono"><?= (int)$m['hops'] ?></td>
      <td>
        <?php if ((int)$m['is_encrypted']): ?>
          <span class="tag"><?= $isGroup ? 'группа, зашифровано' : 'зашифровано' ?>, <?= strlen((string)$m['payload']) ?> Б</span>
        <?php else: ?>
          <?= e(mb_substr((string)$m['payload'], 0, 80)) ?>
        <?php endif; ?>
      </td>
    </tr>
  <?php endforeach; ?>
  <?php if (!$rows): ?><tr><td colspan="6">Через сервер ещё ничего не проходило.</td></tr><?php endif; ?>
  </tbody>
</table>
<?php adminFooter();
