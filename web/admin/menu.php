<?php
declare(strict_types=1);
require_once __DIR__ . '/inc/auth.php';
adminRequire();

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrfCheck();
    $act = postStr('act');
    if ($act === 'add') {
        $sort = (int)(q1('SELECT COALESCE(MAX(sort),0)+10 s FROM menu')['s'] ?? 10);
        q('INSERT INTO menu (title, url, sort) VALUES (?,?,?)', [postStr('title'), postStr('url'), $sort]);
        adminLog('menu_add', 'menu');
    } elseif ($act === 'save') {
        foreach (($_POST['title'] ?? []) as $id => $t) {
            $id = (int)$id;
            q('UPDATE menu SET title=?, url=?, sort=?, visible=? WHERE id=?', [
                trim((string)$t),
                trim((string)($_POST['url'][$id] ?? '')),
                (int)($_POST['sort'][$id] ?? 0),
                !empty($_POST['visible'][$id]) ? 1 : 0,
                $id,
            ]);
        }
        adminLog('menu_save', 'menu');
    } elseif ($act === 'del') {
        q('DELETE FROM menu WHERE id=?', [(int)($_POST['id'] ?? 0)]);
        adminLog('menu_del', 'menu');
    }
    flash('Меню обновлено.');
    header('Location: /admin/menu.php');
    exit;
}

$items = qall('SELECT * FROM menu ORDER BY sort, id');
adminHeader('Меню');
flashBox();
?>
<form method="post">
  <input type="hidden" name="csrf" value="<?= e(csrf()) ?>">
  <input type="hidden" name="act" value="save">
  <table class="tbl tbl--sm">
    <thead><tr><th>Название</th><th>Ссылка</th><th>Порядок</th><th>Видно</th><th></th></tr></thead>
    <tbody>
    <?php foreach ($items as $m): $id = (int)$m['id']; ?>
      <tr>
        <td><input name="title[<?= $id ?>]" value="<?= e($m['title']) ?>"></td>
        <td><input name="url[<?= $id ?>]" value="<?= e($m['url']) ?>" style="width:100%"></td>
        <td><input name="sort[<?= $id ?>]" value="<?= (int)$m['sort'] ?>" style="width:70px" class="mono"></td>
        <td><input type="checkbox" name="visible[<?= $id ?>]" value="1" <?= $m['visible'] ? 'checked' : '' ?>></td>
        <td class="right">
          <button class="btn btn--ghost btn--sm danger" form="del<?= $id ?>">Удалить</button>
        </td>
      </tr>
    <?php endforeach; ?>
    </tbody>
  </table>
  <button class="btn btn--primary" style="margin-top:14px">Сохранить</button>
</form>

<?php foreach ($items as $m): ?>
  <form method="post" id="del<?= (int)$m['id'] ?>" onsubmit="return confirm('Удалить пункт меню?')">
    <input type="hidden" name="csrf" value="<?= e(csrf()) ?>">
    <input type="hidden" name="act" value="del">
    <input type="hidden" name="id" value="<?= (int)$m['id'] ?>">
  </form>
<?php endforeach; ?>

<h2 class="adm__h2">Новый пункт</h2>
<form method="post" class="frm frm--row">
  <input type="hidden" name="csrf" value="<?= e(csrf()) ?>">
  <input type="hidden" name="act" value="add">
  <label class="fld"><span>Название</span><input name="title" required></label>
  <label class="fld"><span>Ссылка</span><input name="url" placeholder="/?p=news" required></label>
  <button class="btn btn--primary">Добавить</button>
</form>
<?php adminFooter();
