// ЭФИРНЕТ — настольное приложение, окно.
import { Proto, serialize, parse, ctr, channelKey, geoToBytes, geoFromBytes } from './proto.js';
import { ModuleLink } from './link.js';
import { CHANNELS, channelByNumber } from './channels.js';
import { initMap, setNodes, setMe } from './map.js';
import { initFlash } from './flash.js';
import { foreign, askNetwork, renderForeignSettings, NETWORKS } from './foreign.js';

const $ = (id) => document.getElementById(id);
const link = new ModuleLink();

const state = {
  channel: 2,
  msgs: new Map(),        // номер канала -> массив сообщений
  unread: new Map(),
  nodes: new Map(),       // id узла -> { id, name, lat, lon, seen, rssi, snr, batt }
  keys: JSON.parse(localStorage.getItem('efir.keys') || '{}'),
  me: null,               // своя позиция, если браузер её отдал
  msgSeq: Math.floor(Math.random() * 60000),
  // Беседа, выбранная в чужой сети. Номерами каналов её не выразить: у
  // Meshtastic и MeshCore рядом с каналами стоят узлы, а у узла номера нет.
  fchat: null,
};

const dec = new TextDecoder();
const encoder = new TextEncoder();

// ------------------------------------------------------------------ утилиты
const hexId = (id) => (id >>> 0).toString(16).toUpperCase().padStart(8, '0');
const shortId = (id) => hexId(id).slice(-4);
const timeOf = (ts) => new Date(ts).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });

function nodeName(id) {
  const n = state.nodes.get(id >>> 0);
  return n && n.name ? n.name : shortId(id);
}

// ------------------------------------------------------------- список каналов
/** Подпись под названием канала: последнее сообщение, иначе описание канала. */
function lastLineOf(c) {
  const list = state.msgs.get(c.n);
  const last = list && list[list.length - 1];
  if (last) {
    const body = last.text || (last.geo ? 'точка на карте' : '');
    return escapeHtml(last.mine ? `вы: ${body}` : body).slice(0, 90);
  }
  if (c.enc) return state.keys[c.n] ? 'шифрованный · ключ задан' : 'шифрованный · нужен ключ';
  return c.note || 'открытый';
}

function renderChannels() {
  if (foreign.active()) { renderForeignChats(); return; }
  const box = $('chans');
  box.innerHTML = '';
  for (const c of CHANNELS) {
    const unread = state.unread.get(c.n) || 0;
    const el = document.createElement('div');
    // Строку с новым выделяем целиком, а не одной цифрой у края: глаз ищет
    // нужный канал по общему виду строки, а мелкий счётчик легко пропустить.
    el.className = 'chan' + (c.n === state.channel ? ' is-cur' : '')
                 + (c.n === 1 ? ' chan--sos' : '') + (unread ? ' has-new' : '');
    el.innerHTML = `
      <div class="chan__i">${c.icon}</div>
      <div class="chan__b">
        <div class="chan__t">${c.title}</div>
        <div class="chan__d">${lastLineOf(c)}</div>
      </div>
      ${unread ? `<span class="chan__unread">${unread > 99 ? '99+' : unread}</span>`
               : `<span class="chan__n">CH${c.n}</span>`}`;
    el.onclick = () => selectChannel(c.n);
    box.appendChild(el);
  }
}

/**
 * Беседы чужой сети. Каналы и узлы в одном списке — так их показывают и родные
 * приложения этих сетей, и разделять привычное человеку незачем.
 */
function renderForeignChats() {
  const box = $('chans');
  const chats = foreign.chats();
  const info = foreign.info();
  box.innerHTML = '';

  if (!chats.length) {
    box.innerHTML = '<div class="hint" style="padding:14px">'
      + (info && /читаю/.test(info.sub)
        ? 'Читаю каналы и узлы с устройства…'
        : 'Устройство не назвало ни одного канала. Проверьте, настроено ли оно в родном приложении сети.')
      + '</div>';
    return;
  }
  if (!state.fchat || !chats.some((c) => c.id === state.fchat)) state.fchat = chats[0].id;

  for (const c of chats) {
    const unread = state.unread.get(c.id) || 0;
    const el = document.createElement('div');
    el.className = 'chan' + (c.id === state.fchat ? ' is-cur' : '') + (unread ? ' has-new' : '');
    const last = foreign.messagesFor(c.id).slice(-1)[0];
    const sub = last ? escapeHtml((last.mine ? 'вы: ' : '') + last.text).slice(0, 90) : escapeHtml(c.note);
    el.innerHTML = '<div class="chan__i">' + c.icon + '</div>'
      + '<div class="chan__b"><div class="chan__t">' + escapeHtml(c.title) + '</div>'
      + '<div class="chan__d">' + sub + '</div></div>'
      + (unread
        ? '<span class="chan__unread">' + (unread > 99 ? '99+' : unread) + '</span>'
        : '<span class="chan__n">' + escapeHtml(c.tag || '') + '</span>');
    el.onclick = () => selectForeignChat(c.id);
    box.appendChild(el);
  }
}

function selectForeignChat(id) {
  state.fchat = id;
  state.unread.set(id, 0);
  const c = foreign.chats().find((x) => x.id === id);
  $('chatTitle').textContent = c ? c.title : '';
  $('chatSub').textContent = c ? c.note : '';
  renderChannels();
  renderMessages();
}

function selectChannel(n) {
  if (foreign.active()) return;      // в чужой сети беседы выбираются иначе
  state.channel = n;
  state.unread.set(n, 0);
  const c = channelByNumber(n);
  $('chatTitle').textContent = c.title;
  $('chatSub').textContent = c.enc
    ? (state.keys[n] ? 'шифрованный канал · ключ задан' : 'шифрованный канал · ключ не задан')
    : (c.note || 'открытый канал');
  renderChannels();
  renderMessages();
  if (link.connected) {
    // Две команды, а не одна. cfg переключает текущий канал — то, что модуль
    // показывает на своём экране и куда уходит его собственная кнопка тревоги.
    // sub добавляет канал в подписки: без неё модуль не примет адресованное
    // не всем (личные сообщения, группы) и не покажет канал на экране.
    link.sendJson({ cmd: 'cfg', ch: n });
    link.sendJson({ cmd: 'sub', ch: n, on: true });
  }
}

// ------------------------------------------------------------------ сообщения
function pushMessage(ch, m) {
  if (!state.msgs.has(ch)) state.msgs.set(ch, []);
  state.msgs.get(ch).push(m);
  if (ch === state.channel) {
    renderMessages();
    renderChannels();          // подпись «последнее сообщение» меняется и здесь
  } else {
    if (!m.mine) state.unread.set(ch, (state.unread.get(ch) || 0) + 1);
    renderChannels();
  }
}

function renderMessages() {
  if (foreign.active()) { renderForeignMessages(); return; }
  const box = $('msgs');
  const list = state.msgs.get(state.channel) || [];
  box.innerHTML = '';

  if (!list.length) {
    const c = channelByNumber(state.channel);
    box.innerHTML = `<div class="empty">Пока тихо.<br>
      ${c.enc && !state.keys[state.channel]
        ? 'Это шифрованный канал: пока не задан ключ, сообщения не читаются. Ключ вводится в настройках.'
        : 'Напишите первым — сообщение уйдёт в эфир всем, кто в радиусе.'}</div>`;
    return;
  }

  let lastDay = '';
  for (const m of list) {
    const day = new Date(m.ts).toLocaleDateString('ru');
    if (day !== lastDay) {
      lastDay = day;
      const d = document.createElement('div');
      d.className = 'day';
      d.textContent = day === new Date().toLocaleDateString('ru') ? 'Сегодня' : day;
      box.appendChild(d);
    }

    const b = document.createElement('div');
    b.className = 'bub' + (m.mine ? ' bub--me' : '') + (m.sos ? ' bub--sos' : '');

    let inner = '';
    // В скобках — сколько ретрансляций прошло сообщение. У прямой слышимости
    // вместо нуля слово: «(0)» читается как «ничего нет», хотя означает ровно
    // обратное — собеседник в прямом радиусе.
    if (!m.mine) {
      const hops = m.hops ? `(${m.hops})` : '(Direct)';
      inner += `<div class="bub__who">${m.sos ? '🆘 ' : ''}${nodeName(m.src)} ${hops}</div>`;
    }
    if (m.geo) {
      inner += `<span class="bub__geo" data-lat="${m.geo.lat}" data-lon="${m.geo.lon}">
        📍 точка на карте <b>${m.geo.lat.toFixed(5)}, ${m.geo.lon.toFixed(5)}</b></span>`;
    }
    const meta = [];          // хопы теперь у имени отправителя, здесь не дублируем
    if (m.rssi) meta.push(`${m.rssi} дБм`);
    meta.push(timeOf(m.ts));
    if (m.mine) meta.push('✓');
    inner += `<div class="bub__row"><div class="bub__t">${escapeHtml(m.text || '')}</div>
              <div class="bub__m">${meta.join(' · ')}</div></div>`;
    b.innerHTML = inner;

    b.querySelectorAll('.bub__geo').forEach((g) => {
      g.onclick = () => {
        showView('map');
        window.dispatchEvent(new CustomEvent('efir-focus',
          { detail: { lat: +g.dataset.lat, lon: +g.dataset.lon } }));
      };
    });
    box.appendChild(b);
  }
  box.scrollTop = box.scrollHeight;
}

/**
 * Сообщения чужой сети. Пузыри те же, что и у своей: человеку важно содержание
 * и от кого оно, а не чьим протоколом доставлено.
 */
function renderForeignMessages() {
  const box = $('msgs');
  const list = state.fchat ? foreign.messagesFor(state.fchat) : [];
  box.innerHTML = '';

  if (!list.length) {
    const net = NETWORKS[foreign.network()];
    box.innerHTML = '<div class="empty">Пока тихо.<br>Это сеть ' + (net ? net.title : '')
      + ': сообщения шифрует и расшифровывает само устройство, своими ключами. '
      + 'Напишите — уйдёт тем же путём, что и из родного приложения сети.</div>';
    return;
  }

  // У каждой сети отправитель называется по-своему: у Meshtastic это номер
  // узла, у MeshCore — начало ключа или подпись в тексте. Спрашиваем сеть.
  const who = (m) => {
    if (!foreign.link || !foreign.link.nodeName) return m.peer || 'узел';
    return foreign.link.nodeName(foreign.network() === 'meshtastic' ? m.from : m);
  };

  let lastDay = '';
  for (const m of list) {
    const day = new Date(m.ts).toLocaleDateString('ru');
    if (day !== lastDay) {
      lastDay = day;
      const d = document.createElement('div');
      d.className = 'day';
      d.textContent = day === new Date().toLocaleDateString('ru') ? 'Сегодня' : day;
      box.appendChild(d);
    }
    const b = document.createElement('div');
    b.className = 'bub' + (m.mine ? ' bub--me' : '');
    let inner = '';
    if (!m.mine) {
      inner += '<div class="bub__who">' + escapeHtml(who(m)) + ' '
        + (m.hops ? '(' + m.hops + ')' : '(Direct)') + '</div>';
    }
    const meta = [];
    if (m.rssi) meta.push(m.rssi + ' дБм');
    if (m.snr != null) meta.push('SNR ' + m.snr);
    meta.push(timeOf(m.ts));
    if (m.mine) meta.push('✓');
    inner += '<div class="bub__row"><div class="bub__t">' + escapeHtml(m.text || '') + '</div>'
      + '<div class="bub__m">' + meta.join(' · ') + '</div></div>';
    b.innerHTML = inner;
    box.appendChild(b);
  }
  box.scrollTop = box.scrollHeight;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// -------------------------------------------------------------- отправка
/** Возвращает true, если сообщение действительно ушло в эфир. */
async function sendText(text) {
  if (!text.trim()) return false;

  if (foreign.active()) {
    if (!state.fchat) { notify('Выберите канал или узел слева.', true); return false; }
    const r = foreign.send(state.fchat, text.trim());
    if (!r.ok) { notify('Не отправлено: ' + r.why, true); return false; }
    renderMessages();
    renderChannels();
    return true;
  }

  if (!link.connected) { notify('Модуль не подключён — отправлять некуда.', true); return false; }

  const ch = state.channel;
  const c = channelByNumber(ch);
  const p = {
    type: Proto.T_TEXT,
    channel: ch,
    ttl: Proto.TTL_DEFAULT,
    flags: 0,
    src: (link.status && link.status.id) | 0,
    dst: Proto.BROADCAST,
    msgId: (state.msgSeq = (state.msgSeq + 1) & 0xFFFF),
    hops: 0,
    payload: encoder.encode(text),
  };

  if (c.enc) {
    const pass = state.keys[ch];
    if (!pass) {
      notify(`Канал «${c.title}» шифрованный, а ключ не задан. Задайте фразу в настройках.`, true);
      return false;
    }
    p.flags |= Proto.FLAG_ENC;
    p.payload = await ctr(await channelKey(ch, pass), p, p.payload);
  }

  try {
    await link.sendPacket(p);
  } catch (e) {
    notify(`Не удалось отправить: ${e.message}`, true);
    return false;
  }
  pushMessage(ch, { mine: true, src: p.src, text, ts: Date.now() });
  return true;
}

async function sendGeo() {
  if (!state.me) { toastLog('Своя позиция неизвестна: разрешите доступ к местоположению.', true); return; }
  if (!link.connected) { toastLog('Модуль не подключён.', true); return; }
  const p = {
    type: Proto.T_GEO, channel: state.channel, ttl: Proto.TTL_DEFAULT, flags: 0,
    src: (link.status && link.status.id) | 0, dst: Proto.BROADCAST,
    msgId: (state.msgSeq = (state.msgSeq + 1) & 0xFFFF), hops: 0,
    payload: geoToBytes({ lat: state.me.lat, lon: state.me.lon, accM: state.me.acc }),
  };
  await link.sendPacket(p);
  pushMessage(state.channel, { mine: true, src: p.src, text: '', geo: state.me, ts: Date.now() });
}

// ------------------------------------------------------------ приём пакетов
async function onPacket(p) {
  // Кадр приходит как есть, шифртекстом: расшифровка — работа приложения,
  // у платы ключа может не быть вовсе.
  let body = p.payload;
  if (p.flags & Proto.FLAG_ENC) {
    const pass = state.keys[p.channel];
    if (!pass) {
      pushMessage(p.channel, { src: p.src, text: '🔒 зашифровано — нет ключа', ts: Date.now(),
        rssi: p.rssi, hops: p.hops });
      return;
    }
    body = await ctr(await channelKey(p.channel, pass), p, body);
  }

  if (p.type === Proto.T_TEXT) {
    pushMessage(p.channel, { src: p.src, text: dec.decode(body), ts: Date.now(),
      rssi: p.rssi, hops: p.hops });
  } else if (p.type === Proto.T_GEO) {
    const g = geoFromBytes(body);
    if (g) {
      pushMessage(p.channel, { src: p.src, text: '', geo: g, ts: Date.now(), rssi: p.rssi, hops: p.hops });
      touchNode(p.src, { lat: g.lat, lon: g.lon });
    }
  } else if (p.type === Proto.T_SOS) {
    const g = body.length >= 12 ? geoFromBytes(body) : null;
    const text = body.length > 12 ? dec.decode(body.subarray(12)) : 'СИГНАЛ БЕДСТВИЯ';
    pushMessage(Proto.CH_SOS, { src: p.src, text, geo: g, sos: true, ts: Date.now(),
      rssi: p.rssi, hops: p.hops });
    if (g) touchNode(p.src, { lat: g.lat, lon: g.lon, alarm: true });
  } else if (p.type === Proto.T_BEACON) {
    // Раскладка маяка — из radioSendBeacon() в прошивке. Поля идут подряд,
    // а координата присутствует не всегда, поэтому позицию имени вычисляем,
    // а не берём фиксированным смещением: иначе вместо имён узлов получается мусор.
    //   [0] заряд, [1] версия старшая, [2] младшая, [3] есть ли позиция,
    //   [12 байт координаты, если есть], [длина имени], [имя]
    let i = 0;
    const patch = {};
    if (body.length > i) patch.batt = body[i++];
    i += 2;                                   // версия прошивки узла нам здесь не нужна
    const hasPos = body.length > i && body[i++] === 1;
    if (hasPos && body.length >= i + 12) {
      const g = geoFromBytes(body, i);
      i += 12;
      if (g && (g.lat || g.lon)) { patch.lat = g.lat; patch.lon = g.lon; }
    }
    if (body.length > i) {
      const nl = body[i++];
      if (nl && body.length >= i + nl) patch.name = dec.decode(body.subarray(i, i + nl));
    }
    touchNode(p.src, patch);
  }

  touchNode(p.src, { rssi: p.rssi, snr: p.snr });
}

function touchNode(id, patch) {
  const key = id >>> 0;
  const cur = state.nodes.get(key) || { id: key, name: '', seen: 0 };
  state.nodes.set(key, { ...cur, ...patch, seen: Date.now() });
  setNodes([...state.nodes.values()]);
}

// ---------------------------------------------------------------- журнал
function toastLogQuiet(line, err) {
  const box = $('devLog');
  const d = document.createElement('div');
  if (err) d.className = 'err';
  d.textContent = `[приложение] ${line}`;
  box.appendChild(d);
  box.scrollTop = box.scrollHeight;
}

/**
 * Сообщение человеку — полосой внизу окна, а не системным alert().
 * alert() в Electron блокирует окно целиком: пока он висит, не нажимается
 * ничего и не набирается текст, а сам он может оказаться позади окна —
 * приложение при этом выглядит намертво зависшим.
 */
let notifyTimer = 0;
function notify(line, err) {
  toastLogQuiet(line, err);
  const bar = $('notice');
  bar.textContent = line;
  bar.className = 'notice is-on' + (err ? ' notice--err' : '');
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => { bar.className = 'notice'; bar.textContent = ''; }, 7000);
}

function toastLog(line, err) { notify(line, err); }

link.addEventListener('log', (e) => {
  const box = $('devLog');
  const d = document.createElement('div');
  if (e.detail.err) d.className = 'err';
  d.textContent = e.detail.line;
  box.appendChild(d);
  while (box.childElementCount > 2000) box.removeChild(box.firstChild);
  box.scrollTop = box.scrollHeight;
});

// ------------------------------------------------------------- состояние
function applyLinkState() {
  const on = link.connected || foreign.active();
  const own = !foreign.active();       // своя сеть: только у неё есть тревога и точка
  // Открытый порт — ещё не связь. Плата другой сети откроется точно так же и
  // будет молчать, поэтому огонёк зажигаем только когда она себя назвала.
  const talking = foreign.active()
    ? foreign.link.state.phase === 'ready'
    : (link.connected && !!link.status);
  $('brandDot').classList.toggle('is-on', talking);
  $('mod').classList.toggle('is-on', on);
  $('btnConnect').textContent = on ? 'Отключить' : 'Подключить устройство';

  // Тревога и отправка точки — понятия сети ЭФИРНЕТ. В Meshtastic и MeshCore
  // им нет соответствия, и делать вид, что кнопка сработает, нельзя.
  $('btnSos').disabled = !on || !own;
  $('btnGeo').disabled = !on || !own;
  $('btnSos').title = own
    ? 'Тревога уходит с координатами и повторяется'
    : 'Тревога есть только в сети ЭФИРНЕТ';
  $('btnGeo').title = own
    ? 'Отправить свою точку'
    : 'Отправка точки есть только в сети ЭФИРНЕТ';

  // Состояние связи видно прямо в поле ввода. Иначе человек печатает в чат,
  // не отправляется, и причина остаётся где-то в шапке, куда он не смотрит.
  document.querySelector('.send').classList.toggle('is-off', !on);
  $('msgInput').placeholder = on ? 'Сообщение…' : 'Устройство не подключено — нажмите «Подключить устройство»';

  if (foreign.active()) {
    const i = foreign.info();
    if (i) { $('modTitle').textContent = i.title; $('modSub').textContent = i.sub; }
  } else if (link.connected) {
    // Порт открыт, но плата ещё ничего о себе не сказала. Раньше здесь
    // оставалась строка «Устройство не подключено» — она и вводила в
    // заблуждение: кабель на месте, огонёк горел, а шапка говорила обратное.
    // Когда статус придёт, его обработчик перепишет эти строки.
    if (!link.status) {
      $('modTitle').textContent = 'Плата не отвечает';
      $('modSub').textContent = 'порт открыт, ответа нет — идёт загрузка платы или выбрана не та сеть';
    }
  } else {
    $('modTitle').textContent = 'Устройство не подключено';
    $('modSub').textContent = 'подключите плату кабелем USB';
  }
  watchSilence();
  renderNetBar();
}

/**
 * Плата молчит слишком долго — скажем об этом прямо.
 *
 * Сетей теперь три, платы у них одинаковые, и выбрать в окне подключения не ту
 * очень легко. Порт при этом открывается как ни в чём не бывало, и человек
 * остаётся один на один с пустым окном. Разбирать чужой протокол ради опознания
 * мы не будем — это гадание; честнее назвать вслух самую вероятную причину.
 */
let silenceTimer = 0;
function watchSilence() {
  clearTimeout(silenceTimer);
  const waiting = (link.connected && !link.status)
    || (foreign.active() && foreign.link.state.phase !== 'ready');
  if (!waiting) return;
  silenceTimer = setTimeout(() => {
    if (!(link.connected && !link.status)
        && !(foreign.active() && foreign.link.state.phase !== 'ready')) return;
    const net = foreign.active() ? NETWORKS[foreign.network()].title : 'ЭФИРНЕТ';
    notify(`Плата молчит уже десять секунд. Обычно это значит, что при подключении выбрана `
      + `не та сеть: программа говорит с ней на языке ${net}. Отключите и подключите заново, `
      + `выбрав сеть, которой прошита плата.`, true);
  }, 10000);
}

link.addEventListener('state', () => applyLinkState());

link.addEventListener('status', (e) => {
  const s = e.detail;
  applyLinkState();          // плата назвалась — огонёк можно зажечь
  $('modTitle').textContent = s.name || `Узел ${hexId(s.id)}`;
  const batt = s.ext ? 'внешнее питание' : `батарея ${s.batt}%`;
  $('modSub').textContent =
    `${s.board} · ${s.chip} · прошивка ${s.fw} · ${batt} · соседей ${s.nodes} · CH${s.ch}`;
  if (!$('setName').value) $('setName').value = s.name || '';
  $('pwr').value = s.pwr || 14;
  $('pwrOut').textContent = `${$('pwr').value} дБм`;
});

link.addEventListener('packet', (e) => { onPacket(e.detail); });
link.addEventListener('event', (e) => {
  const ev = e.detail;
  // Метаданные приёма приходят следом за кадром — приклеиваем к последнему сообщению.
  if (ev.ev === 'rx') {
    for (const list of state.msgs.values()) {
      const last = list[list.length - 1];
      if (last && !last.mine && last.src === ev.src && !last.rssi) {
        last.rssi = ev.rssi; last.hops = ev.hops;
        break;
      }
    }
    renderMessages();
  }
});

// ------------------------------------------------------------------ вкладки
function showView(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('is-cur', t.dataset.view === name));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('is-cur', v.dataset.view === name));
  if (name === 'map') window.dispatchEvent(new Event('efir-map-shown'));
}
document.querySelectorAll('.tab').forEach((t) => { t.onclick = () => showView(t.dataset.view); });

// ------------------------------------------------------------ выбор порта
window.efir && window.efir.onSerialPorts((ports) => {
  const box = $('portList');
  box.innerHTML = '';
  if (!ports.length) {
    box.innerHTML = '<div class="hint">Портов не найдено. Проверьте кабель: он должен быть с данными, а не только для зарядки.</div>';
  }
  for (const p of ports) {
    const el = document.createElement('div');
    el.className = 'port';
    el.innerHTML = `<span>${p.port ? `<b>${p.port}</b> · ` : ''}${p.name}</span>` +
                   `<small>${p.vendorId || ''}:${p.productId || ''}</small>`;
    el.onclick = () => { $('portModal').classList.remove('is-on'); window.efir.chooseSerialPort(p.portId); };
    box.appendChild(el);
  }
  $('portModal').classList.add('is-on');
});
$('portCancel').onclick = () => { $('portModal').classList.remove('is-on'); window.efir.chooseSerialPort(''); };

// --------------------------------------------------------------- кнопки
$('btnConnect').onclick = async () => {
  if (link.connected) { await link.disconnect(); return; }
  if (foreign.active()) { await foreign.disconnect(); return; }

  const net = await askNetwork();
  if (!net) return;
  try {
    if (net === 'efir') await link.connect();
    else await foreign.connect(net);
  } catch (e) {
    if (!/No port selected/i.test(e.message)) toastLog(`Не удалось открыть порт: ${e.message}`, true);
  }
};

// Поле очищаем ТОЛЬКО если сообщение действительно ушло. Раньше текст стирался
// в любом случае — и при неподключённом модуле выглядело так, будто поле ввода
// не принимает набранное: человек печатает, жмёт Enter, текст исчезает, в эфир
// ничего не уходит.
async function trySend() {
  const box = $('msgInput');
  const text = box.value;
  if (await sendText(text)) box.value = '';
}
$('btnSend').onclick = trySend;
$('msgInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') trySend(); });
$('btnGeo').onclick = sendGeo;

$('btnSos').onclick = () => {
  if (!link.connected) { toastLog('Модуль не подключён.', true); return; }
  if (!confirm('Отправить сигнал бедствия?\n\nОн уйдёт с координатами, повторится трижды и будет ретранслирован всеми узлами в радиусе.')) return;
  link.sendJson({ cmd: 'sos', text: 'SOS с настольного приложения' });
};

$('btnName').onclick = () => {
  const name = $('setName').value.trim();
  if (name) link.sendJson({ cmd: 'cfg', name });
};

$('pwr').oninput = () => { $('pwrOut').textContent = `${$('pwr').value} дБм`; };
$('btnPwr').onclick = () => link.sendJson({ cmd: 'pwr', dbm: +$('pwr').value });

$('btnLogClear').onclick = () => { $('devLog').innerHTML = ''; };
$('btnLogSave').onclick = async () => {
  const p = await window.efir.saveLog($('devLog').innerText);
  if (p) toastLog(`журнал сохранён: ${p}`);
};

// ------------------------------------------------------- ключи каналов
function renderKeys() {
  const box = $('keyList');
  box.innerHTML = '';
  for (const c of CHANNELS.filter((x) => x.enc)) {
    const row = document.createElement('div');
    row.className = 'keyrow';
    row.innerHTML = `<span>${c.icon} ${c.title}</span>
      <input type="password" placeholder="фраза не задана" value="${state.keys[c.n] || ''}">
      <button class="btn">Сохранить</button>`;
    const input = row.querySelector('input');
    row.querySelector('button').onclick = () => {
      const v = input.value.trim();
      if (v) state.keys[c.n] = v; else delete state.keys[c.n];
      localStorage.setItem('efir.keys', JSON.stringify(state.keys));
      // Плате ключ тоже нужен: без него она не покажет текст на своём экране
      // и не сможет отфильтровать чужие пакеты этого канала.
      if (link.connected) link.sendJson({ cmd: 'chpass', ch: c.n, pass: v });
      renderChannels();
      selectChannel(state.channel);
    };
    box.appendChild(row);
  }
}

/**
 * Полоса состояния над настройками и раскрытие разделов.
 *
 * Правило простое и оно же было условием задачи: раздел сети доступен только
 * когда подключено устройство ЭТОЙ сети. Иначе человек правил бы настройки
 * в пустоту — а хуже того, думал бы, что они куда-то применились.
 */
function renderNetBar() {
  const bar = $('netBar');
  if (!bar) return;
  const own = link.connected;
  const alien = foreign.active();
  const net = alien ? NETWORKS[foreign.network()] : null;

  bar.innerHTML = alien
    ? `${net.icon} Подключено устройство сети <b>${net.title}</b>. Настройки ЭФИРНЕТ пока недоступны:
       эта плата в нашей сети не участвует.`
    : own
      ? '📻 Подключён модуль <b>ЭФИРНЕТ</b>. Настройки чужих сетей появятся, когда будет подключено их устройство.'
      : 'Устройство не подключено. Настройки читаются с платы, поэтому доступны только при подключении.';

  $('efirSet').classList.toggle('is-off', !own);
  $('foreignSet').classList.toggle('is-off', !alien);
  renderForeignSettings($('foreignSet'));
}

// Внутренности наружу для разбора неполадок: модуль ES-скрипта закрыт, и без
// этой ссылки из консоли не посмотреть ни состояние связи, ни последний статус.
window.__efir = { link, state, foreign };

// ------------------------------------------------------------------ старт
// Строка окружения при запуске. Уходит и в журнал, и в консоль (а оттуда —
// в файл лога приложения): если что-то из этого недоступно, кнопки выглядят
// «ненажимающимися», и без такой строки причину не найти.
{
  const diag = `окно готово · Web Serial: ${'serial' in navigator ? 'есть' : 'НЕТ'}` +
               ` · мост: ${window.efir ? 'есть' : 'НЕТ'}` +
               ` · карта: ${typeof L !== 'undefined' ? 'есть' : 'НЕТ'}` +
               ` · защищённый контекст: ${window.isSecureContext ? 'да' : 'НЕТ'}`;
  console.warn('[ЭФИРНЕТ] ' + diag);
  toastLog(diag);
}

// Любая необработанная ошибка попадает в журнал: молча умирать окно не должно.
window.addEventListener('error', (e) => toastLogQuiet(`сбой: ${e.message} (${e.filename}:${e.lineno})`));
window.addEventListener('unhandledrejection', (e) => toastLogQuiet(`сбой: ${e.reason}`));

// Чужая сеть отдаёт своё состояние целиком и часто: перерисовываем то, что
// от него зависит, а не гадаем, что именно изменилось.
foreign.on('change', () => {
  applyLinkState();
  renderChannels();
  renderMessages();
  if (foreign.active()) {
    const c = foreign.chats().find((x) => x.id === state.fchat);
    if (c) { $('chatTitle').textContent = c.title; $('chatSub').textContent = c.note; }
    setNodes(foreign.nodes());
  } else {
    setNodes([...state.nodes.values()]);
  }
});
foreign.on('message', (m) => {
  if (m.target !== state.fchat) state.unread.set(m.target, (state.unread.get(m.target) || 0) + 1);
  renderChannels();
});
foreign.on('log', (d) => {
  const box = $('devLog');
  const el = document.createElement('div');
  el.textContent = d.line;
  box.appendChild(el);
  while (box.childElementCount > 2000) box.removeChild(box.firstChild);
  box.scrollTop = box.scrollHeight;
});

initMap();
initFlash(link);
applyLinkState();        // при запуске устройства ещё нет — пусть это видно сразу
renderChannels();
selectChannel(2);
renderKeys();

// Своя позиция: нужна и для карты, и для отправки точки. Отказ не ломает ничего
// остального — приложение просто не предлагает поделиться координатой.
if (navigator.geolocation) {
  navigator.geolocation.watchPosition(
    (pos) => {
      state.me = { lat: pos.coords.latitude, lon: pos.coords.longitude,
        acc: Math.round(pos.coords.accuracy) };
      setMe(state.me);
      if (link.connected) {
        link.sendJson({ cmd: 'pos', lat: state.me.lat, lon: state.me.lon, acc: state.me.acc });
      }
    },
    () => { $('mapHint').textContent = 'Своя позиция недоступна: доступ к местоположению не разрешён.'; },
    { enableHighAccuracy: false, maximumAge: 30000 },
  );
}

// Узел, замолчавший надолго, гаснет на карте — перерисовываем раз в минуту.
// Источник узлов зависит от подключённой сети: у чужой они свои.
setInterval(() => setNodes(foreign.active() ? foreign.nodes() : [...state.nodes.values()]), 60000);
