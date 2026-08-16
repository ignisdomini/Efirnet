<?php
// ЭФИРНЕТ — редактор блоков страницы. Формы строятся автоматически из block_schema.php.
declare(strict_types=1);
require_once __DIR__ . '/inc/auth.php';
require_once __DIR__ . '/../inc/block_schema.php';
adminRequire();

$pageId = (int)($_GET['page'] ?? $_POST['page'] ?? 0);
$page = q1('SELECT * FROM pages WHERE id = ?', [$pageId]);
if (!$page) { http_response_code(404); exit('Нет такой страницы'); }

$schemas = blockSchema();

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrfCheck();
    $act = postStr('act');
    $id  = (int)($_POST['id'] ?? 0);

    if ($act === 'add') {
        $type = postStr('type');
        if (isset($schemas[$type])) {
            $sort = (int)(q1('SELECT COALESCE(MAX(sort),0)+10 s FROM blocks WHERE page_id=?', [$pageId])['s'] ?? 10);
            q('INSERT INTO blocks (page_id, type, sort, data) VALUES (?,?,?,?)',
              [$pageId, $type, $sort, json_encode(new stdClass(), JSON_UNESCAPED_UNICODE)]);
            adminLog('block_add', $type, (int)db()->lastInsertId());
            flash('Блок добавлен — заполните его.');
        }
    } elseif ($act === 'save') {
        $b = q1('SELECT * FROM blocks WHERE id=? AND page_id=?', [$id, $pageId]);
        if ($b) {
            // Прошлую версию кладём в историю до перезаписи — иначе откатываться будет некуда.
            q('INSERT INTO block_revisions (block_id, data, admin_id) VALUES (?,?,?)',
              [$id, $b['data'], (int)(adminUser()['id'] ?? 0)]);
            $data = blockDataFromPost($b['type'], $_POST);
            q('UPDATE blocks SET data=?, visible=? WHERE id=?',
              [json_encode($data, JSON_UNESCAPED_UNICODE), empty($_POST['visible']) ? 0 : 1, $id]);
            adminLog('block_save', $b['type'], $id);
            flash('Блок сохранён.');
        }
    } elseif ($act === 'del') {
        q('DELETE FROM blocks WHERE id=? AND page_id=?', [$id, $pageId]);
        adminLog('block_del', '', $id);
        flash('Блок удалён.');
    } elseif ($act === 'move') {
        $dir = postStr('dir') === 'up' ? 'up' : 'down';
        $b = q1('SELECT * FROM blocks WHERE id=? AND page_id=?', [$id, $pageId]);
        if ($b) {
            $nb = $dir === 'up'
                ? q1('SELECT * FROM blocks WHERE page_id=? AND sort < ? ORDER BY sort DESC LIMIT 1', [$pageId, $b['sort']])
                : q1('SELECT * FROM blocks WHERE page_id=? AND sort > ? ORDER BY sort ASC LIMIT 1', [$pageId, $b['sort']]);
            if ($nb) {
                q('UPDATE blocks SET sort=? WHERE id=?', [(int)$nb['sort'], (int)$b['id']]);
                q('UPDATE blocks SET sort=? WHERE id=?', [(int)$b['sort'], (int)$nb['id']]);
            }
        }
    } elseif ($act === 'revert') {
        $rev = q1('SELECT * FROM block_revisions WHERE id=?', [(int)($_POST['rev'] ?? 0)]);
        $b   = $rev ? q1('SELECT * FROM blocks WHERE id=? AND page_id=?', [(int)$rev['block_id'], $pageId]) : null;
        if ($rev && $b) {
            q('INSERT INTO block_revisions (block_id, data, admin_id) VALUES (?,?,?)',
              [(int)$b['id'], $b['data'], (int)(adminUser()['id'] ?? 0)]);
            q('UPDATE blocks SET data=? WHERE id=?', [$rev['data'], (int)$b['id']]);
            adminLog('block_revert', $b['type'], (int)$b['id']);
            flash('Версия восстановлена.');
        }
    }
    header('Location: /admin/blocks.php?page=' . $pageId);
    exit;
}

// -------------------------------------------------------------- рендер полей
function fieldInput(array $f, $val, string $name): void {
    $id = 'f_' . md5($name);
    echo '<label class="fld" for="' . e($id) . '"><span>' . e($f['label'] ?? $f['k']) . '</span>';
    switch ($f['t']) {
        case 'textarea':
            echo '<textarea id="' . e($id) . '" name="' . e($name) . '" rows="3">' . e((string)$val) . '</textarea>';
            break;
        case 'html':
            echo '<textarea id="' . e($id) . '" name="' . e($name) . '" rows="10" class="mono">' . e((string)$val) . '</textarea>';
            break;
        case 'bool':
            echo '<input type="checkbox" id="' . e($id) . '" name="' . e($name) . '" value="1"' . ($val ? ' checked' : '') . '>';
            break;
        case 'select':
            echo '<select id="' . e($id) . '" name="' . e($name) . '">';
            foreach (($f['opts'] ?? []) as $k => $t) {
                echo '<option value="' . e((string)$k) . '"' . ((string)$val === (string)$k ? ' selected' : '') . '>' . e($t) . '</option>';
            }
            echo '</select>';
            break;
        default:
            echo '<input id="' . e($id) . '" name="' . e($name) . '" value="' . e((string)$val) . '">';
    }
    if (!empty($f['hint'])) echo '<small>' . e($f['hint']) . '</small>';
    echo '</label>';
}

function repeatField(array $f, array $rows): void {
    echo '<div class="rep" data-key="' . e($f['k']) . '"><div class="rep__h">' . e($f['label'] ?? $f['k']) . '</div>';
    echo '<div class="rep__rows">';
    $n = 0;
    foreach ($rows as $row) { repeatRow($f, is_array($row) ? $row : [], $n++); }
    echo '</div>';
    // Шаблон новой строки лежит в <template>: JS клонирует его и подставляет индекс.
    echo '<template class="rep__tpl">';
    repeatRow($f, [], -1);
    echo '</template>';
    echo '<button type="button" class="btn btn--ghost btn--sm rep__add">+ строка</button></div>';
}

function repeatRow(array $f, array $row, int $idx): void {
    $i = $idx < 0 ? '__I__' : (string)$idx;
    echo '<div class="rep__row"><button type="button" class="rep__del" title="Удалить строку">×</button>';
    foreach ($f['sub'] as $sf) {
        fieldInput($sf, $row[$sf['k']] ?? '', $f['k'] . '[' . $i . '][' . $sf['k'] . ']');
    }
    echo '</div>';
}

$blocks = qall('SELECT * FROM blocks WHERE page_id=? ORDER BY sort, id', [$pageId]);
adminHeader('Блоки: ' . $page['title']);
flashBox();
?>
<p class="adm__hint">
  Страница собирается из блоков сверху вниз. Всё, что здесь написано, сразу видно на сайте:
  <a href="<?= $page['slug'] === 'home' ? '/' : ($page['slug'] === 'flash' ? '/flash.php' : '/?p=' . e($page['slug'])) ?>" target="_blank" rel="noopener">открыть страницу ↗</a>
</p>

<?php foreach ($blocks as $n => $b):
    $type = (string)$b['type'];
    $sc = $schemas[$type] ?? null;
    $data = json_decode((string)$b['data'], true) ?: [];
    $revs = qall('SELECT id, created_at FROM block_revisions WHERE block_id=? ORDER BY id DESC LIMIT 5', [(int)$b['id']]);
?>
<details class="blkedit<?= $b['visible'] ? '' : ' is-hidden' ?>">
  <summary>
    <span class="blkedit__n"><?= str_pad((string)($n + 1), 2, '0', STR_PAD_LEFT) ?></span>
    <b><?= e($sc['title'] ?? $type) ?></b>
    <span class="tag"><?= e($type) ?></span>
    <?php if (!$b['visible']): ?><span class="tag">скрыт</span><?php endif; ?>
    <span class="blkedit__t"><?= e(mb_substr((string)($data['title'] ?? $data['tag'] ?? ''), 0, 60)) ?></span>
  </summary>

  <div class="blkedit__body">
    <?php if (!$sc): ?>
      <p class="warn">Тип «<?= e($type) ?>» не описан в схеме — редактировать нечем.</p>
    <?php else: ?>
      <form method="post" class="frm">
        <input type="hidden" name="csrf" value="<?= e(csrf()) ?>">
        <input type="hidden" name="page" value="<?= $pageId ?>">
        <input type="hidden" name="act" value="save">
        <input type="hidden" name="id" value="<?= (int)$b['id'] ?>">
        <?php foreach ($sc['fields'] as $f):
            if ($f['t'] === 'repeat') repeatField($f, (array)($data[$f['k']] ?? []));
            else fieldInput($f, $data[$f['k']] ?? '', $f['k']);
        endforeach; ?>
        <label class="chk"><input type="checkbox" name="visible" value="1" <?= $b['visible'] ? 'checked' : '' ?>> Показывать на сайте</label>
        <button class="btn btn--primary">Сохранить блок</button>
      </form>
    <?php endif; ?>

    <div class="blkedit__tools">
      <form method="post" class="inl"><?= csrfF($pageId, (int)$b['id'], 'move') ?><input type="hidden" name="dir" value="up"><button class="btn btn--ghost btn--sm">↑ выше</button></form>
      <form method="post" class="inl"><?= csrfF($pageId, (int)$b['id'], 'move') ?><input type="hidden" name="dir" value="down"><button class="btn btn--ghost btn--sm">↓ ниже</button></form>
      <form method="post" class="inl" onsubmit="return confirm('Удалить блок?')"><?= csrfF($pageId, (int)$b['id'], 'del') ?><button class="btn btn--ghost btn--sm danger">Удалить</button></form>

      <?php if ($revs): ?>
        <details class="inl"><summary class="btn btn--ghost btn--sm">История (<?= count($revs) ?>)</summary>
          <div class="revs">
            <?php foreach ($revs as $r): ?>
              <form method="post" class="inl">
                <?= csrfF($pageId, (int)$b['id'], 'revert') ?>
                <input type="hidden" name="rev" value="<?= (int)$r['id'] ?>">
                <button class="btn btn--ghost btn--sm">Вернуть версию от <?= e($r['created_at']) ?></button>
              </form>
            <?php endforeach; ?>
          </div>
        </details>
      <?php endif; ?>
    </div>
  </div>
</details>
<?php endforeach; ?>

<h2 class="adm__h2">Добавить блок</h2>
<form method="post" class="frm frm--row">
  <input type="hidden" name="csrf" value="<?= e(csrf()) ?>">
  <input type="hidden" name="page" value="<?= $pageId ?>">
  <input type="hidden" name="act" value="add">
  <label>Тип блока
    <select name="type">
      <?php foreach ($schemas as $t => $s): ?>
        <option value="<?= e($t) ?>"><?= e($s['title']) ?></option>
      <?php endforeach; ?>
    </select>
  </label>
  <button class="btn btn--primary">Добавить в конец</button>
</form>
<?php adminFooter();

/** Скрытые поля формы действия — чтобы не повторять их шесть раз. */
function csrfF(int $pageId, int $id, string $act): string {
    return '<input type="hidden" name="csrf" value="' . e(csrf()) . '">'
         . '<input type="hidden" name="page" value="' . $pageId . '">'
         . '<input type="hidden" name="id" value="' . $id . '">'
         . '<input type="hidden" name="act" value="' . e($act) . '">';
}
