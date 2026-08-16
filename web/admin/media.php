<?php
// ЭФИРНЕТ — медиатека. Только изображения, только по белому списку типов.
declare(strict_types=1);
require_once __DIR__ . '/inc/auth.php';
adminRequire();

$dir = __DIR__ . '/../assets/uploads';
$err = '';

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrfCheck();
    if (postStr('act') === 'del') {
        $m = q1('SELECT * FROM media WHERE id=?', [(int)($_POST['id'] ?? 0)]);
        if ($m) {
            @unlink(__DIR__ . '/../' . ltrim((string)$m['path'], '/'));
            q('DELETE FROM media WHERE id=?', [(int)$m['id']]);
            adminLog('media_del', 'media', (int)$m['id']);
            flash('Файл удалён.');
        }
    } elseif (!empty($_FILES['f']['tmp_name'])) {
        $f = $_FILES['f'];
        // Тип определяем по содержимому, а не по расширению и не по заголовку от браузера:
        // и то и другое подделывается тривиально.
        $mime = (string)(finfo_file(finfo_open(FILEINFO_MIME_TYPE), $f['tmp_name']) ?: '');
        $ext = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp', 'image/svg+xml' => 'svg'][$mime] ?? null;

        if (!$ext) {
            $err = 'Такой тип файла не принимается. Только JPEG, PNG, WebP и SVG.';
        } elseif ($f['size'] > 4 * 1024 * 1024) {
            $err = 'Файл больше 4 МБ.';
        } else {
            if (!is_dir($dir)) @mkdir($dir, 0755, true);
            $name = date('Ymd_His') . '_' . bin2hex(random_bytes(3)) . '.' . $ext;
            if (move_uploaded_file($f['tmp_name'], $dir . '/' . $name)) {
                q('INSERT INTO media (path, orig_name, mime, size) VALUES (?,?,?,?)',
                  ['/assets/uploads/' . $name, substr((string)$f['name'], 0, 250), $mime, (int)$f['size']]);
                adminLog('media_add', 'media', (int)db()->lastInsertId());
                flash('Загружено.');
            } else {
                $err = 'Не удалось сохранить файл — проверьте права на assets/uploads/.';
            }
        }
    }
    if (!$err) { header('Location: /admin/media.php'); exit; }
}

$files = qall('SELECT * FROM media ORDER BY id DESC');
adminHeader('Медиатека');
flashBox();
if ($err) echo '<div class="warn">' . e($err) . '</div>';
?>
<form method="post" enctype="multipart/form-data" class="frm frm--row">
  <input type="hidden" name="csrf" value="<?= e(csrf()) ?>">
  <label class="fld"><span>Изображение (до 4 МБ)</span><input type="file" name="f" accept="image/*" required></label>
  <button class="btn btn--primary">Загрузить</button>
</form>

<div class="mgrid">
  <?php foreach ($files as $f): ?>
    <figure class="mitem">
      <img src="<?= e($f['path']) ?>" alt="">
      <figcaption>
        <input class="mono" value="<?= e($f['path']) ?>" readonly onclick="this.select()">
        <small><?= e($f['orig_name']) ?> · <?= round((int)$f['size'] / 1024) ?> КБ</small>
        <form method="post" onsubmit="return confirm('Удалить файл?')">
          <input type="hidden" name="csrf" value="<?= e(csrf()) ?>">
          <input type="hidden" name="act" value="del">
          <input type="hidden" name="id" value="<?= (int)$f['id'] ?>">
          <button class="btn btn--ghost btn--sm danger">Удалить</button>
        </form>
      </figcaption>
    </figure>
  <?php endforeach; ?>
  <?php if (!$files): ?><p class="adm__hint">Пока ничего не загружено.</p><?php endif; ?>
</div>
<?php adminFooter();
