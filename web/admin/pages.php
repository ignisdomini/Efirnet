<?php
declare(strict_types=1);
require_once __DIR__ . '/inc/auth.php';
adminRequire();

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrfCheck();
    $act = postStr('act');

    if ($act === 'add') {
        $slug = strtolower(preg_replace('/[^a-z0-9\-]/i', '-', postStr('slug')));
        if ($slug === '' || postStr('title') === '') {
            flash('Нужны и адрес, и заголовок.');
        } elseif (q1('SELECT id FROM pages WHERE slug = ?', [$slug])) {
            flash('Страница с таким адресом уже есть.');
        } else {
            q('INSERT INTO pages (slug, title, sort) VALUES (?,?,?)',
              [$slug, postStr('title'), (int)(q1('SELECT COALESCE(MAX(sort),0)+10 s FROM pages')['s'] ?? 10)]);
            adminLog('page_add', 'pages', (int)db()->lastInsertId());
            flash('Страница создана.');
        }
    } elseif ($act === 'save') {
        $id = (int)($_POST['id'] ?? 0);
        q('UPDATE pages SET title=?, meta_title=?, meta_desc=?, is_published=? WHERE id=?',
          [postStr('title'), postStr('meta_title'), postStr('meta_desc'), empty($_POST['is_published']) ? 0 : 1, $id]);
        adminLog('page_save', 'pages', $id);
        flash('Сохранено.');
    } elseif ($act === 'del') {
        $id = (int)($_POST['id'] ?? 0);
        // Блоки удалятся каскадом по внешнему ключу.
        q('DELETE FROM pages WHERE id = ?', [$id]);
        adminLog('page_del', 'pages', $id);
        flash('Страница удалена вместе с блоками.');
    }
    header('Location: /admin/pages.php');
    exit;
}

$pages = qall('SELECT p.*, (SELECT COUNT(*) FROM blocks b WHERE b.page_id = p.id) nb FROM pages p ORDER BY sort, id');
adminHeader('Страницы');
flashBox();
?>
<table class="tbl">
  <thead><tr><th>Заголовок</th><th>Адрес</th><th>Блоков</th><th>Статус</th><th></th></tr></thead>
  <tbody>
  <?php foreach ($pages as $p): ?>
    <tr>
      <td><a href="/admin/blocks.php?page=<?= (int)$p['id'] ?>"><b><?= e($p['title']) ?></b></a></td>
      <td><code>/<?= $p['slug'] === 'home' ? '' : '?p=' . e($p['slug']) ?></code></td>
      <td><?= (int)$p['nb'] ?></td>
      <td><?= $p['is_published'] ? '<span class="tag ok">опубликована</span>' : '<span class="tag">черновик</span>' ?></td>
      <td class="right">
        <a class="btn btn--ghost btn--sm" href="/admin/blocks.php?page=<?= (int)$p['id'] ?>">Блоки</a>
        <details class="inl"><summary class="btn btn--ghost btn--sm">Свойства</summary>
          <form method="post" class="frm">
            <input type="hidden" name="csrf" value="<?= e(csrf()) ?>">
            <input type="hidden" name="act" value="save">
            <input type="hidden" name="id" value="<?= (int)$p['id'] ?>">
            <label>Заголовок<input name="title" value="<?= e($p['title']) ?>"></label>
            <label>Title для поиска<input name="meta_title" value="<?= e($p['meta_title']) ?>"></label>
            <label>Описание для поиска<textarea name="meta_desc" rows="2"><?= e($p['meta_desc']) ?></textarea></label>
            <label class="chk"><input type="checkbox" name="is_published" <?= $p['is_published'] ? 'checked' : '' ?>> Опубликована</label>
            <button class="btn btn--primary btn--sm">Сохранить</button>
          </form>
        </details>
        <?php if (!in_array($p['slug'], ['home', 'flash'], true)): ?>
          <form method="post" class="inl" onsubmit="return confirm('Удалить страницу «<?= e($p['title']) ?>» со всеми блоками?')">
            <input type="hidden" name="csrf" value="<?= e(csrf()) ?>">
            <input type="hidden" name="act" value="del">
            <input type="hidden" name="id" value="<?= (int)$p['id'] ?>">
            <button class="btn btn--ghost btn--sm danger">Удалить</button>
          </form>
        <?php endif; ?>
      </td>
    </tr>
  <?php endforeach; ?>
  </tbody>
</table>

<h2 class="adm__h2">Новая страница</h2>
<form method="post" class="frm frm--row">
  <input type="hidden" name="csrf" value="<?= e(csrf()) ?>">
  <input type="hidden" name="act" value="add">
  <label>Заголовок<input name="title" required></label>
  <label>Адрес (латиницей)<input name="slug" placeholder="news" required></label>
  <button class="btn btn--primary">Создать</button>
</form>
<?php adminFooter();
