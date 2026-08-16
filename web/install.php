<?php
// ЭФИРНЕТ — веб-установщик. Создаёт таблицы, первого администратора и стартовое наполнение сайта.
// После установки файл надо удалить: он сам об этом напомнит.
declare(strict_types=1);
error_reporting(E_ALL);
ini_set('display_errors', '1');
@set_time_limit(120);

// Нужен ради ONLINE_CHANNELS: установщик проставляет флаг «канал ходит в интернет».
require_once __DIR__ . '/inc/EfirPacket.php';

$cfgFile  = __DIR__ . '/inc/config.php';
$done     = false;
$err      = '';
$installed = is_file($cfgFile);

// Установка на уже настроенный сайт запрещена наглухо, а не предупреждением в форме.
// Забытый на сервере install.php иначе означает полный захват: любой POST перезаписывает
// inc/config.php, схему и пароль администратора. Полагаться на то, что файл удалили,
// нельзя — код открыт, и найти такую дверь может кто угодно.
if ($_SERVER['REQUEST_METHOD'] === 'POST' && $installed) {
    http_response_code(403);
    exit('Сайт уже установлен. Для повторной установки удалите inc/config.php вручную '
       . 'через файловый менеджер хостинга — так это делает владелец сервера, а не посетитель.');
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $host = trim((string)($_POST['db_host'] ?? 'localhost'));
    $port = (int)($_POST['db_port'] ?? 3306);
    $name = trim((string)($_POST['db_name'] ?? ''));
    $user = trim((string)($_POST['db_user'] ?? ''));
    $pass = (string)($_POST['db_pass'] ?? '');
    $alogin = trim((string)($_POST['admin_login'] ?? ''));
    $apass  = (string)($_POST['admin_pass'] ?? '');

    try {
        if ($alogin === '' || mb_strlen($apass) < 8) {
            throw new RuntimeException('Логин администратора обязателен, пароль — не короче 8 символов.');
        }
        $pdo = new PDO("mysql:host=$host;port=$port;dbname=$name;charset=utf8mb4", $user, $pass,
            [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);

        installSchema($pdo);
        installMigrate($pdo);
        installSeed($pdo, $alogin, $apass);

        $cfg = "<?php\n// Сгенерировано установщиком ЭФИРНЕТ " . date('Y-m-d H:i') . "\nreturn " .
               var_export([
                   'db_host' => $host, 'db_port' => $port, 'db_name' => $name,
                   'db_user' => $user, 'db_pass' => $pass,
               ], true) . ";\n";
        if (!is_dir(__DIR__ . '/inc')) mkdir(__DIR__ . '/inc', 0755, true);
        if (file_put_contents($cfgFile, $cfg) === false) {
            throw new RuntimeException('Не удалось записать inc/config.php — проверьте права на каталог inc/.');
        }
        $done = true;
    } catch (Throwable $ex) {
        $err = $ex->getMessage();
    }
}

// ============================================================================ схема
function installSchema(PDO $pdo): void {
    $sql = <<<'SQL'
-- ---------- сайт (CMS) ----------
CREATE TABLE IF NOT EXISTS pages (
  id INT AUTO_INCREMENT PRIMARY KEY,
  slug VARCHAR(64) NOT NULL UNIQUE,
  title VARCHAR(190) NOT NULL,
  meta_title VARCHAR(190) NOT NULL DEFAULT '',
  meta_desc VARCHAR(300) NOT NULL DEFAULT '',
  is_published TINYINT NOT NULL DEFAULT 1,
  sort INT NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS blocks (
  id INT AUTO_INCREMENT PRIMARY KEY,
  page_id INT NOT NULL,
  type VARCHAR(32) NOT NULL,
  sort INT NOT NULL DEFAULT 0,
  data JSON NOT NULL,
  visible TINYINT NOT NULL DEFAULT 1,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY k_page (page_id, sort),
  CONSTRAINT fk_block_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS block_revisions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  block_id INT NOT NULL,
  data JSON NOT NULL,
  admin_id INT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY k_block (block_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS media (
  id INT AUTO_INCREMENT PRIMARY KEY,
  path VARCHAR(255) NOT NULL,
  orig_name VARCHAR(255) NOT NULL,
  mime VARCHAR(64) NOT NULL,
  size INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS menu (
  id INT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(64) NOT NULL,
  url VARCHAR(190) NOT NULL,
  sort INT NOT NULL DEFAULT 0,
  visible TINYINT NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS settings (
  k VARCHAR(64) PRIMARY KEY,
  v TEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS redirects (
  id INT AUTO_INCREMENT PRIMARY KEY,
  src VARCHAR(190) NOT NULL UNIQUE,
  dst VARCHAR(190) NOT NULL,
  code SMALLINT NOT NULL DEFAULT 301
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- доступ ----------
CREATE TABLE IF NOT EXISTS admins (
  id INT AUTO_INCREMENT PRIMARY KEY,
  login VARCHAR(64) NOT NULL UNIQUE,
  pass_hash VARCHAR(255) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS admin_log (
  id INT AUTO_INCREMENT PRIMARY KEY,
  admin_id INT NULL,
  action VARCHAR(64) NOT NULL,
  entity VARCHAR(64) NOT NULL DEFAULT '',
  entity_id INT NULL,
  ts DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- аналитика ----------
CREATE TABLE IF NOT EXISTS visits (
  id INT AUTO_INCREMENT PRIMARY KEY,
  ts DATETIME NOT NULL,
  session CHAR(32) NOT NULL,
  ip_hash CHAR(64) NOT NULL,
  ua VARCHAR(255) NOT NULL DEFAULT '',
  device VARCHAR(16) NOT NULL DEFAULT '',
  browser VARCHAR(24) NOT NULL DEFAULT '',
  os VARCHAR(24) NOT NULL DEFAULT '',
  referrer VARCHAR(255) NOT NULL DEFAULT '',
  utm_source VARCHAR(64) NOT NULL DEFAULT '',
  utm_medium VARCHAR(64) NOT NULL DEFAULT '',
  utm_campaign VARCHAR(64) NOT NULL DEFAULT '',
  path VARCHAR(190) NOT NULL DEFAULT '/',
  screen_w SMALLINT NOT NULL DEFAULT 0,
  is_bot TINYINT NOT NULL DEFAULT 0,
  KEY k_ts (ts), KEY k_sess (session), KEY k_path (path(64)), KEY k_bot (is_bot, ts)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS events (
  id INT AUTO_INCREMENT PRIMARY KEY,
  visit_id INT NOT NULL,
  ts DATETIME NOT NULL,
  type VARCHAR(32) NOT NULL,
  target VARCHAR(190) NOT NULL DEFAULT '',
  value VARCHAR(190) NOT NULL DEFAULT '',
  KEY k_visit (visit_id), KEY k_type (type, ts)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS stats_daily (
  d DATE NOT NULL,
  metric VARCHAR(32) NOT NULL,
  k VARCHAR(190) NOT NULL DEFAULT '',
  v INT NOT NULL DEFAULT 0,
  PRIMARY KEY (d, metric, k)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------- сеть ЭФИРНЕТ ----------
CREATE TABLE IF NOT EXISTS nodes (
  id INT UNSIGNED PRIMARY KEY,
  name VARCHAR(48) NOT NULL DEFAULT '',
  fw VARCHAR(16) NOT NULL DEFAULT '',
  batt TINYINT NOT NULL DEFAULT 0,
  rssi SMALLINT NOT NULL DEFAULT 0,
  snr FLOAT NOT NULL DEFAULT 0,
  lat DOUBLE NULL, lon DOUBLE NULL, pos_age SMALLINT NULL,
  last_seen DATETIME NULL,
  KEY k_seen (last_seen)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS messages (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  channel TINYINT UNSIGNED NOT NULL,
  src INT UNSIGNED NOT NULL,
  dst INT UNSIGNED NOT NULL,
  type TINYINT UNSIGNED NOT NULL,
  msg_id SMALLINT UNSIGNED NOT NULL,
  hops TINYINT UNSIGNED NOT NULL DEFAULT 0,
  payload VARBINARY(210) NOT NULL,
  is_encrypted TINYINT NOT NULL DEFAULT 0,
  lat DOUBLE NULL, lon DOUBLE NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY u_dedup (src, msg_id),
  KEY k_ch (channel, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS channels (
  n TINYINT UNSIGNED PRIMARY KEY,
  title VARCHAR(48) NOT NULL,
  is_encrypted TINYINT NOT NULL DEFAULT 0,
  enabled TINYINT NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS device_tokens (
  node_id INT UNSIGNED PRIMARY KEY,
  token CHAR(64) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS firmware (
  id INT AUTO_INCREMENT PRIMARY KEY,
  env VARCHAR(48) NOT NULL,
  version VARCHAR(16) NOT NULL,
  path VARCHAR(190) NOT NULL,
  notes TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY k_env (env, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
SQL;

    // MySQL не выполняет несколько CREATE в одном запросе — разбиваем и шлём по одному.
    // Комментарии вырезаем построчно: если отбрасывать целиком кусок, начинающийся с «--»,
    // вместе с комментарием потеряется и следующий за ним CREATE TABLE.
    $lines = array_filter(
        array_map('trim', explode("\n", $sql)),
        static fn(string $l) => $l !== '' && !str_starts_with($l, '--')
    );
    foreach (array_filter(array_map('trim', explode(";", implode("\n", $lines)))) as $stmt) {
        if ($stmt === '') continue;
        $pdo->exec($stmt);
    }
}

/**
 * Досоздание колонок, появившихся после первой версии схемы.
 * CREATE TABLE IF NOT EXISTS на уже существующей таблице новые поля не добавит,
 * а ADD COLUMN IF NOT EXISTS в MySQL 8 не поддерживается — поэтому проверяем сами.
 */
function installMigrate(PDO $pdo): void {
    $add = static function (PDO $pdo, string $table, string $col, string $ddl) {
        $st = $pdo->prepare('SELECT COUNT(*) c FROM information_schema.columns
                             WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?');
        $st->execute([$table, $col]);
        if ((int)$st->fetchColumn() === 0) $pdo->exec("ALTER TABLE `$table` ADD COLUMN $ddl");
    };
    // Курсор доставки: до какого сообщения узел уже забрал всё, что ему причиталось.
    $add($pdo, 'nodes', 'cursor', '`cursor` BIGINT NOT NULL DEFAULT 0');
    // Веб-чат заводит собственные «узлы»; в списке устройств им не место.
    $add($pdo, 'nodes', 'kind', "`kind` VARCHAR(8) NOT NULL DEFAULT 'device'");
    $add($pdo, 'nodes', 'created_at', '`created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP');
    // Через интернет ходят не все каналы: остальные живут только в эфире.
    $add($pdo, 'channels', 'online', '`online` TINYINT NOT NULL DEFAULT 0');
}

// ============================================================================ наполнение
function installSeed(PDO $pdo, string $adminLogin, string $adminPass): void {
    require __DIR__ . '/inc/seed_content.php';   // тексты вынесены отдельно

    $pdo->prepare('INSERT INTO admins (login, pass_hash) VALUES (?, ?)
                   ON DUPLICATE KEY UPDATE pass_hash = VALUES(pass_hash)')
        ->execute([$adminLogin, password_hash($adminPass, PASSWORD_DEFAULT)]);

    $setSetting = $pdo->prepare('INSERT INTO settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)');
    foreach (seedSettings() as $k => $v) $setSetting->execute([$k, $v]);

    $pdo->exec('DELETE FROM menu');
    $mi = $pdo->prepare('INSERT INTO menu (title, url, sort) VALUES (?, ?, ?)');
    foreach (seedMenu() as $i => $m) $mi->execute([$m[0], $m[1], $i * 10]);

    $ci = $pdo->prepare('INSERT INTO channels (n, title, is_encrypted, online) VALUES (?, ?, ?, ?)
                         ON DUPLICATE KEY UPDATE title = VALUES(title), online = VALUES(online)');
    foreach (seedChannels() as $n => $c) $ci->execute([$n, $c[0], $c[1], in_array($n, ONLINE_CHANNELS, true) ? 1 : 0]);

    $pi = $pdo->prepare('INSERT INTO pages (slug, title, meta_title, meta_desc, sort) VALUES (?,?,?,?,?)
                         ON DUPLICATE KEY UPDATE title = VALUES(title), meta_desc = VALUES(meta_desc)');
    $bi = $pdo->prepare('INSERT INTO blocks (page_id, type, sort, data) VALUES (?,?,?,?)');

    foreach (seedPages() as $sort => $p) {
        $pi->execute([$p['slug'], $p['title'], $p['meta_title'] ?? '', $p['meta_desc'] ?? '', $sort * 10]);
        $pageId = (int)$pdo->query('SELECT id FROM pages WHERE slug = ' . $pdo->quote($p['slug']))->fetchColumn();
        // Переустановка не должна плодить дубли блоков.
        $pdo->prepare('DELETE FROM blocks WHERE page_id = ?')->execute([$pageId]);
        foreach ($p['blocks'] as $i => $b) {
            $bi->execute([$pageId, $b[0], $i * 10, json_encode($b[1], JSON_UNESCAPED_UNICODE)]);
        }
    }
}
?>
<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Установка ЭФИРНЕТ</title>
<link rel="stylesheet" href="/assets/css/site.css">
</head><body>
<main class="wrap wrap--narrow" style="padding:60px 22px">
  <h1 class="h2">Установка ЭФИРНЕТ</h1>

  <?php if ($done): ?>
    <div class="note">
      <b>Установлено.</b>
      <p>Сайт готов. Теперь <b>удалите файл <code>install.php</code></b> — пока он на месте,
         любой может переустановить сайт и сбросить пароль администратора.</p>
      <a class="btn btn--primary" href="/">На сайт</a>
      <a class="btn btn--ghost" href="/admin/">В админку</a>
    </div>
  <?php else: ?>
    <?php if ($installed): ?>
      <div class="note note--warn"><b>Сайт уже установлен.</b>
        <p>Повторная установка перезапишет настройки, пароль администратора и стартовое
           наполнение страниц. Собственные тексты, добавленные через админку, будут потеряны.</p></div>
    <?php endif; ?>
    <?php if ($err): ?><div class="note note--warn"><b>Ошибка:</b><p><?= htmlspecialchars($err) ?></p></div><?php endif; ?>

    <form method="post" class="sim" style="margin-top:24px">
      <h3>База данных</h3>
      <label class="sim__row"><span>Сервер</span><input class="sel" name="db_host" value="<?= htmlspecialchars((string)($_POST['db_host'] ?? 'localhost')) ?>"></label>
      <label class="sim__row"><span>Порт</span><input class="sel" name="db_port" value="<?= htmlspecialchars((string)($_POST['db_port'] ?? '3306')) ?>"></label>
      <label class="sim__row"><span>Имя базы</span><input class="sel" name="db_name" value="<?= htmlspecialchars((string)($_POST['db_name'] ?? '')) ?>" required></label>
      <label class="sim__row"><span>Пользователь</span><input class="sel" name="db_user" value="<?= htmlspecialchars((string)($_POST['db_user'] ?? '')) ?>" required></label>
      <label class="sim__row"><span>Пароль</span><input class="sel" type="password" name="db_pass"></label>

      <h3 style="margin-top:26px">Администратор</h3>
      <label class="sim__row"><span>Логин</span><input class="sel" name="admin_login" required></label>
      <label class="sim__row"><span>Пароль (от 8 символов)</span><input class="sel" type="password" name="admin_pass" required minlength="8"></label>

      <button class="btn btn--primary" style="margin-top:18px">Установить</button>
    </form>
  <?php endif; ?>
</main>
</body></html>
