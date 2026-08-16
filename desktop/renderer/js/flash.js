// ЭФИРНЕТ — прошивка платы прямо из приложения.
//
// Тот же esptool-js, что на сайте, только образы берутся не по сети, а из
// каталога fw рядом с приложением: настольная версия должна работать и там,
// где интернета нет вовсе — ровно в тех условиях, ради которых сеть и делалась.

import { ESPLoader, Transport } from '../vendor/esptool-js.js';

const $ = (id) => document.getElementById(id);
let builds = [];
let link = null;

function log(msg, err) {
  const box = $('fwLog');
  const d = document.createElement('div');
  if (err) d.className = 'err';
  d.textContent = String(msg);
  box.appendChild(d);
  box.scrollTop = box.scrollHeight;
}

// esptool-js ждёт объект-терминал ровно с этими тремя методами.
const terminal = {
  clean() { $('fwLog').innerHTML = ''; },
  writeLine(data) { log(data); },
  write(data) { log(data); },
};

function chip(text, cls) {
  const el = $('fwChip');
  el.textContent = text;
  el.className = 'chip' + (cls ? ' ' + cls : '');
}

function showInfo() {
  const b = builds[+$('fwBoard').value];
  if (!b) return;
  $('fwInfo').textContent = [b.chip, b.band, b.display, b.notes].filter(Boolean).join(' · ');
}

export async function initFlash(moduleLink) {
  link = moduleLink;
  const sel = $('fwBoard');

  // Мост в главный процесс есть только внутри Electron. При открытии этих же
  // файлов в обычном браузере (так удобно проверять вёрстку) прошивка просто
  // недоступна, но остальное окно должно работать, а не падать на старте.
  if (!window.efir) {
    sel.innerHTML = '<option>Прошивка доступна только в приложении</option>';
    $('btnFlash').disabled = true;
    return;
  }
  builds = await window.efir.firmwareList();

  sel.innerHTML = '';
  if (!builds.length) {
    sel.innerHTML = '<option>Образы не найдены — каталог fw пуст</option>';
    $('btnFlash').disabled = true;
    return;
  }
  builds.forEach((b, i) => {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = b.name + (b.version ? ' — v' + b.version : '');
    sel.appendChild(o);
  });
  sel.onchange = showInfo;
  showInfo();

  $('btnFlash').onclick = run;
}

async function run() {
  const b = builds[+$('fwBoard').value];
  if (!b) return;

  // Порт один: пока приложение слушает модуль, загрузчик его не откроет.
  // Рвём связь сами, иначе человек получит невнятное «порт занят».
  if (link && link.connected) {
    log('Отключаю модуль от приложения: порт нужен загрузчику, а он один.');
    log('После прошивки связь придётся включить заново — кнопкой «Подключить модуль» вверху.');
    await link.disconnect();
  }

  $('btnFlash').disabled = true;
  $('fwBar').style.width = '0%';
  $('fwPct').textContent = '0%';
  let transport = null;

  try {
    chip('выбор порта…');
    const device = await navigator.serial.requestPort();
    transport = new Transport(device, true);

    const loader = new ESPLoader({ transport, baudrate: 921600, romBaudrate: 115200, terminal });
    chip('определяю чип…');
    const found = await loader.main();
    chip(found, 'ok');
    log('Плата на связи: ' + found);

    log(`Читаю образы (${b.parts.length} шт.)…`);
    const fileArray = [];
    for (const p of b.parts) {
      const buf = new Uint8Array(await window.efir.firmwareFile(b.id, p.path));
      // esptool-js принимает содержимое как бинарную строку, а не как массив байтов.
      let s = '';
      for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
      fileArray.push({ data: s, address: p.offset });
      log(`  ${p.path} → 0x${p.offset.toString(16)} (${Math.round(buf.length / 1024)} КБ)`);
    }

    log('Пишу во флеш. Не отключайте кабель.');
    const total = fileArray.reduce((a, f) => a + f.data.length, 0);
    await loader.writeFlash({
      fileArray,
      flashSize: 'keep',
      eraseAll: $('fwErase').checked,
      compress: true,
      reportProgress: (idx, written) => {
        // Прогресс считаем по всем частям сразу: иначе полоса дёргается от файла к файлу.
        const done = fileArray.slice(0, idx).reduce((a, f) => a + f.data.length, 0) + written;
        const pct = Math.min(100, Math.round(done / total * 100));
        $('fwBar').style.width = pct + '%';
        $('fwPct').textContent = pct + '%';
      },
    });

    await loader.after();          // аппаратный сброс — плата стартует сама
    $('fwBar').style.width = '100%';
    $('fwPct').textContent = '100%';
    chip('готово', 'ok');
    log('Готово. Плата перезапущена.');
    log('Теперь нажмите «Подключить модуль» на верхней панели и выберите тот же порт.');
  } catch (e) {
    const msg = (e && e.message) ? e.message : String(e);
    if (/No port selected/i.test(msg)) {
      chip('отменено');
    } else {
      chip('ошибка', 'err');
      log('Ошибка прошивки: ' + msg, true);
      log('Чаще всего помогает: другой USB-кабель (нужен с передачей данных), другой порт, ' +
          'зажать кнопку BOOT при подключении.', true);
    }
  } finally {
    $('btnFlash').disabled = false;
    try { if (transport) await transport.disconnect(); } catch (e) { /* порт мог закрыться сам */ }
  }
}
