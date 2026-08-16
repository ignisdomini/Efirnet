<?php
// ЭФИРНЕТ — подключение к БД. Одно соединение на запрос.
declare(strict_types=1);

function cfg(): array {
    static $c = null;
    if ($c !== null) return $c;
    $file = __DIR__ . '/config.php';
    if (!is_file($file)) {
        // Не настроено — гоним в установщик, а не показываем белый экран с ошибкой PDO.
        if (basename($_SERVER['SCRIPT_NAME'] ?? '') !== 'install.php') {
            header('Location: /install.php');
            exit;
        }
        return $c = [];
    }
    return $c = require $file;
}

function db(): PDO {
    static $pdo = null;
    if ($pdo instanceof PDO) return $pdo;
    $c = cfg();
    $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4',
                   $c['db_host'], $c['db_port'] ?? 3306, $c['db_name']);
    $pdo = new PDO($dsn, $c['db_user'], $c['db_pass'], [
        PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES   => false,
    ]);
    return $pdo;
}

function q(string $sql, array $args = []): PDOStatement {
    $st = db()->prepare($sql);
    $st->execute($args);
    return $st;
}

function q1(string $sql, array $args = []): ?array {
    $r = q($sql, $args)->fetch();
    return $r === false ? null : $r;
}

function qall(string $sql, array $args = []): array {
    return q($sql, $args)->fetchAll();
}
