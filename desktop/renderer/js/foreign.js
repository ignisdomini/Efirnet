// ============================================================================
//  Чужие сети в одном окне.
//
//  Программа умеет разговаривать с платами трёх сетей, но ОДНОВРЕМЕННО — только
//  с одной: порт занят, и делать вид, что подключены обе, значит обманывать.
//  Отсюда всё устройство этого слоя: одна текущая сеть, и весь чат, карта
//  и настройки смотрят на неё.
//
//  Что важно понимать про чужие сети. Мы не подменяем их прошивку: плата
//  остаётся узлом своей сети. Настройки читаются с самой платы и пишутся в неё
//  же — не из наших предположений о том, как она должна быть настроена. Своих
//  значений по умолчанию у нас тут нет и быть не может: чужая сеть живёт по
//  своим договорённостям, и навязывать ей наши значило бы выкинуть человека
//  из его собственной сети.
// ============================================================================

import { MeshCoreLink } from './meshcore-link.js';
import { MeshtasticLink } from './meshtastic-link.js';

export const NETWORKS = {
  efir: {
    id: 'efir',
    title: 'ЭФИРНЕТ',
    note: 'своя сеть: тревога, карта, шифрованные каналы',
    icon: '📻',
  },
  meshtastic: {
    id: 'meshtastic',
    title: 'Meshtastic',
    note: 'чужая сеть: каналы, узлы и настройки устройства',
    icon: '🌐',
  },
  meshcore: {
    id: 'meshcore',
    title: 'MeshCore',
    note: 'чужая сеть: каналы, контакты и настройки платы',
    icon: '🕸',
  },
};

class ForeignController {
  constructor() {
    this.link = null;
    this.netId = null;
    this.handlers = {};
  }

  on(name, fn) { this.handlers[name] = fn; }
  fire(name, arg) { if (this.handlers[name]) this.handlers[name](arg); }

  active() { return !!this.link && this.link.connected; }
  network() { return this.netId; }

  async connect(netId) {
    if (this.link) await this.disconnect();
    const link = netId === 'meshcore' ? new MeshCoreLink() : new MeshtasticLink();
    this.link = link;
    this.netId = netId;

    link.addEventListener('log', (e) =>
      this.fire('log', { line: `[${link.netTitle}] ${redactMessages(e.detail)}` }));
    link.addEventListener('state', () => this.fire('change'));
    link.addEventListener('message', (e) => this.fire('message', e.detail));
    link.addEventListener('close', () => { this.fire('change'); });

    try {
      await link.connect();
    } catch (e) {
      this.link = null;
      this.netId = null;
      throw e;
    }
    this.fire('change');
  }

  async disconnect() {
    if (!this.link) return;
    const l = this.link;
    this.link = null;
    this.netId = null;
    try { await l.disconnect(); } catch (e) { /* порт мог уже отвалиться */ }
    this.fire('change');
  }

  // ---------------------------------------------------------- для чата

  chats() { return this.link ? this.link.chats() : []; }
  messagesFor(id) { return this.link ? this.link.messagesFor(id) : []; }

  send(id, text) {
    if (!this.link) return { ok: false, why: 'устройство не подключено' };
    if (this.link.state.phase !== 'ready') {
      // Отправлять во время выгрузки настроек бессмысленно: у MeshCore команда
      // встанет в очередь за списком узлов, у Meshtastic уйдёт в устройство,
      // которое ещё не назвало нам свои каналы.
      return { ok: false, why: 'устройство ещё не рассказало о себе — подождите пару секунд' };
    }
    const ok = this.link.sendText(id, text);
    return ok === false
      ? { ok: false, why: 'этого узла нет в памяти платы: он должен сначала объявить о себе' }
      : { ok: true };
  }

  info() {
    if (!this.link) return null;
    const i = this.link.info();
    const ph = this.link.state.phase;
    if (ph !== 'ready') {
      return { title: i.title, sub: ph === 'idle' ? 'связь потеряна' : 'читаю настройки устройства…' };
    }
    return i;
  }

  settings() { return this.link ? this.link.settings() : []; }

  /** Узлы с координатами — в том же виде, в каком их ждёт карта. */
  nodes() {
    if (!this.link) return [];
    if (this.netId === 'meshtastic') {
      return this.link.state.nodes
        .filter((n) => n.position)
        .map((n) => ({
          id: n.num,
          name: (n.user && n.user.longName) || this.link.nodeName(n.num),
          lat: n.position.lat, lon: n.position.lon,
          seen: (n.lastHeard || 0) * 1000,
          snr: n.snr, rssi: null, batt: n.battery || 0,
        }));
    }
    return this.link.state.contacts
      .filter((c) => c.lat != null && c.lon != null)
      .map((c) => ({
        id: parseInt(c.key.slice(0, 8), 16) >>> 0,
        name: c.name || c.key.slice(0, 8),
        lat: c.lat, lon: c.lon,
        seen: (c.lastAdvert || 0) * 1000,
        snr: null, rssi: null, batt: 0,
      }));
  }
}

export const foreign = new ForeignController();

/**
 * Окно выбора сети. Спрашиваем ДО открытия порта: по одному только виду
 * устройства сеть не определить — платы у всех трёх сетей одни и те же,
 * и мост USB-UART у них общий.
 */
export function askNetwork() {
  return new Promise((resolve) => {
    const modal = document.getElementById('netModal');
    const list = document.getElementById('netList');
    list.innerHTML = '';
    for (const n of Object.values(NETWORKS)) {
      const el = document.createElement('div');
      el.className = 'port net';
      el.innerHTML = `<span><b>${n.icon} ${n.title}</b><br><small>${n.note}</small></span>`;
      el.onclick = () => { modal.classList.remove('is-on'); resolve(n.id); };
      list.appendChild(el);
    }
    const cancel = document.getElementById('netCancel');
    cancel.onclick = () => { modal.classList.remove('is-on'); resolve(null); };
    modal.classList.add('is-on');
  });
}

// Слепок СТРОЕНИЯ разделов — без значений. Пока он не менялся, окно
// перерисовывать нельзя, и вот почему это важнее, чем кажется.
//
// Плата присылает кадры десятками в секунду, и на каждый обновляется состояние.
// Если перестраивать разделы на каждое обновление, то: страницу отбрасывает к
// началу; надпись о том, что ответила плата, исчезает через мгновение после
// появления; а текст, который человек набирает в поле, стирается у него под
// руками. Именно так и выглядело «сбрасывает на пару секунд и всё».
let строение = null;

function слепок(net, groups) {
  return net + '|' + groups.map((g) => g.id + ':' + g.apply + ':'
    + g.fields.map((f) => f.key + ',' + f.type
      + (f.options ? '=' + f.options.length : '')).join('+')).join(';');
}

/** Обновить значения, не трогая разметку и не перебивая набранное человеком. */
function обновитьЗначения(box, groups) {
  for (const g of groups) {
    for (const f of g.fields) {
      const el = box.querySelector('[data-group="' + g.id + '"][data-key="' + f.key + '"]');
      if (!el || el.dataset.touched === '1') continue;
      const v = f.value == null ? '' : String(f.value);
      if (el.value !== v) el.value = v;
    }
    // Заголовок с рабочей частотой меняется вместе с настройками — он не поле,
    // но человеку нужен свежим.
    const head = box.querySelector('[data-head="' + g.id + '"]');
    if (head && g.head && head.textContent !== g.head) head.textContent = g.head;
  }
}

/** Разделы настроек текущей чужой сети: пусто — значит её устройства нет. */
export function renderForeignSettings(box) {
  if (!foreign.active()) {
    строение = null;
    box.innerHTML = '<p class="hint">Настройки чужой сети появляются здесь, когда подключено '
      + 'её устройство: они читаются с самой платы, а не задаются нами.</p>';
    return;
  }

  const груп = foreign.link.groups ? foreign.link.groups() : [];
  const нынешний = слепок(foreign.network(), груп);
  if (нынешний === строение) {
    обновитьЗначения(box, груп);
    return;
  }
  строение = нынешний;

  // Строение и правда изменилось — перестраиваем, но место на странице храним.
  const прокрутка = [];
  for (let el = box.parentElement; el; el = el.parentElement) {
    if (el.scrollTop) прокрутка.push([el, el.scrollTop]);
  }
  box.innerHTML = '';
  const net = NETWORKS[foreign.network()];
  const link = foreign.link;

  const head = document.createElement('p');
  head.className = 'hint';
  head.innerHTML = 'Прочитано с подключённого устройства <b>' + net.title + '</b> и пишется '
    + 'в него же. Каждый раздел применяется отдельно: так видно, что именно ушло на плату, '
    + 'и одна ошибка не утаскивает за собой остальное.';
  box.appendChild(head);

  const groups = груп;
  if (!groups.length) {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = 'Устройство ещё не рассказало о себе — подождите пару секунд.';
    box.appendChild(p);
  }
  for (const g of groups) box.appendChild(renderGroup(link, g));

  // Read-only остаток: то, что мы показываем, но не пишем.
  const rows = foreign.settings();
  if (rows.length) {
    const h = document.createElement('h3');
    h.textContent = 'Прочее с платы';
    box.appendChild(h);
    for (const r of rows) {
      const row = document.createElement('div');
      row.className = 'setrow';
      row.innerHTML = '<span class="setrow__l">' + escapeHtml(r.label) + '</span>'
        + '<span class="setrow__v">' + escapeHtml(r.value) + '</span>';
      if (r.hint) {
        const hh = document.createElement('div');
        hh.className = 'setrow__h';
        hh.textContent = r.hint;
        row.appendChild(hh);
      }
      box.appendChild(row);
    }
  }

  // Возвращаем страницу туда, где человек её оставил.
  for (const [el, top] of прокрутка) el.scrollTop = top;
}

function renderGroup(link, g) {
  const wrap = document.createElement('div');
  wrap.className = 'grp';

  const title = document.createElement('h3');
  title.textContent = g.title;
  wrap.appendChild(title);

  if (g.head) {
    const h = document.createElement('div');
    h.className = 'grp__now';
    h.dataset.head = g.id;
    h.textContent = g.head;
    wrap.appendChild(h);
  }

  if (g.note) {
    const n = document.createElement('p');
    n.className = 'hint';
    n.textContent = g.note;
    wrap.appendChild(n);
  }
  if (g.warn) {
    const w = document.createElement('div');
    w.className = 'warnbox';
    w.textContent = g.warn;
    wrap.appendChild(w);
  }

  const inputs = {};
  for (const f of g.fields) {
    const row = document.createElement('label');
    row.className = 'fld fld--row';
    const lab = document.createElement('span');
    lab.textContent = f.label + (f.unit ? ', ' + f.unit : '');
    row.appendChild(lab);

    let el;
    if (f.type === 'select') {
      el = document.createElement('select');
      for (const [v, t] of f.options) {
        const o = document.createElement('option');
        o.value = String(v);
        o.textContent = t;
        // Сравниваем по строке: значения бывают дробные (полоса 62.5 кГц),
        // и строгое равенство с текстом варианта здесь не сработало бы.
        if (String(v) === String(f.value)) o.selected = true;
        el.appendChild(o);
      }
    } else if (f.type === 'number') {
      el = document.createElement('input');
      el.type = 'number';
      if (f.min != null) el.min = f.min;
      if (f.max != null) el.max = f.max;
      el.step = f.step || 1;
      el.value = f.value;
    } else {
      el = document.createElement('input');
      el.type = 'text';
      if (f.maxlen) el.maxLength = f.maxlen;
      el.value = f.value == null ? '' : f.value;
      if (f.type === 'key') el.placeholder = 'пусто — без шифрования';
    }
    el.dataset.key = f.key;
    el.dataset.group = g.id;
    // Тронутое человеком поле обновлять с платы нельзя: он его как раз правит.
    el.addEventListener('input', () => { el.dataset.touched = '1'; });
    el.addEventListener('change', () => { el.dataset.touched = '1'; });
    inputs[f.key] = el;

    if (f.type === 'key') {
      // Ключ и кнопка рядом: придумывать случайные байты руками человек не должен.
      const holder = document.createElement('span');
      holder.className = 'keyfld';
      holder.appendChild(el);
      const gen = document.createElement('button');
      gen.type = 'button';
      gen.className = 'btn';
      gen.textContent = 'Новый';
      gen.onclick = () => { el.value = randomKey(f.keyBytes || 32); };
      holder.appendChild(gen);
      row.appendChild(holder);
    } else {
      row.appendChild(el);
    }
    wrap.appendChild(row);

    if (f.hint) {
      const h = document.createElement('div');
      h.className = 'setrow__h setrow__h--calm';
      h.textContent = f.hint;
      wrap.appendChild(h);
    }
  }

  const bar = document.createElement('div');
  bar.className = 'row';
  const btn = document.createElement('button');
  btn.className = 'btn btn--primary';
  btn.textContent = g.apply || 'Применить';
  const said = document.createElement('span');
  said.className = 'chip';

  btn.onclick = () => {
    const values = {};
    for (const k of Object.keys(inputs)) values[k] = inputs[k].value;
    // Радио и каналы способны увести плату из её сети, поэтому спрашиваем.
    // Имя такого последствия не имеет — там подтверждение было бы помехой.
    // Проверка и имя ничего не ломают — подтверждение там только мешает.
    if (g.id !== 'node' && g.id !== 'diag') {
      const what = g.id === 'radio' ? 'настройки радио' : 'настройки канала';
      if (!confirm('Записать ' + what + ' в плату?\n\n'
        + 'Если они разойдутся с остальными участниками, вы перестанете их слышать, '
        + 'хотя все останутся в эфире.')) return;
    }
    const r = link.applyGroup(g.id, values);
    said.textContent = r.ok ? (r.note || 'отправлено') : r.why;
    said.className = 'chip' + (r.ok ? ' chip--wait' : ' chip--err');
    if (!r.ok) return;

    // Дальше говорит плата, а не мы. Раньше здесь всё заканчивалось словом
    // «отправлено» — и человек не мог отличить принятую правку от отвергнутой:
    // отказ уходил в журнал, куда никто не смотрит.
    if (typeof link.addEventListener !== 'function') return;
    const onApply = (e) => {
      const d = e.detail;
      if (d.groupId && d.groupId !== g.id) return;
      said.textContent = d.text;
      said.className = 'chip' + (d.ok ? ' chip--ok' : ' chip--err');
      if (/подтвердила|не приняла|отказала|мс$|Журнал|ни на что|управление/i.test(d.text)) {
        link.removeEventListener('apply', onApply);
        clearTimeout(timer);
        // Правка легла — можно снова показывать значения с платы.
        if (d.ok) {
          for (const k of Object.keys(inputs)) delete inputs[k].dataset.touched;
        }
      }
    };
    link.addEventListener('apply', onApply);
    // Плата может не ответить вовсе — молчание тоже надо назвать словом.
    const timer = setTimeout(() => {
      link.removeEventListener('apply', onApply);
      if (/жду|запрашиваю/.test(said.textContent)) {
        said.textContent = 'плата не ответила — проверьте её вкладкой «Журнал»';
        said.className = 'chip chip--err';
      }
    }, 20000);
  };

  bar.appendChild(btn);
  bar.appendChild(said);
  wrap.appendChild(bar);
  return wrap;
}

function randomKey(bytes) {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  // Шестнадцатеричная запись, а не base64: её проще продиктовать по телефону
  // и невозможно спутать регистр с похожими знаками.
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * Убрать содержимое переписки из строки журнала.
 *
 * Прошивки обеих сетей печатают принятые сообщения в свой отладочный вывод, а
 * он попадает к нам в «Журнал». Журнал сохраняется в файл и уходит посторонним
 * — тому, кого просят помочь разобраться со связью. Переписке там не место:
 * человек показывает журнал, чтобы починить связь, а отдаёт заодно всё, что
 * ему писали.
 *
 * Сам факт приёма при этом остаётся виден — для разбора неполадок важен он,
 * а не текст.
 */
export function redactMessages(line) {
  return String(line == null ? '' : line)
    // Прошивка красит свой журнал управляющими последовательностями. В терминале
    // это цвет, у нас — нечитаемый мусор посреди строки.
    .replace(/\[[0-9;]*m/g, '')
    // Часы платы до первой связи не выставлены, и она печатает «??:??:??».
    // Это не сбой, но сбивает с толку — говорим словами.
    .replace(/\?\?:\?\?:\?\?/g, '[часы не выставлены]')
    .replace(/((?:msg|message|text|payload|txt)\s*[=:]\s*)(.+)$/i, '$1<скрыто>')
    .replace(/(RECV|RX|получено|принято)(\s*:\s*)(.+)$/i, '$1$2<скрыто>');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
