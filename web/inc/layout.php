<?php
// ЭФИРНЕТ — общий каркас страницы.
declare(strict_types=1);
require_once __DIR__ . '/cms.php';
require_once __DIR__ . '/tracker.php';

function layout_header(array $page = []): void {
    trackerStartSession();
    $title = $page['meta_title'] ?: ($page['title'] ?? setting('site_name', 'ЭФИРНЕТ'));
    ?><!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title><?= e($title) ?></title>
<meta name="description" content="<?= e($page['meta_desc'] ?? setting('site_desc')) ?>">
<meta name="theme-color" content="#080807">
<link rel="stylesheet" href="/assets/css/site.css?v=<?= e(setting('asset_ver', '1')) ?>">
<link rel="icon" href="/assets/img/favicon.svg" type="image/svg+xml">
</head>
<body>
<a class="skip" href="#main">К содержимому</a>
<header class="hdr">
  <div class="wrap hdr__in">
    <a class="logo" href="/">
      <span class="logo__mark" aria-hidden="true"></span>
      <span class="logo__t"><?= e(setting('site_name', 'ЭФИРНЕТ')) ?></span>
    </a>
    <nav class="nav">
      <?php foreach (menu() as $m): ?>
        <a href="<?= e($m['url']) ?>"><?= e($m['title']) ?></a>
      <?php endforeach; ?>
    </nav>
    <a class="btn btn--primary btn--sm" href="/flash.php" data-track="header_flash"><?= e(setting('cta_flash', 'Прошить устройство')) ?></a>
    <button class="burger" aria-label="Меню" aria-expanded="false"></button>
  </div>
</header>
<?php $tick = trim(setting('ticker_text', '')); if ($tick !== ''): ?>
<div class="tick" aria-hidden="true"><div class="tick__in"><?php
    // Строку печатаем дважды: лента сдвигается ровно на половину своей длины,
    // и стык проходит незаметно. С одной копией в конце цикла зияла бы пустота.
    $parts = array_filter(array_map('trim', explode('|', $tick)), 'strlen');
    for ($i = 0; $i < 2; $i++) foreach ($parts as $p) echo '<span>' . e($p) . '</span>';
?></div></div>
<?php endif; ?>
<main id="main">
<?php }

function layout_footer(): void { ?>
</main>
<footer class="ftr">
  <div class="wrap">
    <div class="ftr__cols">
      <div>
        <div class="logo"><span class="logo__mark" aria-hidden="true"></span>
          <span class="logo__t"><?= e(setting('site_name', 'ЭФИРНЕТ')) ?></span></div>
        <p class="ftr__d"><?= e(setting('footer_note')) ?></p>
      </div>
      <nav class="ftr__nav">
        <?php foreach (menu() as $m): ?><a href="<?= e($m['url']) ?>"><?= e($m['title']) ?></a><?php endforeach; ?>
      </nav>
      <div class="ftr__contacts">
        <?php if (setting('contact_email')): ?>
          <a href="mailto:<?= e(setting('contact_email')) ?>"><?= e(setting('contact_email')) ?></a>
        <?php endif; ?>
      </div>
    </div>
    <p class="ftr__disclaimer"><?= e(setting('disclaimer_112')) ?></p>
    <p class="ftr__disclaimer"><?= e(setting('disclaimer_rf')) ?></p>
    <p class="ftr__disclaimer">
      <a href="/?p=privacy">Политика конфиденциальности</a> ·
      <?= e(setting('operator_line', 'Разработчик: Апостол А.В.')) ?>
    </p>
  </div>
</footer>
<script src="/assets/js/track.js" defer></script>
<script src="/assets/js/reveal.js" defer></script>
<script src="/assets/js/mesh-canvas.js" defer></script>
<script src="/assets/js/range-sim.js" defer></script>
</body>
</html>
<?php }
