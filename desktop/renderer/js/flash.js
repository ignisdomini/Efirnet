// ЭФИРНЕТ — прошивка платы прямо из приложения.
//
// Тот же esptool-js, что на сайте, только образы берутся не по сети, а из
// каталога fw рядом с приложением: настольная версия должна работать и там,
// где интернета нет вовсе — ровно в тех условиях, ради которых сеть и делалась.

import { ESPLoader, Transport } from '../vendor/esptool-js.js';
import { foreign, NETWORKS as NET_INFO } from './foreign.js';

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

const NETWORKS = {
  efirnet:    { title: 'ЭФИРНЕТ',    hint: '' },
  meshtastic: { title: 'Meshtastic', hint: 'чужая сеть · GPL-3.0 · meshtastic.org' },
  meshcore:   { title: 'MeshCore',   hint: 'чужая сеть · MIT · github.com/meshcore-dev' },
};

function showInfo() {
  const b = builds[+$('fwBoard').value];
  if (!b) return;
  const net = NETWORKS[b.network] || NETWORKS.efirnet;
  const line = [b.chip, b.band, b.display, b.notes, b.note].filter(Boolean).join(' · ');

  const warn = $('fwWarn');
  if (b.network && b.network !== 'efirnet') {
    // Смена сети, а не обновление. И вместе с этим — про стирание, потому что
    // без него плата приходит в состояние, которое человек не свяжет с прошивкой.
    //
    // Образ занимает первые два мегабайта: загрузчик, разделы и приложение.
    // Разделы ДАННЫХ — nvs и spiffs — он не трогает, и там остаётся файловая
    // система прежней прошивки с другой разметкой. Новая прошивка её не понимает
    // и не может сохранить свои настройки: они читаются как значения по
    // умолчанию, правка молча не применяется, плата не перезагружается. Со
    // стороны это выглядит как неисправность приложения, а не как остаток
    // чужих данных в памяти.
    warn.style.display = '';
    warn.innerHTML =
      '<b>Плата уйдёт в сеть ' + net.title + '.</b> Узел перестанет слышать наши ' +
      'каналы и тревогу и не будет переносить чужие сообщения. Вернуть можно ' +
      'только обратной прошивкой.<br><br>' +
      '<b>Стирание памяти включено намеренно.</b> Образ пишет только загрузчик, ' +
      'разделы и приложение; данные прежней прошивки в памяти остаются, и новая ' +
      'сеть не сможет сохранить свои настройки поверх них — правка будет молча ' +
      'пропадать. Снимайте эту отметку, только если ставите ту же сеть заново и ' +
      'хотите сохранить имя узла и ключи каналов.<br>' +
      '<span class="dim">' + net.hint + ' · версия ' + (b.version || '?') +
      (b.upstream ? ' · ' + b.upstream : '') + '</span>';
    // Ставим отметку сами: цена ошибки здесь несимметрична. Лишнее стирание
    // стоит переввода имени узла, а нестёртые остатки — суток поисков причины,
    // почему настройки не сохраняются.
    $('fwErase').checked = true;
  } else {
    warn.style.display = 'none';
  }
  $('fwInfo').textContent = line;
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
  // Группируем по сетям: свои сверху, чужие ниже отдельными разделами.
  // Плоский список из тридцати строк, где вперемешку три сети, читается плохо,
  // а ошибиться сетью при прошивке — дорого.
  let group = null;
  builds.forEach((b, i) => {
    const net = b.network || 'efirnet';
    if (net !== group) {
      group = net;
      const g = document.createElement('optgroup');
      g.label = (NETWORKS[net] || NETWORKS.efirnet).title;
      g.id = 'grp-' + net;
      sel.appendChild(g);
    }
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = b.name.replace(/^(Meshtastic|MeshCore) · /, '') +
                    (b.version ? ' — v' + b.version : '');
    sel.lastChild.appendChild(o);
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
    log('После прошивки связь придётся включить заново — кнопкой «Подключить устройство» вверху.');
    await link.disconnect();
  }
  // То же и для устройства чужой сети: порт занимает оно, а не наша прошивка.
  if (foreign.active()) {
    const n = NET_INFO[foreign.network()];
    log('Отключаю устройство сети ' + (n ? n.title : '') + ': порт нужен загрузчику.');
    await foreign.disconnect();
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
      const buf = new Uint8Array(await window.efir.firmwareFile(b.id, p.path, b.dir));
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

    $('fwBar').style.width = '100%';
    $('fwPct').textContent = '100%';

    // Сброс делаем сами и по шагам, а не одной командой библиотеки.
    //
    // Плата вошла в загрузчик потому, что GPIO0 был прижат к земле линией DTR.
    // Дёрнуть один только EN мало: если DTR всё ещё прижат, плата послушно
    // вернётся в загрузчик — и со стороны это выглядит как «прошилось, но не
    // запускается, и подключиться нечем». Поэтому сначала отпускаем GPIO0,
    // и только потом дёргаем EN.
    log('Сбрасываю плату: отпускаю GPIO0, затем дёргаю EN…');
    let сброшено = false;
    try {
      await transport.setDTR(false);
      await sleep(60);
      await transport.setRTS(true);
      await sleep(150);
      await transport.setRTS(false);
      сброшено = true;
    } catch (e) {
      log('Сброс линиями не прошёл: ' + e.message, true);
    }
    if (!сброшено) {
      // Запасной путь — тот, что умеет сама библиотека.
      try { await loader.after(); сброшено = true; } catch (e) { /* и он не всегда есть */ }
    }

    chip('готово', 'ok');
    log(сброшено ? 'Готово. Плата перезапущена.' : 'Готово, но перезапустить плату не удалось.');
    log('Освобождаю порт…');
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
    // Порт освобождаем ДО того, как разрешаем нажимать кнопки. Иначе человек
    // жмёт «Подключить устройство», а порт ещё занят прошивальщиком — и
    // подключение падает без внятной причины.
    try { if (transport) await transport.disconnect(); } catch (e) { /* мог закрыться сам */ }
    transport = null;
    // Плате нужно время подняться, а мосту USB-UART — переподключиться: у плат
    // с собственным USB порт на секунду пропадает и появляется заново.
    await sleep(1500);
    $('btnFlash').disabled = false;
    log('Порт свободен. Нажмите «Подключить устройство» вверху и выберите тот же порт.');
    log('Если плата не подаёт признаков жизни — выньте и вставьте кабель: '
      + 'некоторые платы выходят из загрузчика только так.');
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
