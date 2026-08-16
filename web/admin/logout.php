<?php
declare(strict_types=1);
require_once __DIR__ . '/inc/auth.php';
adminSession();
$_SESSION = [];
session_destroy();
header('Location: /admin/login.php');
