// ============================================================================
//  Meshtastic — связь с устройством по USB.
//
//  Порядок разговора у них проще, чем у MeshCore: мы просим настройки, а
//  устройство высыпает всё, что о себе знает, и заканчивает подтверждением.
//  Очереди команд поэтому не нужно — нужен лишь признак, что выгрузка идёт.
//
//  Одно обязательное условие: биение. Устройство рвёт связь примерно через
//  четверть часа молчания, и потерянное соединение выглядит как «сообщения
//  перестали приходить» — без единой ошибки в журнале.
// ============================================================================

import { Mt, MtCodec, MtFramer, MT_REGIONS, MT_PRESETS, MT_PRESET_RF,
  MT_REGION_BANDS, mtSlotFreq, pbPatch, pskToText, pskFromText, pskDescribe,
  MT_ERRORS, MT_ROLES, MT_GPS_MODES, MT_BT_MODES,
  mtOperatingFreq, mtSlotCount } from './meshtastic.js';

/** Сколько ждать после правки радио, прежде чем перечитать: плата перезагружается. */
const REREAD_AFTER_MS = 5000;
/** Сколько ждать ключ сеанса, прежде чем писать без него. */
const PASSKEY_WAIT_MS = 2500;
/** Ключ живёт около двух с половиной минут; берём с запасом. */
const PASSKEY_TTL_MS = 100000;

const HEARTBEAT_MS = 60000;
/**
 * Сколько ждать МОЛЧАНИЯ, прежде чем повторить запрос настроек.
 *
 * Раньше здесь стоял общий срок на всю выгрузку, и это была тяжёлая ошибка.
 * У платы с полным списком узлов выгрузка идёт дольше — и мой повтор
 * перезапускал её с начала снова и снова. Плата при этом навсегда оставалась
 * в состоянии «выгружаю настройки» и не доходила до состояния, в котором
 * принимает команды. Со стороны: настройки читаются, а правка молча пропадает.
 *
 * Поэтому срок теперь отмеряется от ПОСЛЕДНЕГО полученного кадра: пока плата
 * что-то присылает, она работает, и мешать ей нельзя.
 */
const CONFIG_TIMEOUT_MS = 15000;
/**
 * Сколько раз повторить запрос настроек. Открытие порта дёргает DTR, и плата на
 * ESP32 от этого перезагружается — первый запрос уходит в загружающееся
 * устройство и пропадает. Загрузка занимает пару секунд, шесть попыток
 * покрывают её с запасом.
 */
const CONFIG_TRIES = 6;

export class MeshtasticLink extends EventTarget {
  constructor() {
    super();
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.framer = new MtFramer();
    this.connected = false;
    this.configNonce = 0;
    this.configTries = 0;
    this.passkey = null;
    this.passkeyAt = 0;
    this.pendingWrite = null;     // правка, ждущая ключа сеанса
    this.pendingCheck = null;     // правка, ждущая подтверждения перечитыванием
    this.boardLog = [];           // последние строки журнала САМОЙ платы
    this.seen = new Set();

    this.netId = 'meshtastic';
    this.netTitle = 'Meshtastic';

    this.state = {
      phase: 'idle',        // idle | config | ready
      myNodeNum: 0,
      meta: null,
      radio: null,
      channels: [],
      nodes: [],
      messages: [],
      cfg: {},            // остальные разделы настроек: устройство, позиция, экран…
      lastError: null,
    };
  }

  emit(n, d) { this.dispatchEvent(new CustomEvent(n, { detail: d })); }
  log(l) { this.emit('log', l); }
  publish() { this.emit('state', this.state); }

  async connect(port) {
    // Новая плата — новое всё: прежние каналы и настройки к ней отношения не имеют.
    this.state = { ...this.state, channels: [], nodes: [], cfg: {}, radio: null,
      myNodeNum: 0, meta: null, messages: [] };
    this.port = port || (await navigator.serial.requestPort());
    await this.port.open({ baudRate: 115200 });
    this.writer = this.port.writable.getWriter();
    this.connected = true;
    this.emit('open');
    this.readLoop();

    this.configTries = 0;
    await this.writer.write(MtCodec.wake());
    // Пауза после пробуждения обязательна: устройство только что получило
    // мусор в разборщик и должно из него выбраться, иначе запрос настроек
    // будет проглочен вместе с остатком.
    await new Promise((r) => setTimeout(r, 150));
    this.requestConfig();

    this.beat = setInterval(() => {
      if (this.connected) this.send(MtCodec.heartbeat());
    }, HEARTBEAT_MS);
  }

  requestConfig() {
    this.configNonce = (Math.floor(Math.random() * 0xfffffff) + 1) >>> 0;
    // Прочитанное НЕ выбрасываем. Плата присылает все свои разделы и все слоты
    // каналов заново, так что устаревшему взяться неоткуда, — а вот если
    // очистить, то на время перечитывания из окна исчезают все настройки.
    // Именно так это и выглядело: «сбрасывает на прочее на пару секунд».
    this.state = { ...this.state, phase: 'config' };
    this.send(MtCodec.wantConfig(this.configNonce));
    this.publish();
    // Устройство, застрявшее в загрузчике или занятое обновлением, не ответит
    // вовсе. Молчание надо назвать словами, а не оставлять вращаться навсегда.
    this.armConfigTimer();
  }

  /** Отсчёт молчания. Каждый пришедший кадр начинает его заново. */
  armConfigTimer() {
    clearTimeout(this.configTimer);
    this.configTimer = setTimeout(() => {
      if (this.state.phase !== 'config' || !this.connected) return;
      if (++this.configTries < CONFIG_TRIES) {
        this.log('плата молчит пятнадцать секунд — повторяю запрос настроек ('
          + this.configTries + ')');
        this.send(MtCodec.wake());
        this.requestConfig();
        return;
      }
      this.state = {
        ...this.state,
        lastError: 'устройство не отвечает на язык Meshtastic — возможно, это плата другой сети',
      };
      this.publish();
    }, CONFIG_TIMEOUT_MS);
  }

  async disconnect() {
    clearInterval(this.beat);
    clearTimeout(this.configTimer);
    this.connected = false;
    try { await this.reader?.cancel(); } catch (e) { /* порт уже закрыт */ }
    try { this.writer?.releaseLock(); } catch (e) { /* и это нормально */ }
    try { await this.port?.close(); } catch (e) { /* и это */ }
    this.port = null;
    this.framer.reset();
    this.state = { ...this.state, phase: 'idle' };
    this.emit('close');
    this.publish();
  }

  async readLoop() {
    this.reader = this.port.readable.getReader();
    try {
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) break;
        this.framer.feed(value, (f) => this.onFrame(f), (l) => this.noteBoardLine(l));
      }
    } catch (e) {
      if (this.connected) this.log('связь оборвалась: ' + e.message);
    } finally {
      try { this.reader.releaseLock(); } catch (e) { /* уже отпущен */ }
      if (this.connected) this.disconnect();
    }
  }

  /**
   * Строка из журнала самой платы. Копим последние — по ним программа отвечает
   * на вопрос, дошло ли до платы служебное сообщение, вместо того чтобы
   * заставлять человека перебирать журнал глазами.
   */
  noteBoardLine(line) {
    this.boardLog.push(String(line));
    if (this.boardLog.length > 400) this.boardLog.shift();
    this.log(line);
  }

  /**
   * Что плата сказала о нашем служебном сообщении. Слова взяты из её исходников:
   * «PACKET FROM PHONE» она печатает при получении любого пакета от программы,
   * а остальные — на конкретных причинах отказа.
   */
  разборЖурнала(с) {
    const хвост = this.boardLog.slice(с).join('\n');
    const есть = (re) => re.test(хвост);
    if (есть(/malformed toradio/i)) {
      return { ok: false, что: 'плата не смогла разобрать наш кадр («malformed toradio») — '
        + 'ошибка в том, что шлёт программа' };
    }
    if (есть(/Ignore packet from phone[^\n]*not ready/i)) {
      return { ok: false, что: 'плата отбросила пакет со словами «not ready»: она была занята '
        + 'выгрузкой настроек. Подождите, пока в шапке появятся частота и регион, и повторите' };
    }
    if (есть(/Ignore packet from phone[^\n]*already seen/i)) {
      return { ok: false, что: 'плата сочла пакет повтором («already seen») — это ошибка '
        + 'программы в нумерации пакетов' };
    }
    if (есть(/is_managed/i)) {
      return { ok: false, что: 'плата отбросила правку из-за режима «управляемого» узла' };
    }
    if (есть(/PACKET FROM PHONE/i)) {
      return { ok: true, что: 'плата ПОЛУЧИЛА наш пакет (в её журнале «PACKET FROM PHONE»)' };
    }
    if (!хвост.trim()) {
      return { ok: null, что: 'плата не печатает свой журнал — включите его в приложении '
        + 'Meshtastic: Settings → Security → «Debug log» ' };
    }
    return { ok: null, что: 'в журнале платы нет ни слова о нашем пакете — похоже, он до неё '
      + 'не дошёл' };
  }

  async send(bytes) {
    if (!this.writer) return;
    try { await this.writer.write(MtCodec.wrap(bytes)); } catch (e) { this.log('не отправилось: ' + e.message); }
  }

  onFrame(raw) {
    let f;
    try { f = MtCodec.parse(raw); } catch (e) { this.log('битый кадр: ' + e.message); return; }
    if (this.diag && f.type !== 'packet') this.log('← кадр: ' + f.type);
    // Плата прислала кадр — значит выгрузка идёт. Отодвигаем повтор: перезапуск
    // выгрузки на полпути и есть то, из-за чего плата не доходит до готовности.
    if (this.state.phase === 'config') this.armConfigTimer();
    const s = this.state;

    switch (f.type) {
      case 'myInfo':
        this.state = { ...s, myNodeNum: f.myNodeNum >>> 0 };
        break;

      case 'metadata':
        this.state = { ...s, meta: f.meta };
        break;

      case 'config':
        // Устройство присылает ВСЕ свои разделы. Раньше мы брали только радио,
        // а остальное выбрасывали — оттого половина настроек и не показывалась.
        if (f.config.kind === 'lora') this.state = { ...s, radio: f.config };
        else if (f.config.kind !== 'other') {
          this.state = { ...s, cfg: { ...(s.cfg || {}), [f.config.kind]: f.config } };
        }
        break;

      case 'channel': {
        // Держим все слоты, включая выключенные. В списке бесед они не нужны,
        // но без них не завести новый канал: чтобы включить слот, надо знать,
        // что он есть и свободен.
        const list = s.channels.filter((c) => c.index !== f.channel.index).concat(f.channel);
        list.sort((a, b) => a.index - b.index);
        this.state = { ...s, channels: list };
        break;
      }

      case 'node':
        this.upsertNode(f.node);
        break;

      case 'configDone':
        clearTimeout(this.configTimer);
        this.state = { ...this.state, phase: 'ready', lastError: null };
        this.log('настройки получены: каналов ' + this.state.channels.length
          + ', узлов ' + this.state.nodes.length);
        this.verifyPendingCheck();
        this.selfTestConfigCame();
        break;

      case 'rebooted':
        // Устройство перезагрузилось — всё, что мы о нём знали, устарело.
        this.log('устройство перезагрузилось, запрашиваю настройки заново');
        this.requestConfig();
        break;

      case 'devLog':
        if (f.line && f.line.trim()) this.log(f.line.trim());
        break;

      case 'packet':
        this.onPacket(f.packet);
        break;

      default:
        break;
    }
    this.publish();
  }

  onPacket(p) {
    // Во время проверки показываем ВСЁ, что приходит. Если плата отвечает, а мы
    // ответ не узнаём, отличить это от молчания иначе невозможно.
    if (this.diag) {
      this.log('← пакет: порт ' + p.port + ', от ' + hexNode(p.from)
        + ', кому ' + hexNode(p.to) + (p.encrypted ? ', зашифрован' : '')
        + (p.routingError ? ', отказ ' + p.routingError : ''));
    }

    // Отказ на нашу же правку настроек. Молчание здесь — худшее, что можно
    // сделать: человек нажал «применить», ничего не изменилось, и он не знает,
    // не дошло ли, не понято ли, или запрещено.
    if (p.port === Mt.PORT_ROUTING && p.routingError) {
      const why = MT_ERRORS[p.routingError] || ('отказ ' + p.routingError);
      this.state = { ...this.state, lastError: why };
      this.log('устройство отказало: ' + why);
      // Отказ означает, что проверять нечего: правка не применилась.
      const group = this.pendingCheck ? this.pendingCheck.groupId : null;
      this.pendingCheck = null;
      clearTimeout(this.rereadTimer);
      this.diagDone(false, 'плата отвергла служебное сообщение: ' + why);
      this.emit('refused', why);
      this.emit('apply', { groupId: group, ok: false, text: 'плата отказала: ' + why });
      this.publish();
      return;
    }
    if (p.port === Mt.PORT_ADMIN) {
      this.log('← плата ответила на служебное сообщение'
        + (p.sessionPasskey ? ', ключ сеанса получен' : ', но БЕЗ ключа сеанса'));
      if (p.sessionPasskey) {
        this.passkey = p.sessionPasskey;
        this.passkeyAt = Date.now();
        this.diagDone(true, 'плата исполняет служебные команды и выдала ключ сеанса');
        this.flushPendingWrite('ключ получен');
      } else {
        this.diagDone(true, 'плата отвечает, но ключа сеанса не даёт — прошивка старее 2.5');
      }
      return;
    }

    // Пакет с чужим ключом устройство отдаёт нерасшифрованным. Молча его
    // выбрасывать неправильно: человек должен видеть, что сеть живая,
    // а он просто не в этом канале.
    if (p.encrypted && !p.text) {
      this.emit('traffic', p);
      return;
    }
    if (p.user) this.upsertNode({ num: p.from, user: p.user, position: null, snr: p.snr, lastHeard: nowSec() });
    if (p.position) this.upsertNode({ num: p.from, user: null, position: p.position, snr: p.snr, lastHeard: nowSec() });
    if (p.text == null) return;

    const direct = p.to !== Mt.BROADCAST && p.to === this.state.myNodeNum;
    this.addMessage({
      target: direct ? 'node:' + p.from : 'ch:' + p.channel,
      from: p.from,
      text: p.text,
      ts: p.rxTime ? p.rxTime * 1000 : Date.now(),
      rssi: p.rssi || null,
      snr: p.snr,
      hops: p.hopStart && p.hopLimit != null ? Math.max(0, p.hopStart - p.hopLimit) : 0,
      mine: p.from === this.state.myNodeNum,
      id: p.id,
    });
  }

  upsertNode(n) {
    const prev = this.state.nodes.find((x) => x.num === n.num);
    // Сведения приходят порциями: имя в одном пакете, координаты в другом.
    // Затирать имя пустотой из пакета с координатами нельзя.
    const merged = {
      num: n.num,
      user: n.user || (prev && prev.user) || null,
      position: n.position || (prev && prev.position) || null,
      snr: n.snr != null ? n.snr : (prev && prev.snr) || null,
      lastHeard: Math.max(n.lastHeard || 0, (prev && prev.lastHeard) || 0),
      battery: n.battery || (prev && prev.battery) || 0,
      hops: n.hops != null ? n.hops : (prev && prev.hops) || 0,
    };
    const list = this.state.nodes.filter((x) => x.num !== n.num).concat(merged);
    list.sort((a, b) => b.lastHeard - a.lastHeard);
    this.state = { ...this.state, nodes: list };
  }

  addMessage(m) {
    // Свои же сообщения возвращаются из эфира: устройство отдаёт клиенту всё,
    // что прошло радио, включая только что отправленное нами.
    const key = m.id ? 'id:' + m.id : [m.target, m.from, m.ts, m.text].join('|');
    if (this.seen.has(key)) return;
    this.seen.add(key);
    if (this.seen.size > 500) this.seen.delete(this.seen.values().next().value);
    const list = this.state.messages.concat(m).sort((a, b) => a.ts - b.ts);
    this.state = { ...this.state, messages: list };
    if (!m.mine) this.emit('message', m);
  }

  // ------------------------------------------------------------ действия

  sendText(target, text) {
    const id = (Math.floor(Math.random() * 0xfffffff) + 1) >>> 0;
    const node = target.startsWith('node:') ? parseInt(target.slice(5), 10) >>> 0 : null;
    const ch = target.startsWith('ch:') ? parseInt(target.slice(3), 10) : 0;
    const hopLimit = this.state.radio && this.state.radio.hopLimit ? this.state.radio.hopLimit : 3;
    this.send(MtCodec.textPacket({
      channel: node != null ? 0 : ch,
      to: node != null ? node : Mt.BROADCAST,
      text, id, hopLimit,
      wantAck: node != null,
    }));
    this.addMessage({
      target, from: this.state.myNodeNum, text, ts: Date.now(),
      rssi: null, snr: null, hops: 0, mine: true, id,
    });
    this.publish();
  }

  refresh() { this.requestConfig(); }

  // ------------------------------------------- общий вид для чата и настроек

  nodeName(numOrKey) {
    const num = typeof numOrKey === 'number' ? numOrKey : parseInt(String(numOrKey).replace('node:', ''), 10);
    const n = this.state.nodes.find((x) => x.num === (num >>> 0));
    if (n && n.user && n.user.longName) return n.user.longName;
    return '!' + (num >>> 0).toString(16).padStart(8, '0');
  }

  /** Список бесед: сначала каналы устройства, затем услышанные узлы. */
  chats() {
    const out = this.state.channels.filter((c) => c.enabled).map((c) => ({
      id: 'ch:' + c.index,
      icon: c.role === Mt.ROLE_PRIMARY ? '📡' : '#',
      title: c.name || (c.role === Mt.ROLE_PRIMARY ? 'Основной' : 'Канал ' + c.index),
      note: c.hasKey ? 'канал устройства · с ключом' : 'канал устройства · открытый',
      tag: 'CH' + c.index,
    }));
    for (const n of this.state.nodes) {
      if (n.num === this.state.myNodeNum) continue;
      out.push({
        id: 'node:' + n.num,
        icon: '👤',
        title: (n.user && n.user.longName) || this.nodeName(n.num),
        note: nodeNote(n),
        tag: (n.user && n.user.shortName) || '',
      });
    }
    return out;
  }

  messagesFor(id) { return this.state.messages.filter((m) => m.target === id); }

  info() {
    const s = this.state;
    const me = s.nodes.find((n) => n.num === s.myNodeNum);
    const name = (me && me.user && me.user.longName) || ('!' + (s.myNodeNum >>> 0).toString(16));
    const bits = [];
    if (s.meta && s.meta.firmware) bits.push('прошивка ' + s.meta.firmware);
    if (s.radio) {
      const f = this.operatingFreq();
      // Частота — первое, что человек ищет глазами. Пусть будет в шапке.
      bits.push(f.mhz ? f.mhz.toFixed(3) + ' МГц' : 'частота: ' + f.why);
      bits.push('регион ' + (MT_REGIONS[s.radio.region] || s.radio.region));
      bits.push(MT_PRESETS[s.radio.preset] || 'набор ' + s.radio.preset);
      bits.push(s.radio.txPower ? s.radio.txPower + ' дБм' : 'мощность по умолчанию');
    }
    bits.push('узлов ' + s.nodes.length);
    return { title: name + ' · Meshtastic', sub: bits.join(' · ') };
  }

  /** Настройки устройства — только чтение: это чужая сеть, мы в ней гости. */
  settings() {
    const s = this.state;
    const r = s.radio;
    if (!r) return [{ label: 'Настройки радио', value: 'устройство их ещё не прислало' }];
    const rf = MT_PRESET_RF[r.preset];
    const band = MT_REGION_BANDS[r.region];
    const f = this.operatingFreq();
    const freq = f.mhz ? f.mhz.toFixed(3) + ' МГц · ' + f.why : f.why;
    return [
      { label: 'Набор параметров', value: (MT_PRESETS[r.preset] || String(r.preset))
        + (rf ? ` · ${rf.bw} кГц · SF${rf.sf}` : ''),
        hint: r.usePreset ? '' : 'Устройство настроено вручную, набор не применяется.' },
      { label: 'Частота', value: freq },
      { label: 'Мощность', value: r.txPower ? r.txPower + ' дБм' : 'по умолчанию для региона',
        hint: band && r.txPower > band.dbm
          ? 'Выше предела ' + band.dbm + ' дБм для этого региона.' : '' },
      { label: 'Предел пересылок', value: String(r.hopLimit || 3) },
      { label: 'Передача', value: r.txEnabled ? 'разрешена' : 'ВЫКЛЮЧЕНА' },
      { label: 'Ограничение эфирного времени', value: r.overrideDuty ? 'снято вручную' : 'соблюдается' },
      { label: 'Каналов включено', value: String(s.channels.filter((c) => c.enabled).length) },
      // Номер узла — чтобы сверить с телефоном. Если он не совпадёт с тем, что
      // показывает родное приложение, значит программа адресует служебные
      // сообщения не тому узлу, и они законно уходят в никуда.
      (() => {
        const c = this.nodeNumCheck();
        return { label: 'Номер узла',
          value: hexNode(s.myNodeNum) + (c.known ? (c.ok ? '  ✓ сходится с именем платы'
            : '  ✗ ИМЯ ПЛАТЫ ГОВОРИТ …' + c.изИмени) : ''),
          hint: c.known && !c.ok
            ? 'Номер прочитан неверно — служебные сообщения уходят не тому узлу. '
              + 'Это ошибка программы.'
            : 'Должен совпадать с тем, что показывает приложение Meshtastic на телефоне.' };
      })(),
      { label: 'Регион', value: MT_REGIONS[r.region] || String(r.region),
        hint: r.region === 0
          ? 'Регион НЕ ЗАДАН. Пока он не выбран, плата не выходит в эфир, и часть её '
            + 'внутренних служб не запускается — это может мешать и правке настроек.' : '' },
      (() => {
        const m = this.managed();
        return { label: 'Управляемый узел',
          value: m.yes ? 'ДА (' + m.where + ')' : (m.known ? 'нет' : 'плата не сообщила'),
          hint: m.yes
            ? 'Плата запретила настройку с подключённого компьютера: правка отбрасывается '
              + 'ею молча. Снимается в приложении Meshtastic: Settings → Security → Managed.'
            : (m.known ? '' : 'Разделы, где хранится этот признак, плата не прислала.') };
      })(),
      ...(s.cfg && s.cfg.security ? [
        { label: 'Журнал платы в порт', value: s.cfg.security.debugLog ? 'включён' : 'выключен',
          hint: s.cfg.security.debugLog ? ''
            : 'Пока программа подключена, плата не печатает свой журнал — так она '
              + 'экономит общий с нами порт. Поэтому вкладка «Журнал» почти пуста, '
              + 'и это нормально.' },
        { label: 'Правка по отдельному каналу', value: s.cfg.security.adminChannel ? 'разрешена' : 'нет' },
        { label: 'Чужие ключи управления', value: s.cfg.security.hasAdminKey ? 'заданы' : 'нет' },
      ] : []),
    ];
  }

  // ------------------------------------------------------ изменение настроек
  //
  // Записывать настройки чужой сети — дело ответственное: неверный регион или
  // ключ канала выглядят как «сеть пропала», а причину человек будет искать
  // не там. Поэтому каждый раздел применяется отдельно и с предупреждением,
  // а не одной кнопкой «сохранить всё».

  enabledChannels() { return this.state.channels.filter((c) => c.enabled); }

  /**
   * Имя основного канала. От него зависит рабочая частота, когда слот не задан,
   * — поэтому берём именно основной, а не первый попавшийся.
   */
  primaryName() {
    const c = this.state.channels.find((x) => x.role === Mt.ROLE_PRIMARY)
      || this.state.channels.find((x) => x.index === 0);
    return c ? c.name : '';
  }

  /** Частота, на которой плата работает прямо сейчас. */
  operatingFreq() { return mtOperatingFreq(this.state.radio, this.primaryName()); }

  /** Первый свободный слот — в нём можно завести новый канал. */
  freeChannelSlot() {
    const busy = new Set(this.state.channels.filter((c) => c.enabled).map((c) => c.index));
    const total = Math.max(8, this.state.channels.length);
    for (let i = 0; i < total; i++) if (!busy.has(i)) return i;
    return -1;
  }

  groups() {
    const s = this.state;
    // Пока плату перечитывают, показываем прежние значения, а не пустоту:
    // они верны до тех пор, пока плата не сказала иного.
    if (!s.radio || !s.myNodeNum) return [];
    const r = s.radio;
    const me = s.nodes.find((n) => n.num === s.myNodeNum);
    const band = r ? MT_REGION_BANDS[r.region] : null;
    const out = [];

    out.push({
      id: 'diag',
      title: 'Проверка связи с платой',
      note: 'Если настройки не сохраняются, начните отсюда. Проверка посылает плате '
          + 'служебное сообщение и говорит, исполнила ли она его. Плата при этом '
          + 'ничего не меняет.',
      apply: 'Проверить',
      fields: [],
    });

    out.push({
      id: 'node',
      title: 'Имя узла',
      note: 'Как эту плату видят остальные в сети. Применяется сразу, без перезагрузки.',
      apply: 'Сохранить имя',
      fields: [
        { key: 'longName', label: 'Полное имя', type: 'text', maxlen: 39,
          value: (me && me.user && me.user.longName) || '' },
        { key: 'shortName', label: 'Короткое', type: 'text', maxlen: 4,
          value: (me && me.user && me.user.shortName) || '',
          hint: 'До четырёх знаков — столько влезает на экран платы и в подписи на карте.' },
      ],
    });

    if (r) {
      const now = this.operatingFreq();
      out.push({
        id: 'radio',
        title: 'Радио',
        head: now.mhz
          ? 'Работает на ' + now.mhz.toFixed(3) + ' МГц — ' + now.why
          : 'Рабочую частоту определить не удалось: ' + now.why,
        note: 'После применения плата перезагрузится сама — это её обычное поведение при '
            + 'смене настроек радио, а не сбой. Связь восстановится через несколько секунд.',
        warn: 'Эти настройки должны совпадать у всех, с кем вы хотите разговаривать. '
            + 'Разошлись — сеть для вас исчезнет, хотя все останутся в эфире.',
        apply: 'Применить настройки радио',
        fields: [
          { key: 'region', label: 'Регион', type: 'select', value: r.region,
            options: Object.keys(MT_REGIONS).map((k) => [+k, MT_REGIONS[k]]),
            hint: r.region === 0
              ? 'Регион не задан — плата НЕ передаёт ничего, пока он не выбран. Для России — «Россия».'
              : 'Определяет разрешённый участок и предел мощности.' },
          { key: 'preset', label: 'Набор параметров', type: 'select', value: r.preset,
            options: Object.keys(MT_PRESETS).map((k) => {
              const rf = MT_PRESET_RF[k];
              return [+k, MT_PRESETS[k] + (rf ? ` · ${rf.bw} кГц · SF${rf.sf}` : '')];
            }),
            hint: 'Медленнее — дальше, но дольше занимает эфир. Должен совпадать у всех.' },
          { key: 'txPower', label: 'Мощность', type: 'number', value: r.txPower || 0,
            min: 0, max: 30, unit: 'дБм',
            hint: band ? `Ноль — по умолчанию для региона. Предел здесь ${band.dbm} дБм.`
                       : 'Ноль — по умолчанию для региона.' },
          { key: 'hopLimit', label: 'Предел пересылок', type: 'number', value: r.hopLimit || 3,
            min: 1, max: 7,
            hint: 'Сколько раз сообщение могут передать дальше. Больше — дальше достаёт '
                + 'и сильнее забивает эфир.' },
          { key: 'channelNum', label: 'Частота (слот)', type: 'select', value: r.channelNum || 0,
            options: slotOptions(this),
            hint: 'Плата не настраивается на произвольную частоту: участок региона поделён '
                + 'на слоты шириной в полосу, и выбирается слот. «По имени канала» — '
                + 'значение по умолчанию: тогда слот определяет само название основного '
                + 'канала, и у всех с таким же названием он совпадёт.' },
          { key: 'overrideFreq', label: 'Перераспределить частоту', type: 'number',
            value: r.overrideFreq || 0, min: 0, max: 1000, step: 0.001, unit: 'МГц',
            hint: 'Ноль — частоту выбирает слот. Заданная здесь перекрывает и слот, '
                + 'и регион: следите сами, чтобы она была разрешена.' },
          { key: 'txEnabled', label: 'Передача', type: 'select',
            value: r.txEnabled ? 1 : 0,
            options: [[1, 'разрешена'], [0, 'выключена — только приём']] },
          { key: 'usePreset', label: 'Параметры', type: 'select', value: r.usePreset ? 1 : 0,
            options: [[1, 'из набора выше'], [0, 'заданы вручную ниже']],
            hint: 'Набор — это готовое сочетание полосы, скорости и кодирования. '
                + 'Вручную нужно только если вы точно знаете, зачем.' },
          { key: 'bandwidth', label: 'Полоса вручную', type: 'number',
            value: r.bandwidth || 0, min: 0, max: 500, unit: 'кГц' },
          { key: 'spreadFactor', label: 'Скорость вручную (SF)', type: 'number',
            value: r.spreadFactor || 0, min: 0, max: 12 },
          { key: 'codingRate', label: 'Кодирование вручную', type: 'number',
            value: r.codingRate || 0, min: 0, max: 8,
            hint: 'Три поля выше работают, только когда «Параметры» переключены на «вручную».' },
          { key: 'overrideDuty', label: 'Ограничение эфирного времени', type: 'select',
            value: r.overrideDuty ? 1 : 0,
            options: [[0, 'соблюдать'], [1, 'снять']],
            hint: 'В России на этом участке действует ограничение 10% времени. '
                + 'Снимать его — нарушение, кроме испытаний в экранированном помещении.' },
          { key: 'boostedGain', label: 'Усиление приёмника', type: 'select',
            value: r.boostedGain ? 1 : 0,
            options: [[1, 'повышенное'], [0, 'обычное']],
            hint: 'Повышенное усиление слышит дальше, но тянет чуть больше тока и '
                + 'сильнее ловит помехи. Работает только на приёмниках SX126x.' },
        ],
      });
    }

    const d = s.cfg && s.cfg.device;
    if (d) {
      out.push({
        id: 'device',
        title: 'Роль устройства',
        note: 'Определяет, пересылает ли узел чужие сообщения и как часто говорит сам.',
        warn: 'Ретранслятор и маршрутизатор занимают эфир за всех. Ставить их «на всякий '
            + 'случай» вредно: лишние пересылки забивают канал соседям.',
        apply: 'Применить роль',
        fields: [
          { key: 'role', label: 'Роль', type: 'select', value: d.role,
            options: Object.keys(MT_ROLES).map((k) => [+k, MT_ROLES[k]]) },
          { key: 'nodeInfoSecs', label: 'Как часто представляться', type: 'number',
            value: d.nodeInfoSecs || 0, min: 0, max: 86400, unit: 'с',
            hint: 'Ноль — как решит прошивка (обычно раз в три часа).' },
        ],
      });
    }

    const pos = s.cfg && s.cfg.position;
    if (pos) {
      out.push({
        id: 'position',
        title: 'Координаты',
        note: 'Как часто узел сообщает, где он, и откуда берёт координаты.',
        apply: 'Применить настройки координат',
        fields: [
          { key: 'gpsMode', label: 'Приёмник GPS', type: 'select', value: pos.gpsMode,
            options: Object.keys(MT_GPS_MODES).map((k) => [+k, MT_GPS_MODES[k]]) },
          { key: 'broadcastSecs', label: 'Передавать координаты раз в', type: 'number',
            value: pos.broadcastSecs || 0, min: 0, max: 86400, unit: 'с',
            hint: 'Ноль — как решит прошивка. Чаще — точнее на карте, но больше эфира.' },
          { key: 'smart', label: 'Умная передача', type: 'select', value: pos.smart ? 1 : 0,
            options: [[1, 'включена'], [0, 'выключена']],
            hint: 'Передавать координаты только когда узел заметно сдвинулся.' },
          { key: 'fixed', label: 'Постоянные координаты', type: 'select', value: pos.fixed ? 1 : 0,
            options: [[0, 'нет, брать с GPS'], [1, 'да, узел не двигается']],
            hint: 'Сами координаты задаются в родном приложении сети: команды для них '
                + 'мы не разбирали и наугад писать не будем.' },
          { key: 'gpsUpdateSecs', label: 'Опрашивать GPS раз в', type: 'number',
            value: pos.gpsUpdateSecs || 0, min: 0, max: 86400, unit: 'с' },
        ],
      });
    }

    const bt = s.cfg && s.cfg.bluetooth;
    if (bt) {
      out.push({
        id: 'bluetooth',
        title: 'Bluetooth',
        note: 'Связь платы с телефоном. К нашей программе отношения не имеет — она '
            + 'работает по кабелю.',
        warn: 'Выключив Bluetooth, вы отрежете плату от телефонного приложения. '
            + 'Вернуть обратно можно будет только отсюда или кнопками на плате.',
        apply: 'Применить Bluetooth',
        fields: [
          { key: 'enabled', label: 'Bluetooth', type: 'select', value: bt.enabled ? 1 : 0,
            options: [[1, 'включён'], [0, 'выключен']] },
          { key: 'mode', label: 'Подключение', type: 'select', value: bt.mode,
            options: Object.keys(MT_BT_MODES).map((k) => [+k, MT_BT_MODES[k]]) },
          { key: 'fixedPin', label: 'Постоянный ПИН', type: 'number', value: bt.fixedPin || 0,
            min: 0, max: 999999,
            hint: 'Работает только при выбранном «постоянный ПИН». Шесть цифр.' },
        ],
      });
    }

    const disp = s.cfg && s.cfg.display;
    if (disp) {
      out.push({
        id: 'display',
        title: 'Экран платы',
        note: 'Настройки экранчика на самой плате.',
        apply: 'Применить настройки экрана',
        fields: [
          { key: 'screenOnSecs', label: 'Гасить экран через', type: 'number',
            value: disp.screenOnSecs || 0, min: 0, max: 3600, unit: 'с',
            hint: 'Ноль — как решит прошивка. Экран — главный потребитель на батарее.' },
          { key: 'flip', label: 'Перевернуть изображение', type: 'select',
            value: disp.flip ? 1 : 0, options: [[0, 'нет'], [1, 'да']] },
          { key: 'units', label: 'Единицы', type: 'select', value: disp.units || 0,
            options: [[0, 'метрические'], [1, 'имперские']] },
          { key: 'clock12h', label: 'Часы', type: 'select', value: disp.clock12h ? 1 : 0,
            options: [[0, '24-часовые'], [1, '12-часовые']] },
        ],
      });
    }

    const free = this.freeChannelSlot();
    for (const c of this.enabledChannels()) out.push(this.channelGroup(c, false));
    if (free >= 0) {
      const empty = s.channels.find((x) => x.index === free);
      out.push(this.channelGroup(empty || { index: free, name: '', psk: null, role: 0 }, true));
    }
    return out;
  }

  channelGroup(c, isNew) {
    const primary = c.role === Mt.ROLE_PRIMARY;
    return {
      id: 'ch:' + c.index,
      title: isNew ? 'Новый канал (слот ' + c.index + ')'
                   : (primary ? 'Канал ' + c.index + ' — основной' : 'Канал ' + c.index),
      note: isNew
        ? 'Задайте название — слот включится. Ключ должен совпадать у всех участников канала.'
        : (primary
          ? 'Основной канал: по его имени и ключу плата выбирает частотный слот. '
            + 'Меняя его, вы уходите с той частоты, где сейчас все остальные.'
          : 'Название и ключ должны совпадать у всех участников канала.'),
      warn: isNew ? '' : 'Пустое название выключит этот канал.',
      apply: isNew ? 'Завести канал' : 'Сохранить канал',
      fields: [
        { key: 'name', label: 'Название', type: 'text', maxlen: 11, value: c.name || '' },
        { key: 'psk', label: 'Ключ', type: 'key', value: pskToText(c.psk),
          hint: pskDescribe(c.psk) + '. Пусто — без шифрования; слово «стандартный» — '
              + 'общеизвестный ключ; свой задаётся в base64 или шестнадцатерично.' },
      ],
    };
  }

  applyGroup(id, values) {
    if (id === 'diag') return this.selfTest();
    if (this.state.phase !== 'ready') {
      return { ok: false, why: 'плата ещё отдаёт свои настройки — дождитесь, пока в шапке '
        + 'появятся частота и регион' };
    }
    // Одна правка за раз. Наложение правок кончается тем, что перечитывание от
    // предыдущей начинается посреди следующей, а во время перечитывания плата
    // команды не принимает — и вторая правка молча пропадает.
    if (this.pendingWrite || this.pendingCheck) {
      return { ok: false, why: 'предыдущая правка ещё не завершилась — подождите ответа платы' };
    }
    const my = this.state.myNodeNum;
    if (!my) return { ok: false, why: 'номер своего узла неизвестен' };

    if (id === 'node') {
      const long = (values.longName || '').trim();
      const short = (values.shortName || '').trim();
      if (!long && !short) return { ok: false, why: 'имя не задано' };
      return this.queueWrite(id, [MtCodec.admSetOwner(long, short)], values);
    }

    if (id === 'radio') {
      const r = this.state.radio;
      if (!r || !r.raw) return { ok: false, why: 'настройки радио ещё не прочитаны' };
      const region = +values.region;
      const preset = +values.preset;
      const power = +values.txPower || 0;
      const hop = +values.hopLimit || 3;
      const band = MT_REGION_BANDS[region];
      if (band && power > band.dbm) {
        return { ok: false, why: `для этого региона предел ${band.dbm} дБм, а задано ${power}` };
      }
      if (hop < 1 || hop > 7) return { ok: false, why: 'предел пересылок бывает от 1 до 7' };

      const slot = Math.max(0, Math.round(+values.channelNum || 0));
      const own = +values.overrideFreq || 0;
      const usePreset = String(values.usePreset) !== '0';
      if (own && (own < 100 || own > 1000)) {
        return { ok: false, why: 'своя частота задаётся в мегагерцах, ожидается от 100 до 1000' };
      }
      if (!usePreset) {
        const bw = +values.bandwidth, sf = +values.spreadFactor, cr = +values.codingRate;
        if (!(bw > 0 && sf >= 5 && sf <= 12 && cr >= 5 && cr <= 8)) {
          return { ok: false, why: 'при ручных параметрах нужны полоса, SF от 5 до 12 и кодирование от 5 до 8' };
        }
      }

      // Правим исходные байты: поля, которых мы не разбираем, должны уцелеть.
      const lora = pbPatch(r.raw, {
        1: MtCodec.loraField.usePreset(usePreset),
        2: MtCodec.loraField.preset(preset),
        3: MtCodec.loraField.bandwidth(usePreset ? 0 : +values.bandwidth),
        4: MtCodec.loraField.spreadFactor(usePreset ? 0 : +values.spreadFactor),
        5: MtCodec.loraField.codingRate(usePreset ? 0 : +values.codingRate),
        7: MtCodec.loraField.region(region),
        8: MtCodec.loraField.hopLimit(hop),
        9: MtCodec.loraField.txEnabled(String(values.txEnabled) !== '0'),
        10: MtCodec.loraField.txPower(power),
        11: MtCodec.loraField.channelNum(slot),
        12: MtCodec.loraField.overrideDuty(String(values.overrideDuty) === '1'),
        13: MtCodec.loraField.boostedGain(String(values.boostedGain) === '1'),
        14: MtCodec.loraField.overrideFreq(own),
      });
      return this.queueWrite(id, [
        MtCodec.admBeginEdit(),
        MtCodec.admSetLora(lora),
        MtCodec.admCommitEdit(),
      ], values);
    }

    const section = this.sectionWrite(id, values);
    if (section) return section;

    if (id.startsWith('ch:')) {
      const index = parseInt(id.slice(3), 10);
      const prev = this.state.channels.find((c) => c.index === index);
      const name = (values.name || '').trim();
      const key = pskFromText(values.psk);
      if (key.err) return { ok: false, why: key.err };

      const wasPrimary = prev && prev.role === Mt.ROLE_PRIMARY;
      const role = name
        ? (wasPrimary || index === 0 ? Mt.ROLE_PRIMARY : Mt.ROLE_SECONDARY)
        : Mt.ROLE_DISABLED;
      if (!name && wasPrimary) {
        return { ok: false, why: 'основной канал выключить нельзя — у платы должен остаться хотя бы один' };
      }

      const settings = pbPatch(prev && prev.rawSettings ? prev.rawSettings : new Uint8Array(0), {
        2: MtCodec.chanField.psk(key.psk),
        3: MtCodec.chanField.name(name),
      });
      const channel = pbPatch(prev && prev.raw ? prev.raw : new Uint8Array(0), {
        1: MtCodec.chanField.index(index),
        2: MtCodec.chanField.settings(settings),
        3: MtCodec.chanField.role(role),
      });
      return this.queueWrite(id, [
        MtCodec.admBeginEdit(),
        MtCodec.admSetChannel(channel),
        MtCodec.admCommitEdit(),
      ], values);
    }
    return { ok: false, why: 'неизвестный раздел настроек' };
  }

  /** Разделы, устроенные одинаково: правим исходные байты и отправляем целиком. */
  sectionWrite(id, v) {
    const cfg = this.state.cfg || {};
    const on = (x) => String(x) === '1';
    let section = 0;
    let raw = null;
    let patch = null;

    if (id === 'device' && cfg.device) {
      section = Mt.CFG_DEVICE; raw = cfg.device.raw;
      patch = {
        1: MtCodec.deviceField.role(+v.role),
        7: MtCodec.deviceField.nodeInfoSecs(Math.max(0, +v.nodeInfoSecs || 0)),
      };
    } else if (id === 'position' && cfg.position) {
      section = Mt.CFG_POSITION; raw = cfg.position.raw;
      patch = {
        1: MtCodec.positionField.broadcastSecs(Math.max(0, +v.broadcastSecs || 0)),
        2: MtCodec.positionField.smart(on(v.smart)),
        3: MtCodec.positionField.fixed(on(v.fixed)),
        5: MtCodec.positionField.gpsUpdateSecs(Math.max(0, +v.gpsUpdateSecs || 0)),
        13: MtCodec.positionField.gpsMode(+v.gpsMode),
      };
    } else if (id === 'bluetooth' && cfg.bluetooth) {
      const pin = Math.round(+v.fixedPin || 0);
      if (String(v.mode) === '1' && (pin < 100000 || pin > 999999)) {
        return { ok: false, why: 'постоянный ПИН — это шесть цифр' };
      }
      section = Mt.CFG_BLUETOOTH; raw = cfg.bluetooth.raw;
      patch = {
        1: MtCodec.bluetoothField.enabled(on(v.enabled)),
        2: MtCodec.bluetoothField.mode(+v.mode),
        3: MtCodec.bluetoothField.fixedPin(pin),
      };
    } else if (id === 'display' && cfg.display) {
      section = Mt.CFG_DISPLAY; raw = cfg.display.raw;
      patch = {
        1: MtCodec.displayField.screenOnSecs(Math.max(0, +v.screenOnSecs || 0)),
        5: MtCodec.displayField.flip(on(v.flip)),
        6: MtCodec.displayField.units(+v.units),
        12: MtCodec.displayField.clock12h(on(v.clock12h)),
      };
    } else {
      return null;
    }

    return this.queueWrite(id, [
      MtCodec.admBeginEdit(),
      MtCodec.admSetConfig(section, pbPatch(raw, patch)),
      MtCodec.admCommitEdit(),
    ], v);
  }

  // ------------------------------------------------- разрешение на правку
  //
  // Прошивки с версии 2.5 не принимают запись настроек без ключа сеанса.
  // Ключ выдаётся в ответе на ЛЮБОЙ запрос и живёт около двух с половиной
  // минут. Поэтому перед каждой правкой мы спрашиваем настройки заново — не
  // ради них, а ради свежего ключа: просроченный ключ отвергается так же
  // молча, как и отсутствующий.

  passkeyFresh() {
    return !!this.passkey && (Date.now() - this.passkeyAt) < PASSKEY_TTL_MS;
  }

  requestPasskey() {
    const тело = MtCodec.adminPacket(this.state.myNodeNum,
      MtCodec.admGetConfigRequest(Mt.ADM_TYPE_LORA), rid());
    this.log('→ служебное сообщение: запрос настроек (порт 6, узлу '
      + hexNode(this.state.myNodeNum) + ')');
    // Печатаем кадр целиком. Если плата молчит, единственный способ отделить
    // «мы шлём не то» от «она не слушает» — посмотреть на сами байты.
    this.log('  кадр: ' + вХекс(MtCodec.wrap(тело)));
    this.send(тело);
  }

  // ------------------------------------------------------------- проверка
  //
  // Отдельная кнопка, потому что «ничего не происходит» — это не диагноз.
  // Проверка отвечает на один вопрос: исполняет ли плата служебные сообщения
  // вообще. Если нет — правка настроек невозможна в принципе, и искать надо
  // не в наших полях, а в том, что плата говорит о себе в журнале.

  /**
   * Проверка в два хода, и второй важнее первого.
   *
   * Ход первый: служебное сообщение (порт 6). Не ответила — сам по себе этот
   * факт ничего не объясняет: то ли плата не слышит нас вообще, то ли слышит,
   * но управление по этому каналу не принимает.
   *
   * Ход второй и решающий: обычный запрос настроек. Он идёт тем же путём и той
   * же дорогой, но НЕ служебным сообщением. Ответила на него — значит наши
   * команды до платы доходят и разбираются, и дело именно в служебном канале.
   * Не ответила и на него — плата нас не слышит вовсе, и настройки ни при чём.
   */
  selfTest() {
    if (this.state.phase !== 'ready') return { ok: false, why: 'плата ещё не готова' };
    if (!this.state.myNodeNum) return { ok: false, why: 'номер своего узла неизвестен' };

    // Сначала смотрим то, что плата уже сама о себе рассказала. Если она в
    // режиме «управляемого» узла, ждать ответа бессмысленно: прошивка
    // отбрасывает такую правку молча, и никакой опрос этого не покажет.
    if (this.managed().yes) {
      this.log('ПРОВЕРКА: плата в режиме «управляемого» узла — правка отсюда запрещена ею самой');
      return { ok: false, why: 'плата в режиме «управляемого» узла (is_managed): она намеренно '
        + 'игнорирует настройку с подключённого компьютера, молча и без ошибки. '
        + 'Снимается только в родном приложении Meshtastic — «Security» → «Managed».' };
    }

    const ном = this.nodeNumCheck();
    if (ном.known && !ном.ok) {
      this.log('ПРОВЕРКА: номер узла разошёлся с именем платы — ' + ном.наши
        + ' против ' + ном.изИмени);
      return { ok: false, why: 'номер узла прочитан неверно: плата зовёт себя «…'
        + ном.изИмени + '», а у программы получилось «…' + ном.наши + '». '
        + 'Служебные сообщения уходят не тому узлу — это и есть причина. '
        + 'Ошибка на моей стороне, пришлите эту строку.' };
    }

    this.diag = { t0: Date.now(), stage: 'admin', logAt: this.boardLog.length };
    this.log('ПРОВЕРКА НАЧАТА ------------------------------------------');
    this.log('  номер узла ' + hexNode(this.state.myNodeNum)
      + (ном.known ? ', имя платы подтверждает последние цифры' : ', сверить не с чем'));
    this.log('  ход 1: служебное сообщение (порт 6)');
    this.requestPasskey();
    clearTimeout(this.diagTimer);
    this.diagTimer = setTimeout(() => this.selfTestStage2(), 4000);
    return { ok: true, note: 'спрашиваю плату…' };
  }

  /**
   * Режим «управляемого» узла.
   *
   * Единственное место в их прошивке, где правка настроек с подключённого
   * компьютера отбрасывается МОЛЧА — без ответа и без ошибки. Всё остальное
   * либо исполняется, либо отвечает отказом.
   *
   * Признак живёт в двух разных разделах: у прошивок постарше — в разделе
   * устройства, у новых — в разделе безопасности. Смотреть надо оба: проверяя
   * только новое место, мы объявляли бы «не управляемый» плату, которая как
   * раз управляемая.
   */
  /**
   * Сверка номера узла с именем, которое плата дала себе сама.
   *
   * Прошивка составляет имя по умолчанию как «Meshtastic» плюс четыре
   * последние шестнадцатеричные цифры НАСТОЯЩЕГО номера узла. Это независимая
   * улика: если наш разобранный номер оканчивается иначе, значит служебные
   * сообщения уходят не тому узлу — и тогда всё сходится, ведь плата не
   * доставляет их себе, а отправляет в эфир неизвестному адресату. Ни ответа,
   * ни действия, ни ошибки.
   */
  nodeNumCheck() {
    const s = this.state;
    const me = s.nodes.find((n) => n.num === s.myNodeNum);
    const имя = (me && me.user && me.user.longName) || '';
    const m = /^Meshtastic\s+([0-9a-f]{4})$/i.exec(имя.trim());
    if (!m) return { known: false };
    const изИмени = m[1].toLowerCase();
    const наши = (s.myNodeNum >>> 0).toString(16).padStart(8, '0').slice(-4);
    return { known: true, ok: изИмени === наши, изИмени, наши };
  }

  managed() {
    const cfg = this.state.cfg || {};
    const sec = cfg.security, dev = cfg.device;
    if (sec && sec.isManaged) return { yes: true, where: 'раздел безопасности' };
    if (dev && dev.isManaged) return { yes: true, where: 'раздел устройства' };
    if (!sec && !dev) return { yes: false, known: false };
    return { yes: false, known: true };
  }

  selfTestStage2() {
    if (!this.diag) return;
    // Прежде чем идти дальше — спросим саму плату, что она об этом думает.
    const ж = this.разборЖурнала(this.diag.logAt);
    this.log('  что говорит плата: ' + ж.что);
    if (ж.ok === false) {
      const текст = ж.что;
      this.diag = null;
      clearTimeout(this.diagTimer);
      this.emit('apply', { groupId: 'diag', ok: false, text: текст });
      return;
    }
    this.diag.stage = 'config';
    this.diag.adminSilent = true;
    this.diag.дошло = ж.ok === true;
    this.log('  ход 1: ответа нет.');
    this.log('  ход 2: обычный запрос настроек — проверяю, слышит ли плата нас вообще');
    this.emit('apply', { groupId: 'diag', ok: false,
      text: 'на служебное не ответила, проверяю обычной командой…' });
    this.configTries = 0;
    this.requestConfig();
    clearTimeout(this.diagTimer);
    this.diagTimer = setTimeout(() => {
      if (!this.diag) return;
      this.diag = null;
      this.log('ПРОВЕРКА: плата молчит и на обычные команды. Она нас не слышит.');
      this.emit('apply', { groupId: 'diag', ok: false,
        text: 'плата не отвечает НИ НА ЧТО — она не принимает от программы ничего. '
            + 'Дело не в настройках: не проходит сама связь в сторону платы.' });
    }, 8000);
  }

  /** Второй ход удался: настройки пришли, а служебное сообщение осталось без ответа. */
  selfTestConfigCame() {
    if (!this.diag || this.diag.stage !== 'config') return;
    this.diag = null;
    clearTimeout(this.diagTimer);
    const дошло = this.diag && this.diag.дошло;
    const m = this.managed();
    this.log('ПРОВЕРКА: обычные команды плата исполняет, служебные — нет.'
      + (дошло ? ' Но пакет до неё ДОШЁЛ.' : ''));
    // Приговор конкретный, потому что в прошивке ровно один путь, на котором
    // правка с компьютера отбрасывается без ответа, — режим «управляемого» узла.
    const хвост = m.known
      ? 'В настройках платы этот режим НЕ отмечен, но других причин молчать у '
        + 'прошивки нет — проверьте его в приложении Meshtastic вручную: '
        + 'Settings → Security → Managed.'
      : 'Плата не прислала раздел, где хранится этот признак, поэтому проверьте '
        + 'сами: приложение Meshtastic → Settings → Security → Managed.';
    this.emit('apply', { groupId: 'diag', ok: false,
      text: (дошло ? 'пакет до платы ДОШЁЛ (это видно в её журнале), но она его не исполнила. '
                   : '')
          + 'связь исправна: обычные команды плата исполняет, а правку настроек — нет. '
          + 'В прошивке Meshtastic это делает ровно одно — режим «управляемого» узла '
          + '(is_managed): он заставляет плату отбрасывать настройку с подключённого '
          + 'компьютера молча, без ответа и без ошибки. ' + хвост });
  }

  diagDone(ok, text) {
    if (!this.diag) return;
    const мс = Date.now() - this.diag.t0;
    this.diag = null;
    clearTimeout(this.diagTimer);
    this.log('ПРОВЕРКА: ' + text + ' (за ' + мс + ' мс)');
    this.emit('apply', { groupId: 'diag', ok, text: text + ' — за ' + мс + ' мс' });
  }

  /**
   * Отправить накопленную правку. Ключ прикладываем, если он есть; если плата
   * его так и не прислала — пишем без ключа. Старым прошивкам он не нужен
   * вовсе, и отказываться от попытки было бы неправильно.
   */
  flushPendingWrite(why) {
    const w = this.pendingWrite;
    if (!w) return;
    this.pendingWrite = null;
    clearTimeout(this.passkeyTimer);

    const key = this.passkeyFresh() ? this.passkey : null;
    for (const msg of w.msgs) {
      this.send(MtCodec.adminPacket(this.state.myNodeNum,
        MtCodec.admSign(msg, key), rid()));
    }
    this.log('→ правка «' + w.groupId + '»: ' + w.msgs.length + ' служебных сообщения (' + why
      + (key ? ', с ключом сеанса' : ', без ключа сеанса') + ')');
    this.emit('apply', { groupId: w.groupId, ok: true,
      text: 'отправлено, жду ответа платы…' });

    // Проверять будем по тому, что плата пришлёт о себе после правки.
    this.pendingCheck = { groupId: w.groupId, values: w.values };
    this.rereadSoon();
  }

  /** Поставить правку в очередь и добыть свежий ключ. */
  queueWrite(groupId, msgs, values) {
    this.pendingWrite = { groupId, msgs, values };
    this.requestPasskey();
    clearTimeout(this.passkeyTimer);
    this.passkeyTimer = setTimeout(() => this.flushPendingWrite('ключа не дождались'),
      PASSKEY_WAIT_MS);
    return { ok: true, note: 'запрашиваю у платы разрешение на правку…' };
  }

  /**
   * Сверить, что правка легла. Это и есть ответ на вопрос «почему ничего не
   * меняется»: мы не верим слову «отправлено», а перечитываем плату и
   * сравниваем с тем, что просили.
   */
  verifyPendingCheck() {
    const c = this.pendingCheck;
    if (!c) return;
    this.pendingCheck = null;

    const g = this.groups().find((x) => x.id === c.groupId);
    if (!g) {
      this.emit('apply', { groupId: c.groupId, ok: false,
        text: 'не удалось перечитать: раздел с платы не пришёл' });
      return;
    }
    // Ручные полоса, скорость и кодирование не проверяем, когда включён
    // набор: плата их тогда обнуляет, и расхождение здесь законно.
    const skip = (c.values.usePreset === undefined || String(c.values.usePreset) === '1')
      ? ['bandwidth', 'spreadFactor', 'codingRate'] : [];

    const разошлись = [];
    for (const f of g.fields) {
      if (skip.includes(f.key)) continue;
      if (c.values[f.key] === undefined) continue;
      const было = String(c.values[f.key]).trim();
      const стало = String(f.value == null ? '' : f.value).trim();
      // Числа сравниваем по значению: «0» и «0.000» — одно и то же.
      // Допуск относительный, и не от лени: своя частота хранится 32-разрядным
      // числом с плавающей точкой, и 868.95 возвращается как 868.9500122.
      // Со строгим сравнением принятая правка объявлялась бы непринятой.
      const a = parseFloat(было), b = parseFloat(стало);
      const оба = !isNaN(a) && !isNaN(b);
      const допуск = Math.max(1e-6, Math.abs(a) * 1e-5);
      const равно = оба ? Math.abs(a - b) <= допуск : было === стало;
      if (!равно) {
        разошлись.push(f.label + ': просили «' + было
          + '», на плате «' + (оба ? +b.toPrecision(9) : стало) + '»');
      }
    }

    if (!разошлись.length) {
      this.emit('apply', { groupId: c.groupId, ok: true, text: 'плата приняла и подтвердила' });
    } else {
      this.emit('apply', { groupId: c.groupId, ok: false,
        text: 'плата не приняла — ' + разошлись.join('; ') });
      this.log('правка не легла: ' + разошлись.join('; '));
    }
  }

  /**
   * Перечитать настройки после правки. Плата на смене радио перезагружается
   * сама, и без повторного чтения окно ещё долго показывало бы прежние
   * значения — человек решил бы, что ничего не применилось.
   */
  rereadSoon() {
    clearTimeout(this.rereadTimer);
    this.rereadTimer = setTimeout(() => {
      if (this.connected) { this.configTries = 0; this.requestConfig(); }
    }, REREAD_AFTER_MS);
  }
}

function rid() { return (Math.floor(Math.random() * 0xfffffff) + 1) >>> 0; }

function hexNode(n) { return '!' + (n >>> 0).toString(16).padStart(8, '0'); }

function вХекс(a) {
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join(' ');
}

/**
 * Список частот, на которых плата может работать. Показываем мегагерцы, а не
 * номера слотов: номер человеку ни о чём не говорит, а частоту он ищет глазами
 * и сверяет с соседями.
 */
function slotOptions(link) {
  const r = link.state.radio;
  const rf = MT_PRESET_RF[r.preset];
  const bw = r.usePreset ? (rf && rf.bw) : r.bandwidth;
  const count = mtSlotCount(r.region, bw);
  const auto = link.operatingFreq();
  const out = [[0, r.channelNum
    ? 'по имени канала'
    : 'по имени канала' + (auto.mhz ? ` — сейчас ${auto.mhz.toFixed(3)} МГц` : '')]];
  for (let i = 1; i <= count; i++) {
    const f = mtSlotFreq(r.region, bw, i);
    out.push([i, f.toFixed(3) + ' МГц (слот ' + i + ')']);
  }
  if (!count) out[0][1] = 'частоты этого участка нам неизвестны';
  return out;
}

function nodeNote(n) {
  const bits = [];
  if (n.snr != null) bits.push('SNR ' + n.snr);
  if (n.hops) bits.push(n.hops + ' пересылк' + (n.hops === 1 ? 'а' : 'и'));
  else bits.push('напрямую');
  if (n.battery) bits.push('батарея ' + n.battery + '%');
  if (n.position) bits.push('есть координаты');
  return bits.join(' · ');
}

function nowSec() { return Math.floor(Date.now() / 1000); }
