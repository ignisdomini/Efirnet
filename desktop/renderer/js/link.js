// ЭФИРНЕТ — связь с модулем по USB.
//
// По этому же порту прошивка печатает человекочитаемые логи, поэтому кадры
// закодированы COBS и обрамлены нулевым байтом: внутри кадра нуля быть не может,
// в тексте лога — тоже, значит ноль однозначно означает границу. Всё, что между
// границами не разбирается как кадр, показываем как строку журнала.

import { Proto, serialize, parse } from './proto.js';

function cobsEncode(input) {
  const out = new Uint8Array(input.length + Math.ceil(input.length / 254) + 2);
  let codeIndex = 0, write = 1, code = 1;
  for (const b of input) {
    if (b === 0) {
      out[codeIndex] = code;
      codeIndex = write++;
      code = 1;
    } else {
      out[write++] = b;
      if (++code === 0xFF) {
        out[codeIndex] = code;
        codeIndex = write++;
        code = 1;
      }
    }
  }
  out[codeIndex] = code;
  return out.subarray(0, write);
}

function cobsDecode(input) {
  const out = new Uint8Array(input.length);
  let read = 0, write = 0;
  while (read < input.length) {
    const code = input[read++];
    if (code === 0) return null;
    for (let i = 1; i < code; i++) {
      if (read >= input.length) return null;
      out[write++] = input[read++];
    }
    if (code !== 0xFF && read < input.length) out[write++] = 0;
  }
  return out.subarray(0, write);
}

export class ModuleLink extends EventTarget {
  constructor() {
    super();
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.buf = [];          // накопитель между нулевыми байтами
    this.text = '';         // недособранная строка лога
    this.status = null;
    this.connected = false;
  }

  emit(name, detail) { this.dispatchEvent(new CustomEvent(name, { detail })); }

  async connect() {
    // requestPort поднимает выбор порта: список приезжает в главный процесс,
    // а тот показывает его в нашем же окне.
    this.port = await navigator.serial.requestPort();

    // Открываем с повторами: сразу после прошивки или перезагрузки платы
    // мост USB-UART на секунду пропадает и появляется заново, и первая попытка
    // упирается в «Failed to open serial port». Одна ошибка тут не повод
    // заставлять человека жать кнопку ещё раз.
    let lastErr = null;
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        await this.port.open({ baudRate: 115200 });
        lastErr = null;
        break;
      } catch (e) {
        lastErr = e;
        this.emit('log', { line: `[USB] попытка ${attempt}: порт не открылся, жду…` });
        await new Promise((r) => setTimeout(r, 800));
      }
    }
    if (lastErr) throw lastErr;

    this.writer = this.port.writable.getWriter();
    this.connected = true;
    this.emit('state', { connected: true });

    this.readLoop();

    // Открытие порта дёргает DTR, и плата от этого перезагружается — первые
    // две секунды она грузится и ничего не слышит. Поэтому не один запрос,
    // а периодический: он же служит признаком «клиент на связи», который
    // прошивка проверяет с окном в 15 секунд и без которого статус не шлёт.
    const ping = () => { this.sendJson({ cmd: 'hello' }).catch(() => {}); };
    ping();
    this.keepalive = setInterval(ping, 5000);
  }

  async disconnect() {
    this.connected = false;
    if (this.keepalive) { clearInterval(this.keepalive); this.keepalive = null; }
    try { if (this.reader) await this.reader.cancel(); } catch (e) { /* порт уже закрыт */ }
    try { if (this.writer) this.writer.releaseLock(); } catch (e) { /* тоже нормально */ }
    try { if (this.port) await this.port.close(); } catch (e) { /* и это */ }
    this.port = this.reader = this.writer = null;
    this.status = null;
    this.emit('state', { connected: false });
  }

  async readLoop() {
    this.reader = this.port.readable.getReader();
    try {
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) break;
        this.feed(value);
      }
    } catch (e) {
      this.emit('log', { line: `[USB] чтение прервано: ${e.message}`, err: true });
    } finally {
      try { this.reader.releaseLock(); } catch (e) { /* уже отпущен */ }
      if (this.connected) {
        this.connected = false;
        if (this.keepalive) { clearInterval(this.keepalive); this.keepalive = null; }
        this.emit('state', { connected: false });
      }
    }
  }

  feed(chunk) {
    for (const b of chunk) {
      if (b === 0) {
        this.flushBlock();
      } else {
        this.buf.push(b);
        // Разумный предел: кадр длиннее максимального — это мусор из лога.
        if (this.buf.length > Proto.FRAME_MAX + 64) this.flushText();
      }
    }
  }

  flushText() {
    // Блок оказался не кадром — значит это лог. Разбиваем по строкам.
    const s = new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(this.buf));
    this.buf = [];
    this.text += s;
    let i;
    while ((i = this.text.indexOf('\n')) >= 0) {
      const line = this.text.slice(0, i).replace(/\r$/, '');
      this.text = this.text.slice(i + 1);
      if (line.trim()) this.emit('log', { line, err: /ошибк|error|не отвечает/i.test(line) });
    }
  }

  flushBlock() {
    if (!this.buf.length) return;
    const raw = new Uint8Array(this.buf);
    const plain = cobsDecode(raw);
    if (!plain || plain.length < 1) { this.flushText(); return; }

    const kind = plain[0];
    const body = plain.subarray(1);
    if (kind === Proto.KIND_PACKET) {
      const p = parse(body);
      this.buf = [];
      if (p) this.emit('packet', p); else this.flushTextFrom(raw);
      return;
    }
    if (kind === Proto.KIND_JSON) {
      let obj = null;
      try { obj = JSON.parse(new TextDecoder().decode(body)); } catch (e) { obj = null; }
      this.buf = [];
      if (!obj) { this.flushTextFrom(raw); return; }
      if (obj.ev) this.emit('event', obj);
      else { this.status = obj; this.emit('status', obj); }
      return;
    }
    this.flushText();
  }

  /** Блок выглядел кадром, но не разобрался — вернём его в журнал как текст. */
  flushTextFrom(raw) {
    this.buf = Array.from(raw);
    this.flushText();
  }

  async sendFrame(kind, data) {
    if (!this.writer) throw new Error('модуль не подключён');
    const plain = new Uint8Array(data.length + 1);
    plain[0] = kind;
    plain.set(data, 1);
    const enc = cobsEncode(plain);
    const out = new Uint8Array(enc.length + 2);
    out[0] = 0;
    out.set(enc, 1);
    out[out.length - 1] = 0;
    await this.writer.write(out);
  }

  sendJson(obj) {
    return this.sendFrame(Proto.KIND_JSON, new TextEncoder().encode(JSON.stringify(obj)));
  }

  sendPacket(p) {
    return this.sendFrame(Proto.KIND_PACKET, serialize(p));
  }
}
