<?php
// ЭФИРНЕТ — единая точка входа для контентных страниц.
// Страница целиком собирается из блоков, заданных в админке.
declare(strict_types=1);
require_once __DIR__ . '/inc/layout.php';
require_once __DIR__ . '/inc/blocks.php';

$slug = (string)($_GET['p'] ?? 'home');
if (!preg_match('/^[a-z0-9\-]{1,64}$/', $slug)) $slug = 'home';

$page = getPage($slug);
if (!$page) {
    http_response_code(404);
    $page = ['title' => setting('err_404_title', 'Страница не найдена'), 'meta_title' => '', 'meta_desc' => ''];
    layout_header($page);
    echo '<div class="wrap wrap--narrow err"><h1 class="h2">' . e($page['title']) . '</h1><p class="lead">'
       . e(setting('err_404_text', 'Такой страницы нет. Вернитесь на главную.'))
       . '</p><p><a class="btn btn--primary" href="/">На главную</a></p></div>';
    layout_footer();
    exit;
}

layout_header($page);
foreach (getBlocks((int)$page['id']) as $b) renderBlock($b);
layout_footer();
