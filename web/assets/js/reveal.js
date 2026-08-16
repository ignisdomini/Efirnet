/* ЭФИРНЕТ — появление блоков при скролле, счётчики и учёт досмотренных блоков. */
(function () {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const seen = new Set();

  /* Счётчик: числа «доезжают» до значения. Работает только если значение действительно
     число — «до 20+ км» и подобное показываем как есть, без анимации. */
  function animateCount(el) {
    const raw = (el.dataset.count || '').trim();
    const num = parseFloat(raw.replace(/\s/g, '').replace(',', '.'));
    if (!isFinite(num) || reduced || !/^[\d\s.,]+$/.test(raw)) return;
    const dur = 900, t0 = performance.now();
    const dec = (raw.split(/[.,]/)[1] || '').length;
    (function tick(now) {
      const k = Math.min(1, (now - t0) / dur);
      const v = num * (1 - Math.pow(1 - k, 3));
      el.textContent = dec ? v.toFixed(dec) : Math.round(v).toString();
      if (k < 1) requestAnimationFrame(tick);
    })(t0);
  }

  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      const el = en.target;
      el.classList.add('is-in');
      el.querySelectorAll('[data-count]').forEach(animateCount);

      // Какие блоки реально досмотрели — это и есть полезная часть статистики,
      // в отличие от голого числа просмотров страницы.
      const id = el.dataset.block;
      if (id && !seen.has(id)) {
        seen.add(id);
        window.efnTrack && window.efnTrack('block_view', el.dataset.blockType || '', id);
      }
      io.unobserve(el);
    }
  }, { threshold: 0.18, rootMargin: '0px 0px -8% 0px' });

  document.querySelectorAll('.reveal').forEach((el) => io.observe(el));

  // Мобильное меню
  const burger = document.querySelector('.burger');
  if (burger) burger.addEventListener('click', () => {
    const nav = document.querySelector('.nav');
    if (!nav) return;
    const open = nav.style.display === 'flex';
    nav.style.display = open ? '' : 'flex';
    burger.setAttribute('aria-expanded', String(!open));
  });
})();
