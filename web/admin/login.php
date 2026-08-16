<?php
declare(strict_types=1);
require_once __DIR__ . '/inc/auth.php';
adminSession();

$err = '';
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrfCheck();
    $login = postStr('login');
    $pass  = (string)($_POST['pass'] ?? '');

    // Защита от перебора считается в базе, а не в сессии. Счётчик в $_SESSION
    // обходится тривиально: клиент, который не принимает куки, на каждом запросе
    // получает новую сессию, и счётчик всегда нулевой. В базе запись переживает
    // и смену куки, и перезапуск.
    $ipHash = substr(hash('sha256', ($_SERVER['REMOTE_ADDR'] ?? '') . '|efirnet-login'), 0, 32);
    $fails  = (int)(q1('SELECT COUNT(*) AS n FROM admin_log
                        WHERE action = ? AND entity = ? AND ts > (NOW() - INTERVAL 15 MINUTE)',
                       ['login_fail', $ipHash])['n'] ?? 0);

    if ($fails >= 5) {
        $err = 'Слишком много неудачных попыток. Подождите пятнадцать минут.';
    } else {
        $u = q1('SELECT * FROM admins WHERE login = ?', [$login]);
        if ($u && password_verify($pass, $u['pass_hash'])) {
            session_regenerate_id(true);
            $_SESSION['admin_id'] = (int)$u['id'];
            q('DELETE FROM admin_log WHERE action = ? AND entity = ?', ['login_fail', $ipHash]);
            q('UPDATE admins SET last_login = NOW() WHERE id = ?', [(int)$u['id']]);
            header('Location: /admin/');
            exit;
        }
        // Одна и та же формулировка на неверный логин и на неверный пароль:
        // иначе форма подсказывает, какие логины существуют.
        // Неудачная попытка записывается в журнал: она же служит счётчиком
        // и заодно видна администратору как след подбора.
        q('INSERT INTO admin_log (admin_id, action, entity) VALUES (NULL, ?, ?)',
          ['login_fail', $ipHash]);
        usleep(300000);      // задержка ответа: перебор становится дороже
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
