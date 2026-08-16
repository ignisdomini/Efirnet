<?php
declare(strict_types=1);
require_once __DIR__ . '/inc/auth.php';
adminSession();

$err = '';
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrfCheck();
    $login = postStr('login');
    $pass  = (string)($_POST['pass'] ?? '');

    // Простая защита от перебора: пять неудач с одного IP — минута паузы.
    $ipKey = 'try_' . md5($_SERVER['REMOTE_ADDR'] ?? '');
    $tries = (int)($_SESSION[$ipKey]['n'] ?? 0);
    $until = (int)($_SESSION[$ipKey]['t'] ?? 0);

    if ($tries >= 5 && time() < $until) {
        $err = 'Слишком много попыток. Подождите минуту.';
    } else {
        $u = q1('SELECT * FROM admins WHERE login = ?', [$login]);
        if ($u && password_verify($pass, $u['pass_hash'])) {
            session_regenerate_id(true);
            $_SESSION['admin_id'] = (int)$u['id'];
            unset($_SESSION[$ipKey]);
            q('UPDATE admins SET last_login = NOW() WHERE id = ?', [(int)$u['id']]);
            header('Location: /admin/');
            exit;
        }
        // Одна и та же формулировка на неверный логин и на неверный пароль:
        // иначе форма подсказывает, какие логины существуют.
        $_SESSION[$ipKey] = ['n' => $tries + 1, 't' => time() + 60];
        $err = 'Неверный логин или пароль.';
    }
}
?><!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Вход — админка ЭФИРНЕТ</title>
<link rel="stylesheet" href="/assets/css/site.css">
<link rel="stylesheet" href="/assets/css/admin.css">
</head><body>
<main class="wrap wrap--narrow" style="max-width:420px;padding:90px 22px">
  <h1 class="h2">Админка ЭФИРНЕТ</h1>
  <?php if ($err): ?><div class="note note--warn"><?= e($err) ?></div><?php endif; ?>
  <?php // Форма собрана на классах админки: сетка симулятора отводит под подпись
        // фиксированные 210 px и в узкой колонке входа расплющивает сами поля. ?>
  <form method="post" class="frm" style="margin-top:22px">
    <input type="hidden" name="csrf" value="<?= e(csrf()) ?>">
    <label class="fld"><span>Логин</span><input name="login" autofocus required></label>
    <label class="fld"><span>Пароль</span><input type="password" name="pass" required></label>
    <button class="btn btn--primary" style="margin-top:8px;align-self:flex-start">Войти</button>
  </form>
</main>
</body></html>
