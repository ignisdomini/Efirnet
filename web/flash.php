<?php
// ЭФИРНЕТ — прошивка платы прямо из браузера по USB (Web Serial + esptool-js).
// Вводный текст берётся из блоков страницы `flash` в админке, сам инструмент — ниже.
declare(strict_types=1);
require_once __DIR__ . '/inc/layout.php';
require_once __DIR__ . '/inc/blocks.php';

$page = getPage('flash') ?: ['title' => 'Прошить устройство', 'meta_title' => '', 'meta_desc' => ''];
layout_header($page);

if (!empty($page['id'])) {
    foreach (getBlocks((int)$page['id']) as $b) renderBlock($b);
}
?>
<section class="blk">
  <div class="wrap wrap--narrow">

    <div class="flash" id="flash">
      <!-- Показывается, если браузер не умеет Web Serial. Проверка в JS, тут — заготовка. -->
      <div class="note note--warn" id="fl-unsupported" hidden>
        <b><?= e(setting('flash_unsupported_title', 'Этот браузер не умеет прошивать платы')) ?></b>
        <p><?= e(setting('flash_unsupported_text',
              'Web Serial работает в Chrome, Edge и Opera на компьютере, и только по HTTPS. '
            . 'В Firefox и Safari его нет — это ограничение браузера, а не сайта. '
            . 'Откройте страницу в Chrome или воспользуйтесь инструкцией для esptool.')) ?></p>
        <a class="btn btn--ghost btn--sm" href="/?p=docs">Инструкция для esptool</a>
      </div>

      <div id="fl-ui">
        <ol class="flsteps">
          <li class="flstep is-active" id="fl-s1">
            <span class="flstep__n">01</span>
            <div>
              <h3>Выберите модель модуля</h3>
              <select id="fl-board" class="sel"><option value="">Загружаю список…</option></select>
              <p class="flstep__hint" id="fl-boardinfo"></p>
            </div>
          </li>
          <li class="flstep" id="fl-s2">
            <span class="flstep__n">02</span>
            <div>
              <h3>Подключите плату кабелем</h3>
              <p class="flstep__hint">Кабель должен быть с передачей данных: шнур «только зарядка» плату не покажет.</p>
              <button class="btn btn--primary" id="fl-connect" data-track="flash_connect">Подключить плату</button>
              <span class="chip" id="fl-status">не подключено</span>
            </div>
          </li>
          <li class="flstep" id="fl-s3">
            <span class="flstep__n">03</span>
            <div>
              <h3>Прошейте</h3>
              <label class="chk"><input type="checkbox" id="fl-erase"> Стереть всю память (сбросит настройки и ключи)</label>
              <button class="btn btn--primary" id="fl-run" disabled data-track="flash_start">Прошить</button>
              <div class="bar" id="fl-barwrap" hidden><div class="bar__f" id="fl-bar"></div><span id="fl-pct">0%</span></div>
            </div>
          </li>
        </ol>

        <div class="term" id="fl-term" aria-live="polite"><div class="term__l">// журнал прошивки</div></div>

        <div class="note" id="fl-done" hidden>
          <b>Готово.</b>
          <p><?= e(setting('flash_done_text',
                'Отключите плату от кабеля и подайте питание. На экране появится заставка ЭФИРНЕТ. '
              . 'Дальше поставьте приложение и подключитесь к плате по Bluetooth.')) ?></p>
        </div>
      </div>
    </div>

  </div>
</section>

<script type="module" src="/assets/js/flash.js"></script>
<?php layout_footer();
