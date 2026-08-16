<?php
// ЭФИРНЕТ — глобальные строки сайта. Всё, что не относится к конкретному блоку, живёт здесь.
declare(strict_types=1);
require_once __DIR__ . '/inc/auth.php';
adminRequire();

// Соли трекера тоже лежат в settings, но людям их показывать незачем.
$hidden = "k NOT LIKE 'salt_%'";

$labels = [
    'site_name' => 'Название сайта',
    'site_desc' => 'Описание для поисковиков',
    'cta_flash' => 'Надпись на кнопке в шапке',
    'ticker_text' => 'Бегущая строка под шапкой (пункты через «|», пустое поле — строки нет)',
    'contact_email' => 'Контактная почта',
    'footer_note' => 'Строка в подвале',
    'disclaimer_112' => 'Дисклеймер про 112',
    'disclaimer_rf' => 'Дисклеймер про радиочастоты',
    'err_404_title' => '404: заголовок',
    'err_404_text' => '404: текст',
    'flash_unsupported_title' => 'Прошивка: заголовок для неподдерживаемого браузера',
    'flash_unsupported_text' => 'Прошивка: текст для неподдерживаемого браузера',
    'flash_done_text' => 'Прошивка: текст после успеха',
    'asset_ver' => 'Версия статики (менять при правке CSS/JS)',
];

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrfCheck();
    $up = db()->prepare('INSERT INTO settings (k, v) VALUES (?,?) ON DUPLICATE KEY UPDATE v = VALUES(v)');
    foreach (($_POST['s'] ?? []) as $k => $v) {
        if (!preg_match('/^[a-z0-9_]{1,64}$/', (string)$k) || str_starts_with((string)$k, 'salt_')) continue;
        $up->execute([$k, (string)$v]);
    }
    $newKey = trim((string)($_POST['new_k'] ?? ''));
    if ($newKey !== '' && preg_match('/^[a-z0-9_]{1,64}$/', $newKey)) {
        $up->execute([$newKey, (string)($_POST['new_v'] ?? '')]);
    }
    adminLog('settings_save', 'settings');
    flash('Настройки сохранены.');
    header('Location: /admin/settings.php');
    exit;
}

$rows = qall("SELECT k, v FROM settings WHERE $hidden ORDER BY k");
adminHeader('Настройки');
flashBox();
?>
<p class="adm__hint">Эти строки подставляются в шаблоны. В самих шаблонах текста нет.</p>

<form method="post" class="frm">
  <input type="hidden" name="csrf" value="<?= e(csrf()) ?>">
  <?php foreach ($rows as $r): $k = $r['k']; $long = mb_strlen($r['v']) > 70; ?>
    <label class="fld">
      <span><?= e($labels[$k] ?? $k) ?> <code><?= e($k) ?></code></span>
      <?php if ($long): ?>
        <textarea name="s[<?= e($k) ?>]" rows="3"><?= e($r['v']) ?></textarea>
      <?php else: ?>
        <input name="s[<?= e($k) ?>]" value="<?= e($r['v']) ?>">
      <?php endif; ?>
    </label>
  <?php endforeach; ?>

  <h2 class="adm__h2">Добавить свою строку</h2>
  <div class="frm--row">
    <label class="fld"><span>Ключ (латиницей)</span><input name="new_k" placeholder="contact_phone"></label>
    <label class="fld"><span>Значение</span><input name="new_v"></label>
  </div>
  <button class="btn btn--primary">Сохранить</button>
</form>
<?php adminFooter();
