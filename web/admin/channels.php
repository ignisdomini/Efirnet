<?php
// ЭФИРНЕТ — 25 тематических каналов: названия, статистика, отключение.
declare(strict_types=1);
require_once __DIR__ . '/inc/auth.php';
require_once __DIR__ . '/../inc/EfirPacket.php';
adminRequire();

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrfCheck();
    if (postStr('act') === 'save') {
        foreach (($_POST['title'] ?? []) as $n => $t) {
            $n = (int)$n;
            if ($n < 1 || $n > 25) continue;
            $enabled = !empty($_POST['enabled'][$n]) ? 1 : 0;
            // Канал ЧС отключить нельзя — это свойство протокола, а не настройка интерфейса.
            if ($n === 1) $enabled = 1;
            q('UPDATE channels SET title = ?, enabled = ? WHERE n = ?', [trim((string)$t), $enabled, $n]);
        }
        adminLog('channels_save', 'channels');
        flash('Каналы сохранены.');
    }
    header('Location: /admin/channels.php');
    exit;
}

$chs = qall('SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.channel = c.n) msgs FROM channels c ORDER BY n');
adminHeader('Каналы');
flashBox();
?>
<p class="adm__hint">
  Названия каналов — это подписи в приложении и на сайте. Номера и правила шифрования заданы
  в прошивке и здесь не меняются: устройство в лесу об изменениях на сервере не узнает.
  Канал 1 «ЧС» отключить невозможно.
</p>
<p class="adm__hint">
  Столбец «в интернете» — где канал вообще существует за пределами эфира. Через сервер ходят
  только «ЧС и тревога» и «Поиск и спасение»; остальное шлюзы наружу не выносят, поэтому
  в вебе таких каналов нет и сообщений по ним в базе не появляется. Список задан
  константой <code>ONLINE_CHANNELS</code> в <code>inc/EfirPacket.php</code> — он должен
  совпадать с флагом <code>online</code> в приложении.
</p>

<form method="post">
  <input type="hidden" name="csrf" value="<?= e(csrf()) ?>">
  <input type="hidden" name="act" value="save">
  <table class="tbl tbl--sm">
    <thead><tr><th>№</th><th>Название</th><th>Шифрование</th><th>В интернете</th><th>Сообщений</th><th>Включён</th></tr></thead>
    <tbody>
    <?php foreach ($chs as $c): $n = (int)$c['n']; ?>
      <tr class="<?= $n === 1 ? 'row--alarm' : '' ?>">
        <td class="mono"><?= $n ?></td>
        <td><input name="title[<?= $n ?>]" value="<?= e($c['title']) ?>" style="width:100%"></td>
        <td><?= $c['is_encrypted'] ? '<span class="tag">по ключу</span>' : '<span class="tag ok">открытый</span>' ?></td>
        <td><?= efirChannelOnline($n) ? '<span class="tag ok">да</span>' : '<span class="tag">только эфир</span>' ?></td>
        <td class="mono"><?= (int)$c['msgs'] ?></td>
        <td>
          <?php if ($n === 1): ?>
            <span class="tag ok">всегда</span>
          <?php else: ?>
            <input type="checkbox" name="enabled[<?= $n ?>]" value="1" <?= $c['enabled'] ? 'checked' : '' ?>>
          <?php endif; ?>
        </td>
      </tr>
    <?php endforeach; ?>
    </tbody>
  </table>
  <button class="btn btn--primary" style="margin-top:16px">Сохранить</button>
</form>
<?php adminFooter();
