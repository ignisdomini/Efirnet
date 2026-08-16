/* ЭФИРНЕТ — живой граф сети в шапке.
   Показывает саму идею mesh: узлы слышат соседей, пакет идёт по цепочке хопов.
   Не украшение — это единственная картинка, объясняющая, почему сеть работает без вышек. */
(function () {
  const cv = document.getElementById('mesh');
  if (!cv) return;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ctx = cv.getContext('2d');
  const ACC = '#FFC400', ACC2 = '#FF2B12';

  let W = 0, H = 0, dpr = 1, nodes = [], packets = [], raf = 0, visible = true, t = 0;

  const LINK_DIST = () => Math.min(W, H) * 0.28;

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = cv.clientWidth; H = cv.clientHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    build();
  }

  function build() {
    const count = Math.max(8, Math.min(22, Math.round(W * H / 46000)));
    nodes = [];
    for (let i = 0; i < count; i++) {
      nodes.push({
        x: Math.random() * W, y: Math.random() * H,
        vx: (Math.random() - 0.5) * 0.12, vy: (Math.random() - 0.5) * 0.12,
        r: 2 + Math.random() * 2, phase: Math.random() * Math.PI * 2
      });
    }
    packets = [];
  }

  function neighbors(i) {
    const out = [], d = LINK_DIST();
    for (let j = 0; j < nodes.length; j++) {
      if (j === i) continue;
      const dx = nodes[i].x - nodes[j].x, dy = nodes[i].y - nodes[j].y;
      if (Math.hypot(dx, dy) < d) out.push(j);
    }
    return out;
  }

  /* Пакет живёт хопами: дошёл до узла — узел передаёт его дальше соседям,
     пока не кончится TTL. Ровно так же работает настоящая прошивка. */
  function emit(from, ttl) {
    const ns = neighbors(from);
    if (!ns.length) return;
    for (const to of ns.slice(0, 3)) {
      packets.push({ from, to, p: 0, ttl, speed: 0.012 + Math.random() * 0.01 });
    }
  }

  function step() {
    t++;
    ctx.clearRect(0, 0, W, H);

    for (const n of nodes) {
      n.x += n.vx; n.y += n.vy;
      if (n.x < 0 || n.x > W) n.vx *= -1;
      if (n.y < 0 || n.y > H) n.vy *= -1;
    }

    // рёбра: чем ближе узлы, тем ярче «слышимость»
    const d = LINK_DIST();
    ctx.lineWidth = 1;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const dist = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y);
        if (dist > d) continue;
        ctx.strokeStyle = `rgba(255,196,0,${(1 - dist / d) * 0.20})`;
        ctx.beginPath();
        ctx.moveTo(nodes[i].x, nodes[i].y);
        ctx.lineTo(nodes[j].x, nodes[j].y);
        ctx.stroke();
      }
    }

    // пакеты
    for (let k = packets.length - 1; k >= 0; k--) {
      const pk = packets[k];
      const a = nodes[pk.from], b = nodes[pk.to];
      if (!a || !b) { packets.splice(k, 1); continue; }
      pk.p += pk.speed;
      const x = a.x + (b.x - a.x) * pk.p, y = a.y + (b.y - a.y) * pk.p;

      ctx.beginPath();
      ctx.arc(x, y, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = pk.ttl > 1 ? ACC : ACC2;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.fillStyle = pk.ttl > 1 ? 'rgba(255,196,0,.12)' : 'rgba(255,43,18,.14)';
      ctx.fill();

      if (pk.p >= 1) {
        packets.splice(k, 1);
        if (pk.ttl > 1 && packets.length < 90) emit(pk.to, pk.ttl - 1);
      }
    }

    // узлы
    for (const n of nodes) {
      const pulse = 1 + Math.sin(t / 40 + n.phase) * 0.25;
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r * pulse, 0, Math.PI * 2);
      ctx.fillStyle = ACC;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r * 4 * pulse, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,196,0,.06)';
      ctx.fill();
    }

    if (t % 150 === 0 && nodes.length) emit((Math.random() * nodes.length) | 0, 3);

    raf = requestAnimationFrame(step);
  }

  function start() { if (!raf) raf = requestAnimationFrame(step); }
  function stop()  { cancelAnimationFrame(raf); raf = 0; }

  // Клик по герою — отправить пакет из ближайшего узла: связь идеи и действия.
  cv.addEventListener('click', (ev) => {
    const r = cv.getBoundingClientRect();
    const mx = ev.clientX - r.left, my = ev.clientY - r.top;
    let best = 0, bd = 1e9;
    nodes.forEach((n, i) => { const dd = Math.hypot(n.x - mx, n.y - my); if (dd < bd) { bd = dd; best = i; } });
    emit(best, 3);
  });

  window.addEventListener('resize', resize, { passive: true });
  resize();

  if (reduced) { step(); stop(); return; }   // один кадр статикой и стоп

  // Вне вьюпорта анимация не крутится: незачем греть батарею ноутбука.
  new IntersectionObserver((es) => {
    visible = es[0].isIntersecting;
    visible ? start() : stop();
  }, { threshold: 0.01 }).observe(cv);

  document.addEventListener('visibilitychange', () => {
    document.hidden ? stop() : (visible && start());
  });
  start();
})();
