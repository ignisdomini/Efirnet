<?php
// ЭФИРНЕТ — рендер блоков. Шаблон умеет только отрисовать блок известного типа;
// весь текст приходит из БД и правится в админке.
declare(strict_types=1);
require_once __DIR__ . '/cms.php';

function renderBlock(array $b): void {
    $d  = $b['data'];
    $fn = 'block_' . preg_replace('/[^a-z_]/', '', (string)$b['type']);
    if (!function_exists($fn)) return;
    // Якорь секции. Без него ссылки вида «/#features» и кнопки «Как это работает»
    // никуда не ведут: браузеру не за что зацепиться, и нажатие выглядит
    // неработающей кнопкой. Имя берём из поля anchor, если его задали в админке,
    // иначе — из типа блока, и только для ПЕРВОГО блока такого типа на странице:
    // два одинаковых id на одной странице сделали бы переход непредсказуемым.
    static $seen = [];
    $anchor = trim((string)($d['anchor'] ?? ''));
    if ($anchor === '' && !isset($seen[$b['type']])) $anchor = (string)$b['type'];
    $seen[$b['type']] = true;
    $idAttr = preg_match('/^[a-z0-9\-]{1,32}$/', $anchor) ? ' id="' . e($anchor) . '"' : '';

    // data-block — чтобы аналитика считала, какие блоки реально досмотрели
    echo '<section' . $idAttr . ' class="blk blk-' . e($b['type']) . ' reveal" data-block="' . (int)$b['id']
       . '" data-block-type="' . e($b['type']) . '">';
    $fn($d);
    echo '</section>';
}

function block_hero(array $d): void { ?>
  <div class="hero">
    <?php if (!empty($d['mesh'])): ?>
      <canvas id="mesh" class="hero__canvas" aria-hidden="true"></canvas>
    <?php endif; ?>
    <div class="hero__inner wrap">
      <div class="hero__tag"><?= e($d['tag'] ?? '') ?></div>
      <h1 class="hero__title"><?= e($d['title'] ?? '') ?></h1>
      <p class="hero__sub"><?= nl2br(e($d['subtitle'] ?? '')) ?></p>
      <div class="hero__cta">
        <?php if (!empty($d['btn1_text'])): ?>
          <a class="btn btn--primary" href="<?= e($d['btn1_url'] ?? '#') ?>"><?= e($d['btn1_text']) ?></a>
        <?php endif; ?>
        <?php if (!empty($d['btn2_text'])): ?>
          <a class="btn btn--ghost" href="<?= e($d['btn2_url'] ?? '#') ?>"><?= e($d['btn2_text']) ?></a>
        <?php endif; ?>
      </div>
      <?php if (!empty($d['stats'])): ?>
        <div class="hero__stats">
          <?php foreach ($d['stats'] as $s):
              $val = !empty($s['metric']) ? (liveMetric($s['metric']) ?? ($s['value'] ?? '—')) : ($s['value'] ?? ''); ?>
            <div class="stat">
              <span class="stat__v" data-count="<?= e((string)$val) ?>"><?= e((string)$val) ?></span>
              <span class="stat__k"><?= e($s['label'] ?? '') ?></span>
            </div>
          <?php endforeach; ?>
        </div>
      <?php endif; ?>
    </div>
    <div class="hero__scroll" aria-hidden="true"></div>
  </div>
<?php }

function block_text(array $d): void { ?>
  <div class="wrap wrap--narrow">
    <?php if (!empty($d['kicker'])): ?><div class="kicker"><?= e($d['kicker']) ?></div><?php endif; ?>
    <?php if (!empty($d['title'])): ?><h2 class="h2"><?= e($d['title']) ?></h2><?php endif; ?>
    <div class="prose"><?= $d['html'] ?? '' /* только из админки, редактирует доверенный автор */ ?></div>
  </div>
<?php }

function block_features(array $d): void { ?>
  <div class="wrap">
    <?php if (!empty($d['title'])): ?><h2 class="h2"><?= e($d['title']) ?></h2><?php endif; ?>
    <?php if (!empty($d['lead'])): ?><p class="lead"><?= e($d['lead']) ?></p><?php endif; ?>
    <div class="grid grid--3">
      <?php foreach (($d['items'] ?? []) as $i): ?>
        <article class="card">
          <div class="card__icon"><?= e($i['icon'] ?? '') ?></div>
          <h3 class="card__t"><?= e($i['title'] ?? '') ?></h3>
          <p class="card__d"><?= e($i['text'] ?? '') ?></p>
        </article>
      <?php endforeach; ?>
    </div>
  </div>
<?php }

function block_scenarios(array $d): void { ?>
  <div class="wrap">
    <?php if (!empty($d['title'])): ?><h2 class="h2"><?= e($d['title']) ?></h2><?php endif; ?>
    <?php if (!empty($d['lead'])): ?><p class="lead"><?= e($d['lead']) ?></p><?php endif; ?>
    <div class="grid grid--2">
      <?php foreach (($d['items'] ?? []) as $i): ?>
        <article class="scn">
          <div class="scn__icon"><?= e($i['icon'] ?? '') ?></div>
          <h3 class="scn__t"><?= e($i['title'] ?? '') ?></h3>
          <p class="scn__p"><?= e($i['problem'] ?? '') ?></p>
          <p class="scn__s"><span>Что делает ЭФИРНЕТ:</span> <?= e($i['solution'] ?? '') ?></p>
        </article>
      <?php endforeach; ?>
    </div>
  </div>
<?php }

function block_steps(array $d): void { ?>
  <div class="wrap wrap--narrow">
    <?php if (!empty($d['title'])): ?><h2 class="h2"><?= e($d['title']) ?></h2><?php endif; ?>
    <ol class="steps">
      <?php foreach (($d['items'] ?? []) as $n => $i): ?>
        <li class="step">
          <span class="step__n"><?= str_pad((string)($n + 1), 2, '0', STR_PAD_LEFT) ?></span>
          <div>
            <h3 class="step__t"><?= e($i['title'] ?? '') ?></h3>
            <p class="step__d"><?= e($i['text'] ?? '') ?></p>
          </div>
        </li>
      <?php endforeach; ?>
    </ol>
  </div>
<?php }

function block_numbers(array $d): void { ?>
  <div class="wrap">
    <?php if (!empty($d['title'])): ?><h2 class="h2"><?= e($d['title']) ?></h2><?php endif; ?>
    <div class="nums">
      <?php foreach (($d['items'] ?? []) as $i):
          $val = !empty($i['metric']) ? (liveMetric($i['metric']) ?? ($i['value'] ?? '—')) : ($i['value'] ?? ''); ?>
        <div class="num">
          <div class="num__v" data-count="<?= e((string)$val) ?>"><?= e((string)$val) ?></div>
          <div class="num__k"><?= e($i['label'] ?? '') ?></div>
        </div>
      <?php endforeach; ?>
    </div>
  </div>
<?php }

function block_specs(array $d): void { ?>
  <div class="wrap wrap--narrow">
    <?php if (!empty($d['title'])): ?><h2 class="h2"><?= e($d['title']) ?></h2><?php endif; ?>
    <table class="specs">
      <tbody>
        <?php foreach (($d['rows'] ?? []) as $r): ?>
          <tr><th><?= e($r['k'] ?? '') ?></th><td><?= e($r['v'] ?? '') ?></td></tr>
        <?php endforeach; ?>
      </tbody>
    </table>
  </div>
<?php }

function block_faq(array $d): void { ?>
  <div class="wrap wrap--narrow">
    <?php if (!empty($d['title'])): ?><h2 class="h2"><?= e($d['title']) ?></h2><?php endif; ?>
    <div class="faq">
      <?php foreach (($d['items'] ?? []) as $i): ?>
        <details class="faq__i">
          <summary><?= e($i['q'] ?? '') ?></summary>
          <div class="faq__a"><?= nl2br(e($i['a'] ?? '')) ?></div>
        </details>
      <?php endforeach; ?>
    </div>
  </div>
<?php }

function block_gallery(array $d): void { ?>
  <div class="wrap">
    <?php if (!empty($d['title'])): ?><h2 class="h2"><?= e($d['title']) ?></h2><?php endif; ?>
    <div class="grid grid--3">
      <?php foreach (($d['items'] ?? []) as $i): ?>
        <figure class="ph">
          <img src="<?= e($i['src'] ?? '') ?>" alt="<?= e($i['alt'] ?? '') ?>" loading="lazy">
          <figcaption><?= e($i['caption'] ?? '') ?></figcaption>
        </figure>
      <?php endforeach; ?>
    </div>
  </div>
<?php }

function block_cta(array $d): void { ?>
  <div class="wrap">
    <div class="cta">
      <h2 class="cta__t"><?= e($d['title'] ?? '') ?></h2>
      <p class="cta__d"><?= e($d['text'] ?? '') ?></p>
      <div class="cta__btns">
        <?php foreach (($d['buttons'] ?? []) as $n => $b): ?>
          <a class="btn <?= $n === 0 ? 'btn--primary' : 'btn--ghost' ?>"
             href="<?= e($b['url'] ?? '#') ?>" data-track="cta"><?= e($b['text'] ?? '') ?></a>
        <?php endforeach; ?>
      </div>
    </div>
  </div>
<?php }

/** Симулятор дальности: считает в браузере, данные для расчёта задаются в админке. */
function block_rangesim(array $d): void { ?>
  <div class="wrap wrap--narrow">
    <h2 class="h2"><?= e($d['title'] ?? 'Сколько добьёт') ?></h2>
    <p class="lead"><?= e($d['lead'] ?? '') ?></p>
    <div class="sim" id="rangeSim">
      <label class="sim__row">
        <span>Местность</span>
        <select id="simEnv">
          <option value="0.35">Плотная городская застройка</option>
          <option value="0.6">Пригород, посёлок</option>
          <option value="1" selected>Открытая местность</option>
          <option value="1.6">Прямая видимость, с возвышенности</option>
        </select>
      </label>
      <label class="sim__row"><span>Высота антенны, м</span>
        <input type="range" id="simH" min="1" max="30" value="2"><output id="simHv">2</output>
      </label>
      <label class="sim__row"><span>Скорость (SF)</span>
        <input type="range" id="simSF" min="7" max="12" value="9"><output id="simSFv">9</output>
      </label>
      <label class="sim__row"><span>Ретрансляций</span>
        <input type="range" id="simHops" min="0" max="4" value="0"><output id="simHopsv">0</output>
      </label>
      <div class="sim__out">
        <div><span id="simRange">—</span><small>дальность</small></div>
        <div><span id="simAir">—</span><small>время в эфире, 60 Б</small></div>
        <div><span id="simRate">—</span><small>сообщений в час (10% скважность)</small></div>
      </div>
      <p class="sim__note"><?= e($d['note'] ?? 'Оценка, а не гарантия: реальную дальность определяют рельеф, антенна и помехи.') ?></p>
    </div>
  </div>
<?php }

function block_html(array $d): void {
    echo '<div class="wrap">' . ($d['html'] ?? '') . '</div>';
}
