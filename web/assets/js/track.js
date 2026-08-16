/* ЭФИРНЕТ — свой счётчик. Внешних трекеров на сайте нет.
   IP на сервер попадает только в виде хеша с суточной солью. */
(function () {
  let visitId = 0;
  const q = [];

  function post(body, beacon) {
    const json = JSON.stringify(body);
    if (beacon && navigator.sendBeacon) {
      navigator.sendBeacon('/api/track.php', new Blob([json], { type: 'application/json' }));
      return Promise.resolve(null);
    }
    return fetch('/api/track.php', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: json, keepalive: true, credentials: 'same-origin'
    }).then((r) => (r.status === 204 ? null : r.json())).catch(() => null);
  }

  window.efnTrack = function (type, target, value) {
    if (!visitId) { q.push([type, target, value]); return; }
    post({ t: 'ev', v: visitId, type: type, target: target || '', value: String(value ?? '') }, true);
  };

  const u = new URLSearchParams(location.search);
  post({
    t: 'pv', path: location.pathname + location.search, ref: document.referrer,
    utm_source: u.get('utm_source') || '', utm_medium: u.get('utm_medium') || '',
    utm_campaign: u.get('utm_campaign') || '', sw: window.screen ? screen.width : 0
  }).then((r) => {
    visitId = (r && r.v) || 0;
    while (q.length) { const a = q.shift(); window.efnTrack(a[0], a[1], a[2]); }
  });

  // Клики по важным элементам
  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-track]');
    if (el) window.efnTrack('click', el.dataset.track, el.textContent.trim().slice(0, 60));
  });

  // Глубина скролла — отправляем один раз на каждый рубеж
  const marks = [25, 50, 75, 100], hit = new Set();
  addEventListener('scroll', () => {
    const doc = document.documentElement;
    const p = Math.round((scrollY + innerHeight) / doc.scrollHeight * 100);
    for (const m of marks) if (p >= m && !hit.has(m)) { hit.add(m); window.efnTrack('scroll', String(m), ''); }
  }, { passive: true });

  // Время на странице отправляем при уходе: visibilitychange надёжнее unload на мобильных
  const t0 = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && visitId) {
      post({ t: 'ev', v: visitId, type: 'dwell', target: '', value: String(Math.round((Date.now() - t0) / 1000)) }, true);
    }
  });
})();
