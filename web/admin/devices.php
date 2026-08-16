<?php
// ЭФИРНЕТ — узлы сети. Данные приходят от шлюзов через api/sync.php.
declare(strict_types=1);
require_once __DIR__ . '/inc/auth.php';
adminRequire();

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrfCheck();
    $id = (int)($_POST['id'] ?? 0);
    if (postStr('act') === 'rename') {
        q('UPDATE nodes SET name = ? WHERE id = ?', [postStr('name'), $id]);
        adminLog('node_rename', 'nodes', $id);
        flash('Имя узла изменено.');
    } elseif (postStr('act') === 'forget') {
        q('DELETE FROM nodes WHERE id = ?', [$id]);
        q('DELETE FROM device_tokens WHERE node_id = ?', [$id]);
        adminLog('node_forget', 'nodes', $id);
        flash('Узел забыт. Он появится снова, как только выйдет на связь.');
    }
    header('Location: /admin/devices.php');
    exit;
}

$nodes = qall("SELECT n.*,
                TIMESTAMPDIFF(MINUTE, n.last_seen, NOW()) mins,
                (SELECT COUNT(*) FROM messages m WHERE m.src = n.id AND m.created_at > NOW()-INTERVAL 1 DAY) msgs
               FROM nodes n ORDER BY n.last_seen IS NULL, n.last_seen DESC");

adminHeader('Устройства сети');
flashBox();
?>
<p class="adm__hint">
  Узел считается онлайн, если выходил на связь меньше 15 минут назад. Данные присылают только те
  устройства, что работают в онлайн-режиме и поймали Wi-Fi: узлы в чистом эфире сервер не видит
  и видеть не должен.
</p>

<table class="tbl">
  <thead><tr>
    <th>Узел</th><th>ID</th><th>Состояние</th><th>Батарея</th><th>Сигнал</th>
    <th>Прошивка</th><th>Позиция</th><th>Сообщений за сутки</th><th></th>
  </tr></thead>
  <tbody>
  <?php foreach ($nodes as $n):
      $online = $n['mins'] !== null && (int)$n['mins'] < 15; ?>
    <tr>
      <td><b><?= e($n['name'] !== '' ? $n['name'] : 'без имени') ?></b></td>
      <td class="mono"><?= sprintf('%08X', (int)$n['id']) ?></td>
      <td>
        <?php if ($online): ?><span class="tag ok">онлайн</span>
        <?php elseif ($n['last_seen']): ?><span class="tag">был <?= (int)$n['mins'] ?> мин назад</span>
        <?php else: ?><span class="tag">не выходил</span><?php endif; ?>
      </td>
      <td class="mono"><?= (int)$n['batt'] ?>%</td>
      <td class="mono"><?= (int)$n['rssi'] ?> / <?= number_format((float)$n['snr'], 1) ?></td>
      <td class="mono"><?= e($n['fw']) ?></td>
      <td class="mono">
        <?= $n['lat'] !== null ? number_format((float)$n['lat'], 4) . ', ' . number_format((float)$n['lon'], 4) : '—' ?>
      </td>
      <td class="mono"><?= (int)$n['msgs'] ?></td>
      <td class="right">
        <details class="inl"><summary class="btn btn--ghost btn--sm">Правка</summary>
          <form method="post" class="frm">
            <input type="hidden" name="csrf" value="<?= e(csrf()) ?>">
            <input type="hidden" name="id" value="<?= (int)$n['id'] ?>">
            <input type="hidden" name="act" value="rename">
            <label>Имя<input name="name" value="<?= e($n['name']) ?>"></label>
            <button class="btn btn--primary btn--sm">Сохранить</button>
          </form>
          <form method="post" class="frm" onsubmit="return confirm('Забыть узел?')">
            <input type="hidden" name="csrf" value="<?= e(csrf()) ?>">
            <input type="hidden" name="id" value="<?= (int)$n['id'] ?>">
            <input type="hidden" name="act" value="forget">
            <button class="btn btn--ghost btn--sm danger">Забыть узел</button>
          </form>
        </details>
      </td>
    </tr>
  <?php endforeach; ?>
  <?php if (!$nodes): ?>
    <tr><td colspan="9">
      Ни один узел ещё не выходил на связь. Устройства появятся здесь автоматически, когда
      хотя бы одно из них подключится к Wi-Fi в онлайн-режиме.
    </td></tr>
  <?php endif; ?>
  </tbody>
</table>
<?php adminFooter();
