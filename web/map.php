<?php
// ЭФИРНЕТ — карта узлов. Позиции приходят с телефонов через маяки узлов.
declare(strict_types=1);
require_once __DIR__ . '/inc/layout.php';

$page = getPage('map') ?: ['title' => 'Карта сети', 'meta_title' => '',
    'meta_desc' => 'Карта узлов сети ЭФИРНЕТ: кто в сети, где стоит и когда выходил на связь.'];
layout_header($page);
?>
<link rel="stylesheet" href="/assets/vendor/leaflet.css">
<style>
  .mapwrap{border:1px solid var(--line);border-radius:16px;overflow:hidden;height:min(72vh,720px);position:relative}
  #map{width:100%;height:100%;background:var(--bg2)}
  /* Тёмная тема поверх светлых тайлов: иначе карта выжигает глаза на тёмном сайте. */
  .leaflet-tile-pane{filter:invert(1) hue-rotate(180deg) brightness(.86) contrast(.9) saturate(.6)}
  .leaflet-container{background:var(--bg2);font-family:var(--sans)}
  .leaflet-popup-content-wrapper,.leaflet-popup-tip{background:var(--panel);color:var(--fg);border:1px solid var(--line)}
  .leaflet-popup-content{margin:12px 14px;font-size:14px}
  .leaflet-popup-content b{color:var(--acc)}
  .leaflet-control-attribution{background:rgba(8,8,7,.8)!important;color:var(--fg-mute)!important}
  .leaflet-control-attribution a{color:var(--fg-dim)!important}
  .nmark{width:16px;height:16px;border-radius:50%;border:2px solid #04121B}
  .nmark--on{background:#FFC400;box-shadow:0 0 0 5px rgba(255,196,0,.25)}
  .nmark--off{background:#5A6B80}
  .nmark--sos{background:#FF3B3B;box-shadow:0 0 0 6px rgba(255,43,18,.3);animation:sospulse 1.2s infinite}
  @keyframes sospulse{50%{box-shadow:0 0 0 14px rgba(255,43,18,0)}}
  .maplegend{display:flex;gap:20px;flex-wrap:wrap;margin-top:16px;color:var(--fg-mute);font-size:13px}
  .maplegend i{display:inline-block;width:11px;height:11px;border-radius:50%;margin-right:7px}
</style>

<section class="blk">
  <div class="wrap">
    <h1 class="h2">Карта сети</h1>
    <p class="lead">
      На карте те узлы, что вышли в интернет и знают свою позицию. Координаты берутся
      с телефона по Bluetooth: собственного GPS у большинства плат нет.
    </p>

    <div class="mapwrap"><div id="map"></div></div>

    <div class="maplegend">
      <span><i style="background:#FFC400"></i>онлайн (меньше 15 минут назад)</span>
      <span><i style="background:#5A6B80"></i>давно не выходил</span>
      <span><i style="background:#FF3B3B"></i>тревога за последние сутки</span>
      <span id="mapcount"></span>
    </div>
  </div>
</section>

<script src="/assets/vendor/leaflet.js"></script>
<script src="/assets/js/map.js?v=<?= e(setting('asset_ver', '1')) ?>" defer></script>
<?php layout_footer();
