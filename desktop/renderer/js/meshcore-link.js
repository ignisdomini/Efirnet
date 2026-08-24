// ============================================================================
//  MeshCore — связь с платой по USB и порядок разговора с ней.
//
//  Разделение то же, что у нашего модуля: транспорт отдельно, смысл отдельно.
//  Здесь очередь команд, порядок начальной загрузки и накопленное состояние.
//
//  Главное правило, выведенное на живом железе при работе над своей прошивкой:
//  команды отправляются ПО ОДНОЙ, следующая уходит только после ответа. Очередь
//  у платы рассчитана на четыре кадра и переполняется молча — потерянную
//  команду не отличить от неотвеченной.
// ============================================================================

import { Mc, McCodec, mcErrorText, mcWrap, McFramer } from './meshcore.js';

const TIMEOUT_MS = 5000;
/**
 * Сколько раз повторить представление. Открытие порта дёргает DTR, и плата на
 * ESP32 от этого перезагружается: первая команда уходит в загружающееся
 * устройство и пропадает. Плата на nRF52 не перезагружается, и повтор ей просто
 * не понадобится — лишним он не будет.
 */
const HELLO_TRIES = 5;
/** Сколько ключей сообщений помним ради отсева повторов. */
const DEDUP_MEMORY = 500;

export class MeshCoreLink extends EventTarget {
  constructor() {
    super();
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.framer = new McFramer();
    this.connected = false;

    this.queue = [];
    this.pending = null;
    this.helloTries = 0;
    this.channelToRead = 0;
    this.maxChannels = 8;
    this.seen = new Set();
    this.messagesWaiting = false;

    this.netId = 'meshcore';
    this.netTitle = 'MeshCore';

    this.state = {
      phase: 'idle',      // idle | hello | query | time | channels | contacts | ready
      self: null,
      device: null,
      channels: [],
      contacts: [],
      messages: [],
      batteryMv: 0,
      lastError: null,
    };
  }

  emit(name, detail) { this.dispatchEvent(new CustomEvent(name, { detail })); }
  log(line) { this.emit('log', line); }
  publish() { this.emit('state', this.state); }

  // ------------------------------------------------------------ соединение

  async connect(port) {
    // Порт может прийти уже выбранным (когда опознание идёт снаружи),
    // иначе спрашиваем сами.
    this.port = port || (await navigator.serial.requestPort());
    await this.port.open({ baudRate: 115200 });
    this.writer = this.port.writable.getWriter();
    this.connected = true;
    this.emit('open');
    this.readLoop();
    this.start();
    this.ticker = setInterval(() => this.tick(), 1000);
  }

  async disconnect() {
    clearInterval(this.ticker);
    this.connected = false;
    try { await this.reader?.cancel(); } catch (e) { /* порт уже закрыт */ }
    try { this.writer?.releaseLock(); } catch (e) { /* и это тоже */ }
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
        this.framer.feed(value, (f) => this.onFrame(McCodec.parse(f)), (l) => this.log(l));
      }
    } catch (e) {
      if (this.connected) this.log('связь оборвалась: ' + e.message);
    } finally {
      try { this.reader.releaseLock(); } catch (e) { /* уже отпущен */ }
      if (this.connected) this.disconnect();
    }
  }

  async send(bytes) {
    if (!this.writer) return;
    await this.writer.write(mcWrap(bytes));
  }

  // ------------------------------------------------------------ очередь

  enqueue(bytes, expect, tag) { this.queue.push({ bytes, expect, tag }); }

  pump() {
    if (this.pending || !this.queue.length) return;
    const cmd = this.queue.shift();
    this.pending = { cmd, deadline: Date.now() + TIMEOUT_MS };
    this.send(cmd.bytes);
  }

  /** Ждать кадр, ничего не отправляя: так удерживается поток карточек контактов. */
  waitFor(expect, tag) {
    this.pending = { cmd: { expect, tag }, deadline: Date.now() + TIMEOUT_MS };
  }

  tick() {
    if (!this.pending) { this.pump(); return; }
    if (Date.now() < this.pending.deadline) return;
    const tag = this.pending.cmd.tag;
    this.pending = null;
    this.state = { ...this.state, lastError: 'плата не ответила на «' + tag + '»' };
    // Начальную загрузку не бросаем: у старых прошивок часть команд просто
    // отсутствует, и застревать на этом навсегда нельзя.
    this.advancePastFailure();
    this.pump();
    this.publish();
  }

  // ------------------------------------------------------------ разговор

  start() {
    this.queue = [];
    this.pending = null;
    this.helloTries = 0;
    this.seen.clear();
    this.channelToRead = 0;
    this.messagesWaiting = false;
    this.state = { ...this.state, phase: 'hello', contacts: [], channels: [], messages: [] };
    this.enqueue(McCodec.appStart('EFIRNET'), [Mc.RESP_SELF_INFO], 'представление');
    this.pump();
    this.publish();
  }

  onFrame(f) {
    // Уведомления приходят когда угодно и ответом на команду не являются.
    // Спутать их — значит снять с ожидания не ту команду и разъехаться
    // с платой на всю оставшуюся сессию.
    if (this.handlePush(f)) { this.pump(); this.publish(); return; }

    const code = codeOf(f);
    if (this.pending && this.pending.cmd.expect.includes(code)) this.pending = null;

    this.apply(f);
    this.pump();
    this.publish();
  }

  handlePush(f) {
    switch (f.type) {
      case 'msgWaiting':
        // Забирать почту во время загрузки нельзя: придёт кадр с номером канала,
        // о котором мы ещё ничего не знаем.
        if (this.state.phase === 'ready') this.keepSyncing(); else this.messagesWaiting = true;
        return true;
      case 'newAdvert':
        this.upsertContact(f.contact);
        return true;
      case 'advert':
      case 'delivered':
      case 'rfLog':
        return true;
      default:
        return false;
    }
  }

  apply(f) {
    const s = this.state;
    switch (f.type) {
      case 'selfInfo':
        this.state = { ...s, self: f.info, phase: 'query' };
        this.enqueue(McCodec.deviceQuery(), [Mc.RESP_DEVICE_INFO], 'модель платы');
        break;

      case 'deviceInfo':
        // Число слотов каналов зависит от платы: читать фиксированные восемь
        // на плате с четырьмя значит получить четыре ошибки на пустом месте.
        if (f.info.maxChannels >= 1 && f.info.maxChannels <= 64) this.maxChannels = f.info.maxChannels;
        this.state = { ...s, device: f.info, phase: 'time' };
        this.enqueue(McCodec.setDeviceTime(Math.floor(Date.now() / 1000)),
          [Mc.RESP_OK, Mc.RESP_ERR], 'установка часов');
        break;

      case 'ok':
        if (s.phase === 'time') this.startReadingChannels();
        break;

      case 'channelInfo': {
        const list = s.channels.filter((c) => c.index !== f.channel.index).concat(f.channel);
        list.sort((a, b) => a.index - b.index);
        this.state = { ...s, channels: list };
        this.channelToRead++;
        if (this.channelToRead < this.maxChannels) {
          this.enqueue(McCodec.getChannel(this.channelToRead),
            [Mc.RESP_CHANNEL_INFO, Mc.RESP_ERR], 'канал ' + this.channelToRead);
        } else {
          this.state = { ...this.state, phase: 'contacts' };
          this.enqueue(McCodec.getContacts(), [Mc.RESP_CONTACTS_START], 'список узлов');
        }
        break;
      }

      case 'contactsStart':
        // Дальше пойдёт поток карточек. Держим сессию занятой до конца списка:
        // иначе следующая команда уедет плате посреди выгрузки, а она
        // обслуживает по одной и ответит «команда сейчас неуместна».
        this.waitFor([Mc.RESP_END_OF_CONTACTS], 'выгрузка узлов');
        break;

      case 'contact':
        this.upsertContact(f.contact);
        // Карточки приезжают потоком и ответом не считаются — только продлевают
        // ожидание конца списка.
        if (this.pending) this.pending.deadline = Date.now() + TIMEOUT_MS;
        break;

      case 'contactsEnd':
        this.enterReady();
        break;

      case 'channelMsg':
        this.addMessage({
          channel: f.channel, peer: '', text: f.text, author: f.author, ts: f.ts * 1000,
          snr: f.snr, hops: f.hops, mine: false,
        });
        this.keepSyncing();
        break;

      case 'contactMsg':
        this.addMessage({
          channel: null, peer: f.peer, text: f.text, ts: f.ts * 1000,
          snr: f.snr, hops: f.hops, mine: false,
        });
        this.keepSyncing();
        break;

      case 'battery':
        this.state = { ...s, batteryMv: f.mv };
        break;

      case 'err':
        this.state = { ...s, lastError: mcErrorText(f.code) };
        this.advancePastFailure();
        break;

      case 'malformed':
        this.state = { ...s, lastError: 'битый кадр: ' + f.reason };
        break;

      default:
        break;
    }
  }

  enterReady() {
    this.state = { ...this.state, phase: 'ready' };
    if (this.messagesWaiting) { this.messagesWaiting = false; this.keepSyncing(); }
  }

  startReadingChannels() {
    this.channelToRead = 0;
    this.state = { ...this.state, phase: 'channels' };
    this.enqueue(McCodec.getChannel(0), [Mc.RESP_CHANNEL_INFO, Mc.RESP_ERR], 'канал 0');
  }

  keepSyncing() {
    this.enqueue(McCodec.syncNextMessage(), [
      Mc.RESP_CHANNEL_MSG, Mc.RESP_CHANNEL_MSG_V3,
      Mc.RESP_CONTACT_MSG, Mc.RESP_CONTACT_MSG_V3,
      Mc.RESP_CHANNEL_DATA, Mc.RESP_NO_MORE_MESSAGES,
    ], 'чтение сообщения');
  }

  /** Шаг вперёд, когда текущий не удался — по таймауту или по отказу платы. */
  advancePastFailure() {
    switch (this.state.phase) {
      case 'hello':
        // Без сведений о плате идти дальше некуда: неизвестно даже, MeshCore ли
        // это. Но молчание в первые секунды — это почти наверняка перезагрузка
        // от DTR, а не чужая сеть. Поэтому сначала повторяем, и только исчерпав
        // попытки, говорим прямо.
        if (++this.helloTries < HELLO_TRIES) {
          this.state = { ...this.state, lastError: null };
          this.enqueue(McCodec.appStart('EFIRNET'), [Mc.RESP_SELF_INFO], 'представление');
        } else {
          this.state = {
            ...this.state,
            lastError: 'плата не отвечает на язык MeshCore — возможно, это устройство другой сети',
          };
        }
        break;
      case 'query':
        this.state = { ...this.state, phase: 'time' };
        this.enqueue(McCodec.setDeviceTime(Math.floor(Date.now() / 1000)),
          [Mc.RESP_OK, Mc.RESP_ERR], 'установка часов');
        break;
      case 'time':
        this.startReadingChannels();
        break;
      case 'channels':
        this.channelToRead++;
        if (this.channelToRead < this.maxChannels) {
          this.enqueue(McCodec.getChannel(this.channelToRead),
            [Mc.RESP_CHANNEL_INFO, Mc.RESP_ERR], 'канал ' + this.channelToRead);
        } else {
          this.state = { ...this.state, phase: 'contacts' };
          this.enqueue(McCodec.getContacts(), [Mc.RESP_CONTACTS_START], 'список узлов');
        }
        break;
      case 'contacts':
        this.enterReady();
        break;
      default:
        break;
    }
  }

  upsertContact(c) {
    const list = this.state.contacts.filter((x) => x.key !== c.key).concat(c);
    list.sort((a, b) => b.lastAdvert - a.lastAdvert);
    this.state = { ...this.state, contacts: list };
  }

  addMessage(m) {
    // Общий для всех сетей признак беседы: по нему чат раскладывает сообщения,
    // не зная, чем канал MeshCore отличается от канала Meshtastic.
    m.target = m.channel != null ? 'ch:' + m.channel : 'node:' + m.peer;
    // Плата может отдать одно и то же сообщение дважды: при повторной
    // синхронизации после разрыва или когда уведомление и опрос сработали разом.
    const key = [m.channel, m.peer, m.ts, m.text].join('|');
    if (this.seen.has(key)) return;
    this.seen.add(key);
    if (this.seen.size > DEDUP_MEMORY) this.seen.delete(this.seen.values().next().value);
    const list = this.state.messages.concat(m).sort((a, b) => a.ts - b.ts);
    this.state = { ...this.state, messages: list };
    if (!m.mine) this.emit('message', m);
  }

  // ------------------------------------------- общий вид для чата и настроек

  /**
   * Как назвать отправителя. У личного сообщения есть начало ключа — по нему
   * ищем карточку; у сообщения в канал есть только подпись в тексте.
   */
  nodeName(m) {
    if (m && m.author) return m.author;
    const pre = m && (m.peer || (typeof m === 'string' ? m : ''));
    if (!pre) return 'без подписи';
    const c = this.state.contacts.find((x) => x.key.slice(0, 12) === pre);
    return c && c.name ? c.name : pre.slice(0, 8);
  }

  /** Список бесед: каналы платы, затем известные ей узлы. */
  chats() {
    const out = this.state.channels
      .filter((c) => !c.empty)
      .map((c) => ({
        id: 'ch:' + c.index,
        icon: c.index === 0 ? '📡' : '#',
        title: c.name || (c.index === 0 ? 'Общий' : 'Канал ' + c.index),
        note: 'канал платы · общий ключ',
        tag: 'CH' + c.index,
      }));
    for (const c of this.state.contacts) {
      out.push({
        id: 'node:' + c.key.slice(0, 12),
        icon: c.kind === 2 ? '🗼' : '👤',
        title: c.name || c.key.slice(0, 8),
        note: contactNote(c),
        tag: '',
      });
    }
    return out;
  }

  messagesFor(id) { return this.state.messages.filter((m) => m.target === id); }

  /** Найти карточку по признаку беседы: для отправки нужен ключ, а не имя. */
  contactByTarget(id) {
    const pre = id.replace('node:', '');
    return this.state.contacts.find((c) => c.key.slice(0, 12) === pre) || null;
  }

  sendText(target, text) {
    if (target.startsWith('ch:')) {
      this.sendChannelText(parseInt(target.slice(3), 10), text);
      return true;
    }
    const c = this.contactByTarget(target);
    if (!c) return false;
    this.sendDirectText(c, text);
    return true;
  }

  info() {
    const s = this.state;
    const name = (s.self && s.self.name) || 'плата MeshCore';
    const bits = [];
    if (s.device && s.device.model) bits.push(s.device.model);
    if (s.device && s.device.version) bits.push('прошивка ' + s.device.version);
    if (s.self) bits.push(s.self.freqMhz.toFixed(3) + ' МГц');
    if (s.batteryMv) bits.push((s.batteryMv / 1000).toFixed(2) + ' В');
    bits.push('узлов ' + s.contacts.length);
    return { title: name + ' · MeshCore', sub: bits.join(' · ') };
  }

  /** Настройки платы — только чтение: это чужая сеть, мы в ней гости. */
  settings() {
    const s = this.state;
    if (!s.self) return [{ label: 'Настройки радио', value: 'плата их ещё не прислала' }];
    const inRu = s.self.freqMhz >= 868.7 && s.self.freqMhz <= 869.2;
    return [
      { label: 'Частота', value: s.self.freqMhz.toFixed(3) + ' МГц',
        hint: inRu ? '' : 'Вне российского участка 868.7–869.2 МГц: приём разрешён, '
          + 'передача — нет. Настройка меняется в приложении MeshCore.' },
      { label: 'Полоса', value: s.self.bwKhz.toFixed(1) + ' кГц' },
      { label: 'Скорость', value: 'SF' + s.self.sf + ' · CR 4:' + s.self.cr },
      { label: 'Мощность', value: s.self.txPower + ' дБм из ' + s.self.maxTxPower + ' возможных' },
      { label: 'Ключ узла', value: s.self.key.slice(0, 16) + '…' },
      { label: 'Каналов занято', value: String(s.channels.filter((c) => !c.empty).length)
        + ' из ' + (s.device && s.device.maxChannels ? s.device.maxChannels : this.maxChannels) },
      { label: 'Узлов в памяти', value: String(s.contacts.length)
        + (s.device && s.device.maxContacts ? ' из ' + s.device.maxContacts : '') },
    ];
  }

  // ------------------------------------------------------ изменение настроек

  freeChannelSlot() {
    const busy = new Set(this.state.channels.filter((c) => !c.empty).map((c) => c.index));
    for (let i = 0; i < this.maxChannels; i++) if (!busy.has(i)) return i;
    return -1;
  }

  groups() {
    const s = this.state;
    if (s.phase !== 'ready' || !s.self) return [];
    const out = [];

    out.push({
      id: 'node',
      title: 'Имя узла',
      note: 'Под этим именем плата объявляет о себе соседям. Применяется сразу.',
      apply: 'Сохранить имя',
      fields: [
        { key: 'name', label: 'Имя', type: 'text', maxlen: 31, value: s.self.name || '' },
      ],
    });

    const inRu = s.self.freqMhz >= 868.7 && s.self.freqMhz <= 869.2;
    out.push({
      id: 'radio',
      title: 'Радио',
      note: 'Читается и пишется прямо в плату. Перезагрузка не нужна.',
      warn: 'Эти настройки должны совпадать у всех, с кем вы разговариваете: разошлись — '
          + 'сеть для вас исчезнет, хотя все останутся в эфире.'
          + (inRu ? '' : ' Сейчас плата стоит вне российского участка 868.7–869.2 МГц: '
                       + 'слушать там можно, передавать — нет.'),
      apply: 'Применить настройки радио',
      fields: [
        { key: 'freq', label: 'Частота', type: 'number', value: s.self.freqMhz,
          min: 150, max: 2500, step: 0.001, unit: 'МГц',
          hint: 'В России разрешено 868.7–869.2 МГц. У MeshCore по умолчанию 869.618 — '
              + 'это вне участка.' },
        { key: 'bw', label: 'Полоса', type: 'select', value: s.self.bwKhz,
          options: [[7.8, '7.8 кГц'], [10.4, '10.4 кГц'], [15.6, '15.6 кГц'], [20.8, '20.8 кГц'],
            [31.25, '31.25 кГц'], [41.7, '41.7 кГц'], [62.5, '62.5 кГц'], [125, '125 кГц'],
            [250, '250 кГц'], [500, '500 кГц']],
          hint: 'Уже полоса — дальше связь, но медленнее и требовательнее к точности частоты.' },
        { key: 'sf', label: 'Скорость (SF)', type: 'number', value: s.self.sf, min: 5, max: 12,
          hint: 'Больше — дальше и медленнее. SF12 занимает эфир в разы дольше SF7.' },
        { key: 'cr', label: 'Кодовая скорость', type: 'select', value: s.self.cr,
          options: [[5, '4:5'], [6, '4:6'], [7, '4:7'], [8, '4:8']] },
        { key: 'txPower', label: 'Мощность', type: 'number', value: s.self.txPower,
          min: -9, max: s.self.maxTxPower || 22, unit: 'дБм',
          hint: 'Плата допускает до ' + (s.self.maxTxPower || 22) + ' дБм. В России для '
              + 'этого участка предел 25 мВт, это 14 дБм.' },
      ],
    });

    out.push({
      id: 'geo',
      title: 'Координаты узла',
      note: 'Плата сообщает их соседям вместе с объявлением о себе. Ставятся вручную: '
          + 'приёмника GPS у большинства плат MeshCore нет.',
      apply: 'Сохранить координаты',
      fields: [
        { key: 'lat', label: 'Широта', type: 'number', value: s.self.lat == null ? 0 : s.self.lat,
          min: -90, max: 90, step: 0.000001,
          hint: 'Ноль означает «не сообщать». Для Москвы это примерно 55.7558.' },
        { key: 'lon', label: 'Долгота', type: 'number', value: s.self.lon == null ? 0 : s.self.lon,
          min: -180, max: 180, step: 0.000001 },
      ],
    });

    out.push({
      id: 'other',
      title: 'Прочее',
      note: 'ПИН нужен для подключения к плате по Bluetooth — к нашей программе он '
          + 'отношения не имеет, она работает по кабелю.',
      apply: 'Применить',
      fields: [
        { key: 'pin', label: 'ПИН Bluetooth', type: 'number',
          value: (s.device && s.device.blePin) || 0, min: 0, max: 999999,
          hint: 'Ноль — без ПИНа. Иначе ровно шесть цифр.' },
        { key: 'manualAdd', label: 'Новые узлы', type: 'select',
          value: s.self.manualAdd ? 1 : 0,
          options: [[0, 'добавлять самостоятельно'], [1, 'спрашивать меня']],
          hint: 'Правила объявления координат и режимы телеметрии эта плата тоже хранит, '
              + 'но их числовые значения по исходнику прошивки однозначно не читаются — '
              + 'мы переносим их как есть, не трогая. Меняются в родном приложении сети.' },
      ],
    });

    const free = this.freeChannelSlot();
    for (const c of s.channels.filter((x) => !x.empty)) out.push(this.channelGroup(c, false));
    if (free >= 0) out.push(this.channelGroup({ index: free, name: '', secret: null }, true));
    return out;
  }

  channelGroup(c, isNew) {
    return {
      id: 'ch:' + c.index,
      title: isNew ? 'Новый канал (слот ' + c.index + ')' : 'Канал ' + c.index
        + (c.name ? ' — ' + c.name : ''),
      note: isNew
        ? 'Задайте название и ключ — слот займётся. Оба должны совпадать у всех участников.'
        : 'Название и ключ должны совпадать у всех участников канала.',
      warn: isNew ? '' : 'Пустое название освободит слот.',
      apply: isNew ? 'Завести канал' : 'Сохранить канал',
      fields: [
        { key: 'name', label: 'Название', type: 'text', maxlen: 31, value: c.name || '' },
        { key: 'psk', label: 'Ключ', type: 'key', keyBytes: 16,
          value: c.secret && c.secret.some((b) => b) ? hexOf(c.secret) : '',
          hint: 'Ровно 16 байт: 32 знака шестнадцатерично или base64. Пусто — ключ обнулится, '
              + 'и канал сможет прочитать любой.' },
      ],
    };
  }

  applyGroup(id, values) {
    if (this.state.phase !== 'ready') return { ok: false, why: 'плата ещё не готова' };

    if (id === 'node') {
      const name = (values.name || '').trim();
      if (!name) return { ok: false, why: 'имя не задано' };
      this.enqueue(McCodec.setName(name), [Mc.RESP_OK, Mc.RESP_ERR], 'имя узла');
      this.pump();
      return { ok: true, note: 'имя отправлено плате' };
    }

    if (id === 'radio') {
      const freq = +values.freq, bw = +values.bw, sf = +values.sf, cr = +values.cr;
      const power = Math.round(+values.txPower);
      // Проверяем здесь же, а не полагаемся на плату: её отказ приходит одним
      // числом «неверный аргумент», по которому не понять, что именно не так.
      if (!(freq >= 150 && freq <= 2500)) return { ok: false, why: 'частота бывает от 150 до 2500 МГц' };
      if (!(bw >= 7 && bw <= 500)) return { ok: false, why: 'полоса бывает от 7 до 500 кГц' };
      if (!(sf >= 5 && sf <= 12)) return { ok: false, why: 'SF бывает от 5 до 12' };
      if (!(cr >= 5 && cr <= 8)) return { ok: false, why: 'кодовая скорость бывает от 4:5 до 4:8' };
      const maxP = this.state.self.maxTxPower || 22;
      if (power < -9 || power > maxP) {
        return { ok: false, why: `мощность бывает от -9 до ${maxP} дБм для этой платы` };
      }
      this.enqueue(McCodec.setRadio(freq, bw, sf, cr), [Mc.RESP_OK, Mc.RESP_ERR], 'настройки радио');
      this.enqueue(McCodec.setTxPower(power), [Mc.RESP_OK, Mc.RESP_ERR], 'мощность');
      // Перечитываем: плата могла принять не всё, и показывать надо её состояние.
      this.enqueue(McCodec.appStart('EFIRNET'), [Mc.RESP_SELF_INFO], 'перечитывание');
      this.pump();
      return { ok: true, note: 'настройки радио отправлены плате' };
    }

    if (id === 'geo') {
      const lat = +values.lat, lon = +values.lon;
      if (!(lat >= -90 && lat <= 90)) return { ok: false, why: 'широта бывает от -90 до 90' };
      if (!(lon >= -180 && lon <= 180)) return { ok: false, why: 'долгота бывает от -180 до 180' };
      this.enqueue(McCodec.setLatLon(lat, lon), [Mc.RESP_OK, Mc.RESP_ERR], 'координаты');
      this.enqueue(McCodec.appStart('EFIRNET'), [Mc.RESP_SELF_INFO], 'перечитывание');
      this.pump();
      return { ok: true, note: 'координаты отправлены плате' };
    }

    if (id === 'other') {
      const pin = Math.round(+values.pin || 0);
      if (pin !== 0 && (pin < 100000 || pin > 999999)) {
        return { ok: false, why: 'ПИН — это ноль или ровно шесть цифр' };
      }
      const me = this.state.self;
      this.enqueue(McCodec.setDevicePin(pin), [Mc.RESP_OK, Mc.RESP_ERR], 'ПИН');
      // Непонятые нами поля отправляем ровно теми, какими прочитали.
      this.enqueue(McCodec.setOtherParams({
        manualAdd: String(values.manualAdd) === '1',
        telemetryByte: me.telemetryByte || 0,
        advertLocPolicy: me.advertLocPolicy || 0,
        multiAcks: me.multiAcks || 0,
      }), [Mc.RESP_OK, Mc.RESP_ERR], 'прочие настройки');
      this.enqueue(McCodec.deviceQuery(), [Mc.RESP_DEVICE_INFO], 'перечитывание');
      this.pump();
      return { ok: true, note: 'отправлено плате' };
    }

    if (id.startsWith('ch:')) {
      const index = parseInt(id.slice(3), 10);
      const name = (values.name || '').trim();
      const key = keyBytes16(values.psk);
      if (key.err) return { ok: false, why: key.err };
      this.enqueue(McCodec.setChannel(index, name, key.bytes),
        [Mc.RESP_OK, Mc.RESP_ERR], 'канал ' + index);
      this.enqueue(McCodec.getChannel(index), [Mc.RESP_CHANNEL_INFO, Mc.RESP_ERR],
        'перечитывание канала ' + index);
      this.pump();
      return { ok: true, note: name ? 'канал отправлен плате' : 'слот освобождён' };
    }
    return { ok: false, why: 'неизвестный раздел настроек' };
  }

  // ------------------------------------------------------------ действия

  sendChannelText(index, text) {
    const ts = Math.floor(Date.now() / 1000);
    // Имя приставкой к тексту — единственный способ подписаться в канале
    // MeshCore. Без него остальные увидят сообщение ниоткуда.
    const me = this.state.self && this.state.self.name;
    const wire = me ? me + ': ' + text : text;
    this.enqueue(McCodec.sendChannelText(index, wire, ts), [Mc.RESP_SENT, Mc.RESP_ERR],
      'отправка в канал ' + index);
    this.addMessage({ channel: index, peer: '', text, ts: ts * 1000, snr: null, hops: 0, mine: true });
    this.pump();
    this.publish();
  }

  sendDirectText(contact, text) {
    const ts = Math.floor(Date.now() / 1000);
    this.enqueue(McCodec.sendDirectText(contact.keyPrefix, text, ts), [Mc.RESP_SENT, Mc.RESP_ERR],
      'личное сообщение');
    this.addMessage({ channel: null, peer: contact.key.slice(0, 12), text,
      ts: ts * 1000, snr: null, hops: 0, mine: true });
    this.pump();
    this.publish();
  }

  refreshContacts() { this.enqueue(McCodec.getContacts(), [Mc.RESP_CONTACTS_START], 'список узлов'); this.pump(); }
  refreshBattery() { this.enqueue(McCodec.getBattery(), [Mc.RESP_BATT], 'батарея'); this.pump(); }
  announce() { this.enqueue(McCodec.sendSelfAdvert(), [Mc.RESP_OK, Mc.RESP_ERR], 'объявление о себе'); this.pump(); }
  reboot() { this.enqueue(McCodec.reboot(), [Mc.RESP_OK, Mc.RESP_ERR], 'перезагрузка'); this.pump(); }
}

function hexOf(a) { return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join(''); }

/**
 * Ключ канала MeshCore — ровно шестнадцать байт. Принимаем и шестнадцатеричную
 * запись, и base64: ключи ходят между людьми в обоих видах, и заставлять
 * переводить одно в другое — верный способ получить неверный ключ.
 */
function keyBytes16(text) {
  const t = String(text || '').trim();
  if (!t) return { bytes: new Uint8Array(16) };
  if (/^[0-9a-f]{32}$/i.test(t)) {
    const out = new Uint8Array(16);
    for (let i = 0; i < 16; i++) out[i] = parseInt(t.substr(i * 2, 2), 16);
    return { bytes: out };
  }
  const b64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = t.replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor(clean.length * 3 / 4));
  let bits = 0, acc = 0, at = 0;
  for (const ch of clean) {
    const v = b64.indexOf(ch);
    if (v < 0) return { err: 'ключ не разобран' };
    acc = (acc << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out[at++] = (acc >> bits) & 0xff; }
  }
  if (at !== 16) return { err: 'ключ должен быть ровно 16 байт (получилось ' + at + ')' };
  return { bytes: out.subarray(0, 16) };
}

function contactNote(c) {
  const bits = [];
  bits.push(c.hops ? c.hops + ' пересылк' + (c.hops === 1 ? 'а' : 'и') : 'напрямую');
  if (c.lastAdvert) {
    const mins = Math.round((Date.now() / 1000 - c.lastAdvert) / 60);
    bits.push(mins < 1 ? 'только что' : mins < 60 ? mins + ' мин назад'
      : Math.round(mins / 60) + ' ч назад');
  }
  if (c.lat != null) bits.push('есть координаты');
  return bits.join(' · ');
}

function codeOf(f) {
  return ({
    ok: Mc.RESP_OK, err: Mc.RESP_ERR,
    contactsStart: Mc.RESP_CONTACTS_START, contact: Mc.RESP_CONTACT, contactsEnd: Mc.RESP_END_OF_CONTACTS,
    selfInfo: Mc.RESP_SELF_INFO, sent: Mc.RESP_SENT, time: Mc.RESP_CURR_TIME,
    noMore: Mc.RESP_NO_MORE_MESSAGES, battery: Mc.RESP_BATT, deviceInfo: Mc.RESP_DEVICE_INFO,
    channelInfo: Mc.RESP_CHANNEL_INFO, channelMsg: Mc.RESP_CHANNEL_MSG, contactMsg: Mc.RESP_CONTACT_MSG,
    advert: Mc.PUSH_ADVERT, newAdvert: Mc.PUSH_NEW_ADVERT, msgWaiting: Mc.PUSH_MSG_WAITING,
    delivered: Mc.PUSH_SEND_CONFIRMED,
  })[f.type] ?? (f.code ?? -1);
}
