/* ЭФИРНЕТ — заливка прошивки в плату прямо из браузера.
   Web Serial + esptool-js (вендорится локально, без CDN).

   Ограничения браузеров, о которых пользователю сказано честно на странице:
   Web Serial есть только в Chromium (Chrome/Edge/Opera), только на десктопе
   и только в защищённом контексте (HTTPS или localhost). */
import { ESPLoader, Transport } from '/assets/vendor/esptool-js.js';

const $ = (id) => document.getElementById(id);
const ui = {
  board: $('fl-board'), info: $('fl-boardinfo'), connect: $('fl-connect'), run: $('fl-run'),
  status: $('fl-status'), bar: $('fl-bar'), barWrap: $('fl-barwrap'), pct: $('fl-pct'),
  term: $('fl-term'), erase: $('fl-erase'), done: $('fl-done'),
  s1: $('fl-s1'), s2: $('fl-s2'), s3: $('fl-s3'),
};

let builds = [], transport = null, loader = null, chip = '';

function log(msg, isErr) {
  const d = document.createElement('div');
  d.className = 'term__l' + (isErr ? ' err' : '');
  d.textContent = msg;
  ui.term.appendChild(d);
  ui.term.scrollTop = ui.term.scrollHeight;
}

// esptool-js ждёт объект-терминал с этими тремя методами.
const terminal = {
  clean() { ui.term.innerHTML = ''; },
  writeLine(data) { log(String(data)); },
  write(data) { log(String(data)); },
};

function setStep(el, state) {
  [ui.s1, ui.s2, ui.s3].forEach((s) => s.classList.remove('is-active'));
  el.classList.add('is-active');
}

function unsupported() {
  $('fl-unsupported').hidden = false;
  $('fl-ui').hidden = true;
  window.efnTrack && window.efnTrack('flash_unsupported', navigator.userAgent.slice(0, 80), '');
}

if (!('serial' in navigator)) {
  unsupported();
} else if (!window.isSecureContext) {
  // Не редкость при первой заливке сайта на хостинг без сертификата.
  unsupported();
  log('Страница открыта не по HTTPS — браузер запрещает доступ к USB.', true);
}

// ---------------------------------------------------------------- список плат
fetch('/api/firmware.php')
  .then((r) => r.json())
  .then((j) => {
    builds = j.builds || [];
    ui.board.innerHTML = '';
    if (!builds.length) {
      ui.board.innerHTML = '<option value="">Прошивки ещё не загружены</option>';
      return;
    }
    builds.forEach((b, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = b.name + (b.version ? ' — v' + b.version : '');
      ui.board.appendChild(o);
    });
    showInfo();
  })
  .catch(() => { ui.board.innerHTML = '<option value="">Не удалось получить список</option>'; });

function showInfo() {
  const b = builds[+ui.board.value];
  if (!b) return;
  ui.info.textContent = [b.chip, b.band, b.display, b.notes].filter(Boolean).join(' · ');
}
ui.board.addEventListener('change', showInfo);

// ------------------------------------------------------------------ подключение
ui.connect.addEventListener('click', async () => {
  try {
    // requestPort() обязан вызываться из обработчика клика — иначе браузер его отклонит.
    const device = await navigator.serial.requestPort();
    transport = new Transport(device, true);

    loader = new ESPLoader({ transport, baudrate: 921600, romBaudrate: 115200, terminal });
    ui.status.textContent = 'определяю чип…';
    chip = await loader.main();

    ui.status.textContent = chip;
    ui.status.className = 'chip ok';
    ui.run.disabled = false;
    ui.s2.classList.add('is-done');
    setStep(ui.s3);
    log('Плата на связи: ' + chip);
    window.efnTrack && window.efnTrack('flash_connected', chip, '');
  } catch (err) {
    ui.status.textContent = 'ошибка';
    ui.status.className = 'chip err';
    log('Не удалось подключиться: ' + (err && err.message ? err.message : err), true);
    log('Проверьте кабель (нужен с передачей данных) и закройте другие программы, занявшие порт.', true);
    window.efnTrack && window.efnTrack('flash_error', 'connect', String(err && err.message || err).slice(0, 120));
  }
});

// ------------------------------------------------------------------- прошивка
async function fetchPart(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error('не скачался ' + url);
  const buf = new Uint8Array(await r.arrayBuffer());
  // esptool-js принимает содержимое как бинарную строку, а не как байтовый массив.
  let s = '';
  for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
  return s;
}

ui.run.addEventListener('click', async () => {
  const b = builds[+ui.board.value];
  if (!b || !loader) return;

  ui.run.disabled = true;
  ui.connect.disabled = true;
  ui.barWrap.hidden = false;
  ui.done.hidden = true;

  try {
    log('Скачиваю образы (' + b.parts.length + ' шт.)…');
    const fileArray = [];
    for (const p of b.parts) {
      fileArray.push({ data: await fetchPart(p.path), address: p.offset });
      log('  ' + p.path + ' → 0x' + p.offset.toString(16));
    }

    log('Пишу во флеш. Не отключайте кабель.');
    await loader.writeFlash({
      fileArray,
      flashSize: 'keep',
      eraseAll: ui.erase.checked,
      compress: true,
      reportProgress: (idx, written, total) => {
        // Прогресс по всем частям сразу: иначе полоса дёргается от файла к файлу.
        const done = fileArray.slice(0, idx).reduce((a, f) => a + f.data.length, 0) + written;
        const all = fileArray.reduce((a, f) => a + f.data.length, 0);
        const pct = Math.min(100, Math.round(done / all * 100));
        ui.bar.style.width = pct + '%';
        ui.pct.textContent = pct + '%';
      },
    });

    await loader.after();          // аппаратный сброс — плата стартует сама
    ui.bar.style.width = '100%';
    ui.pct.textContent = '100%';
    ui.s3.classList.add('is-done');
    ui.done.hidden = false;
    log('Готово. Плата перезапущена.');
    window.efnTrack && window.efnTrack('flash_ok', b.env, b.version || '');
  } catch (err) {
    log('Ошибка прошивки: ' + (err && err.message ? err.message : err), true);
    log('Чаще всего помогает: другой USB-кабель, другой порт, снизить скорость, зажать BOOT при подключении.', true);
    window.efnTrack && window.efnTrack('flash_error', 'write', String(err && err.message || err).slice(0, 120));
  } finally {
    ui.run.disabled = false;
    ui.connect.disabled = false;
    try { await transport.disconnect(); } catch (e) { /* порт мог закрыться сам */ }
  }
});
