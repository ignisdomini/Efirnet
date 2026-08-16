<?php
// ЭФИРНЕТ — вход в админку и каркас её страниц.
declare(strict_types=1);
require_once __DIR__ . '/../../inc/cms.php';

function adminSession(): void {
    if (session_status() !== PHP_SESSION_ACTIVE) {
        session_set_cookie_params(['httponly' => true, 'samesite' => 'Lax', 'path' => '/']);
        session_start();
    }
}

function adminUser(): ?array {
    adminSession();
    if (empty($_SESSION['admin_id'])) return null;
    return q1('SELECT id, login FROM admins WHERE id = ?', [(int)$_SESSION['admin_id']]);
}

function adminRequire(): array {
    $u = adminUser();
    if (!$u) { header('Location: /admin/login.php'); exit; }
    return $u;
}

function csrf(): string {
    adminSession();
    if (empty($_SESSION['csrf'])) $_SESSION['csrf'] = bin2hex(random_bytes(16));
    return $_SESSION['csrf'];
}

function csrfCheck(): void {
    adminSession();
    $ok = isset($_POST['csrf'], $_SESSION['csrf']) && hash_equals($_SESSION['csrf'], (string)$_POST['csrf']);
    if (!$ok) { http_response_code(419); exit('Форма устарела. Обновите страницу и повторите.'); }
}

function adminLog(string $action, string $entity = '', ?int $id = null): void {
    $u = adminUser();
    q('INSERT INTO admin_log (admin_id, action, entity, entity_id) VALUES (?,?,?,?)',
      [$u['id'] ?? null, $action, $entity, $id]);
}

/** Плоское значение из вложенного массива: удобно для форм. */
function postStr(string $k, string $def = ''): string { return trim((string)($_POST[$k] ?? $def)); }

// ---------------------------------------------------------------- каркас
function adminHeader(string $title): void {
    $u = adminRequire();
    $nav = [
        '/admin/'            => 'Обзор',
        '/admin/pages.php'   => 'Страницы',
        '/admin/media.php'   => 'Медиа',
        '/admin/menu.php'    => 'Меню',
        '/admin/settings.php'=> 'Настройки',
        '/admin/stats.php'   => 'Статистика',
        '/admin/devices.php' => 'Устройства',
        '/admin/traffic.php' => 'Трафик',
        '/admin/channels.php'=> 'Каналы',
        '/admin/firmware.php'=> 'Прошивки',
    ];
    $cur = $_SERVER['SCRIPT_NAME'] ?? '';
    ?><!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title><?= e($title) ?> — админка ЭФИРНЕТ</title>
<link rel="stylesheet" href="/assets/css/site.css">
<link rel="stylesheet" href="/assets/css/admin.css">
<link rel="icon" href="/assets/img/favicon.svg" type="image/svg+xml">
</head><body class="adm">
<header class="adm__top">
  <a class="logo" href="/admin/"><span class="logo__mark"></span><span class="logo__t">ЭФИРНЕТ</span></a>
  <span class="adm__sub">админка</span>
  <div class="adm__right">
    <a href="/" target="_blank" rel="noopener">Открыть сайт ↗</a>
    <span class="adm__user"><?= e($u['login']) ?></span>
    <a href="/admin/logout.php">Выйти</a>
  </div>
</header>
<div class="adm__body">
  <nav class="adm__nav">
    <?php foreach ($nav as $url => $t): ?>
      <a href="<?= e($url) ?>" class="<?= str_starts_with($cur, rtrim($url, '/')) && ($url !== '/admin/' || $cur === '/admin/index.php') ? 'is-cur' : '' ?>"><?= e($t) ?></a>
    <?php endforeach; ?>
  </nav>
  <main class="adm__main">
    <h1 class="adm__h1"><?= e($title) ?></h1>
<?php }

function adminFooter(): void { ?>
  </main>
</div>
<script src="/assets/js/admin.js" defer></script>
</body></html>
<?php }

function flash(?string $msg = null): ?string {
    adminSession();
    if ($msg !== null) { $_SESSION['flash'] = $msg; return null; }
    $m = $_SESSION['flash'] ?? null;
    unset($_SESSION['flash']);
    return $m;
}

function flashBox(): void {
    $m = flash();
    if ($m) echo '<div class="ok">' . e($m) . '</div>';
}
