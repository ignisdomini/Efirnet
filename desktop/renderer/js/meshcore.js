// ============================================================================
//  MeshCore — companion-протокол по USB.
//
//  Программа разговаривает с чужой платой её языком: прошивку на ней не меняем,
//  она остаётся узлом своей сети. Отсюда и ограничения — набор возможностей
//  здесь ровно тот, что даёт их прошивка, а не наш.
//
//  Источники: docs/companion_protocol.md и examples/companion_radio/MyMesh.cpp
//  из github.com/meshcore-dev/MeshCore (MIT). Числовые коды взяты из прошивки:
//  документация помечена авторами как «ещё в разработке», описывает восьмую
//  часть команд, а формата карточки контакта в ней нет вовсе.
//
//  По кабелю кадр обрамляется длиной: от нас '<' и два байта длины, от платы
//  '>' и два байта. Ноль внутри кадра при этом допустим — в отличие от нашего
//  протокола, где границу задаёт нулевой байт.
// ============================================================================

export const Mc = {
  // ---- команды ----
  CMD_APP_START: 1,
  CMD_SEND_TXT_MSG: 2,
  CMD_SEND_CHANNEL_TXT_MSG: 3,
  CMD_GET_CONTACTS: 4,
  CMD_GET_DEVICE_TIME: 5,
  CMD_SET_DEVICE_TIME: 6,
  CMD_SEND_SELF_ADVERT: 7,
  CMD_SET_ADVERT_NAME: 8,
  CMD_SYNC_NEXT_MESSAGE: 10,
  CMD_SET_RADIO_PARAMS: 11,
  CMD_SET_RADIO_TX_POWER: 12,
  CMD_REBOOT: 19,
  CMD_GET_BATT_AND_STORAGE: 20,
  CMD_DEVICE_QUERY: 22,
  CMD_SET_ADVERT_LATLON: 14,
  CMD_SET_TUNING_PARAMS: 21,
  CMD_GET_CHANNEL: 31,
  CMD_SET_CHANNEL: 32,
  CMD_SET_DEVICE_PIN: 37,
  CMD_SET_OTHER_PARAMS: 38,

  // ---- ответы ----
  RESP_OK: 0,
  RESP_ERR: 1,
  RESP_CONTACTS_START: 2,
  RESP_CONTACT: 3,
  RESP_END_OF_CONTACTS: 4,
  RESP_SELF_INFO: 5,
  RESP_SENT: 6,
  RESP_CONTACT_MSG: 7,
  RESP_CHANNEL_MSG: 8,
  RESP_CURR_TIME: 9,
  RESP_NO_MORE_MESSAGES: 10,
  RESP_BATT: 12,
  RESP_DEVICE_INFO: 13,
  RESP_CONTACT_MSG_V3: 16,
  RESP_CHANNEL_MSG_V3: 17,
  RESP_CHANNEL_INFO: 18,
  RESP_CHANNEL_DATA: 27,

  // ---- уведомления: приходят когда угодно, без запроса ----
  PUSH_ADVERT: 0x80,
  PUSH_PATH_UPDATED: 0x81,
  PUSH_SEND_CONFIRMED: 0x82,
  PUSH_MSG_WAITING: 0x83,
  PUSH_LOG_RX: 0x88,
  PUSH_NEW_ADVERT: 0x8a,

  // ---- размеры ----
  PUB_KEY: 32,
  KEY_PREFIX: 6,      // столько байт ключа едет в заголовке сообщения
  MAX_PATH: 64,
  NAME: 32,
  SECRET: 16,
  MAX_TEXT: 133,      // дальше прошивка обрежет сама

  TXT_PLAIN: 0,
  TXT_CLI: 1,
  TXT_SIGNED: 2,
};

Mc.CONTACT_FRAME = 1 + Mc.PUB_KEY + 3 + Mc.MAX_PATH + Mc.NAME + 16;

export function mcErrorText(code) {
  return ({
    1: 'плата не знает такой команды',
    2: 'не найдено',
    3: 'очередь платы переполнена',
    4: 'команда сейчас неуместна',
    5: 'ошибка хранилища платы',
    6: 'неверный аргумент',
  })[code] || ('ошибка ' + code);
}

// ------------------------------------------------------------------ мелочи

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8');

function u32(v) {
  return new Uint8Array([v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff]);
}
/** То же, но для чисел со знаком: координаты южнее экватора отрицательны. */
function i32(v) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setInt32(0, v | 0, true);
  return b;
}
function rdU16(a, i) { return a[i] | (a[i + 1] << 8); }
function rdU32(a, i) { return (a[i] | (a[i + 1] << 8) | (a[i + 2] << 16) | (a[i + 3] << 24)) >>> 0; }
function rdI32(a, i) { return rdU32(a, i) | 0; }

/** Координаты — целые микроградусы. Ноль означает «не сообщал», а не экватор. */
function coord(raw) { return raw === 0 ? null : raw / 1e6; }

/** SNR едет знаковым байтом, умноженным на четыре. */
function snrOf(b) { return ((b & 0x80) ? b - 256 : b) / 4; }

function fixedStr(a, at, size) {
  let end = at;
  const lim = Math.min(at + size, a.length);
  while (end < lim && a[end] !== 0) end++;
  return dec.decode(a.subarray(at, end));
}

function hex(a) { return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join(''); }

/**
 * Обрезка по границе символа. Наивный срез по байтам разрубил бы кириллическую
 * букву пополам, и на чужой плате вместо неё встал бы вопросительный знак.
 */
function cutUtf8(text, maxBytes) {
  const full = enc.encode(text);
  if (full.length <= maxBytes) return full;
  let cut = maxBytes;
  while (cut > 0 && (full[cut] & 0xc0) === 0x80) cut--;
  return full.subarray(0, cut);
}

function concat(...parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// ------------------------------------------------------------ сборка команд

export const McCodec = {
  /** Первая команда после подключения. Имя видно в журнале чужой платы. */
  appStart(appName = 'EFIRNET') {
    // Байты 1..7 зарезервированы: прошивка их не смотрит, но и не терпит их отсутствия.
    return concat(new Uint8Array([Mc.CMD_APP_START, 0, 0, 0, 0, 0, 0, 0]), enc.encode(appName));
  },
  deviceQuery(appProtoVersion = 3) {
    return new Uint8Array([Mc.CMD_DEVICE_QUERY, appProtoVersion]);
  },
  /**
   * Часы платы. Ставить обязательно: время отправителя едет в каждом сообщении,
   * и по нему же работает защита от повтора. Плата с уплывшими часами получает
   * от сети сообщения «из будущего» и отбрасывает их.
   */
  setDeviceTime(epochSec) {
    return concat(new Uint8Array([Mc.CMD_SET_DEVICE_TIME]), u32(epochSec));
  },
  getContacts(since) {
    return since == null
      ? new Uint8Array([Mc.CMD_GET_CONTACTS])
      : concat(new Uint8Array([Mc.CMD_GET_CONTACTS]), u32(since));
  },
  getChannel(index) { return new Uint8Array([Mc.CMD_GET_CHANNEL, index]); },
  syncNextMessage() { return new Uint8Array([Mc.CMD_SYNC_NEXT_MESSAGE]); },
  getBattery() { return new Uint8Array([Mc.CMD_GET_BATT_AND_STORAGE]); },
  sendSelfAdvert(flood = false) {
    return new Uint8Array([Mc.CMD_SEND_SELF_ADVERT, flood ? 1 : 0]);
  },
  reboot() { return new Uint8Array([Mc.CMD_REBOOT]); },

  /** Имя узла. Прошивка берёт не больше 31 байта. */
  setName(name) {
    return concat(new Uint8Array([Mc.CMD_SET_ADVERT_NAME]), cutUtf8(name, 31));
  },

  /**
   * Настройки радио. Частота и полоса едут умноженными на тысячу: прошивка
   * делит их обратно на 1000.0 и получает мегагерцы и килогерцы
   * (проверено по её исходнику — на глаз тут ошибиться очень легко).
   */
  setRadio(freqMhz, bwKhz, sf, cr) {
    return concat(
      new Uint8Array([Mc.CMD_SET_RADIO_PARAMS]),
      u32(Math.round(freqMhz * 1000)),
      u32(Math.round(bwKhz * 1000)),
      new Uint8Array([sf & 0xff, cr & 0xff]),
    );
  },

  setTxPower(dbm) {
    return new Uint8Array([Mc.CMD_SET_RADIO_TX_POWER, dbm & 0xff]);
  },

  /** Координаты узла — целые микроградусы со знаком. */
  setLatLon(lat, lon) {
    return concat(
      new Uint8Array([Mc.CMD_SET_ADVERT_LATLON]),
      i32(Math.round(lat * 1e6)),
      i32(Math.round(lon * 1e6)),
    );
  },

  /** ПИН для подключения по Bluetooth: ноль или ровно шесть цифр. */
  setDevicePin(pin) {
    return concat(new Uint8Array([Mc.CMD_SET_DEVICE_PIN]), u32(pin >>> 0));
  },

  /**
   * Прочие настройки. Кадр общий для нескольких значений, и менять мы умеем
   * не все: правила объявления координат и режимы телеметрии закодированы
   * числами, смысл которых по исходнику однозначно не читается. Поэтому их
   * переносим как есть — угадать и записать наугад хуже, чем не трогать.
   */
  setOtherParams({ manualAdd, telemetryByte, advertLocPolicy, multiAcks }) {
    return new Uint8Array([
      Mc.CMD_SET_OTHER_PARAMS,
      manualAdd ? 1 : 0,
      telemetryByte & 0xff,
      advertLocPolicy & 0xff,
      multiAcks & 0xff,
    ]);
  },

  /** Канал: номер, название в 32 байтах и ключ ровно в 16. */
  setChannel(index, name, secret16) {
    const out = new Uint8Array(50);
    out[0] = Mc.CMD_SET_CHANNEL;
    out[1] = index & 0xff;
    out.set(cutUtf8(name, 31), 2);
    out.set(secret16.subarray(0, 16), 34);
    return out;
  },

  sendChannelText(index, text, epochSec) {
    return concat(
      new Uint8Array([Mc.CMD_SEND_CHANNEL_TXT_MSG, Mc.TXT_PLAIN, index]),
      u32(epochSec),
      cutUtf8(text, Mc.MAX_TEXT),
    );
  },

  /** Личное сообщение адресуется шестью байтами ключа: полный ключ в эфир не едет. */
  sendDirectText(keyPrefix, text, epochSec, attempt = 0) {
    return concat(
      new Uint8Array([Mc.CMD_SEND_TXT_MSG, Mc.TXT_PLAIN, attempt]),
      u32(epochSec),
      keyPrefix.subarray(0, Mc.KEY_PREFIX),
      cutUtf8(text, Mc.MAX_TEXT),
    );
  },

  // ------------------------------------------------------------ разбор

  parse(f) {
    if (!f || !f.length) return { type: 'malformed', reason: 'пустой кадр' };
    const code = f[0];
    const short = (n, what) =>
      f.length < n ? { type: 'malformed', code, reason: what + ': нужно ' + n + ' Б, пришло ' + f.length } : null;

    switch (code) {
      case Mc.RESP_OK:
        return { type: 'ok', value: f.length >= 5 ? rdU32(f, 1) : null };
      case Mc.RESP_ERR:
        return { type: 'err', code: f.length >= 2 ? f[1] : 0 };
      case Mc.RESP_CONTACTS_START:
        return short(5, 'начало списка') || { type: 'contactsStart', total: rdU32(f, 1) };
      case Mc.RESP_END_OF_CONTACTS:
        return short(5, 'конец списка') || { type: 'contactsEnd', lastMod: rdU32(f, 1) };
      case Mc.RESP_CONTACT:
        return short(Mc.CONTACT_FRAME, 'контакт') || { type: 'contact', contact: parseContact(f) };
      case Mc.PUSH_NEW_ADVERT:
        return short(Mc.CONTACT_FRAME, 'новый узел') || { type: 'newAdvert', contact: parseContact(f) };
      case Mc.PUSH_ADVERT:
        return short(1 + Mc.PUB_KEY, 'объявление') || { type: 'advert', key: hex(f.subarray(1, 1 + Mc.PUB_KEY)) };
      case Mc.RESP_SELF_INFO:
        return short(58, 'сведения о плате') || { type: 'selfInfo', info: parseSelfInfo(f) };
      case Mc.RESP_SENT:
        return short(10, 'подтверждение отправки')
          || { type: 'sent', flood: f[1] === 1, tag: rdU32(f, 2), timeoutMs: rdU32(f, 6) };
      case Mc.RESP_CURR_TIME:
        return short(5, 'время платы') || { type: 'time', epochSec: rdU32(f, 1) };
      case Mc.RESP_NO_MORE_MESSAGES:
        return { type: 'noMore' };
      case Mc.PUSH_MSG_WAITING:
        return { type: 'msgWaiting' };
      case Mc.PUSH_SEND_CONFIRMED:
        return { type: 'delivered', ack: hex(f.subarray(1, 7)) };
      case Mc.RESP_BATT:
        return short(3, 'батарея') || {
          type: 'battery',
          mv: rdU16(f, 1),
          usedKb: f.length >= 11 ? rdU32(f, 3) : 0,
          totalKb: f.length >= 11 ? rdU32(f, 7) : 0,
        };
      case Mc.RESP_DEVICE_INFO:
        return short(2, 'сведения об устройстве') || { type: 'deviceInfo', info: parseDeviceInfo(f) };
      case Mc.RESP_CHANNEL_INFO:
        return short(2 + Mc.NAME + Mc.SECRET, 'канал') || {
          type: 'channelInfo',
          channel: {
            index: f[1],
            name: fixedStr(f, 2, Mc.NAME),
            secret: f.subarray(2 + Mc.NAME, 2 + Mc.NAME + Mc.SECRET),
            get empty() { return this.name === '' && this.secret.every((b) => b === 0); },
          },
        };
      case Mc.RESP_CHANNEL_MSG:
      case Mc.RESP_CHANNEL_MSG_V3:
        return parseChannelMsg(f, code === Mc.RESP_CHANNEL_MSG_V3);
      case Mc.RESP_CONTACT_MSG:
      case Mc.RESP_CONTACT_MSG_V3:
        return parseContactMsg(f, code === Mc.RESP_CONTACT_MSG_V3);
      case Mc.PUSH_LOG_RX:
        return { type: 'rfLog' };
      default:
        return { type: 'unknown', code };
    }
  },
};

function parseContact(f) {
  let i = 1;
  const key = f.subarray(i, i + Mc.PUB_KEY); i += Mc.PUB_KEY;
  const kind = f[i++];
  const flags = f[i++];
  const pathLen = f[i++];
  const path = f.subarray(i, i + Mc.MAX_PATH); i += Mc.MAX_PATH;
  const name = fixedStr(f, i, Mc.NAME); i += Mc.NAME;
  const lastAdvert = rdU32(f, i); i += 4;
  const lat = coord(rdI32(f, i)); i += 4;
  const lon = coord(rdI32(f, i)); i += 4;
  const lastMod = rdU32(f, i);
  return {
    key: hex(key),
    keyPrefix: key.subarray(0, Mc.KEY_PREFIX),
    kind, flags,
    hops: pathLen > 0 && pathLen !== 0xff ? pathLen : 0,
    path: path.subarray(0, Math.min(pathLen, Mc.MAX_PATH)),
    name, lastAdvert, lat, lon, lastMod,
  };
}

function parseSelfInfo(f) {
  let i = 1;
  const advType = f[i++], tx = f[i++], maxTx = f[i++];
  const key = f.subarray(i, i + Mc.PUB_KEY); i += Mc.PUB_KEY;
  const lat = coord(rdI32(f, i)); i += 4;
  const lon = coord(rdI32(f, i)); i += 4;
  // Четыре байта, порядок сверен с исходником прошивки: подтверждения,
  // правило объявления координат, режимы телеметрии и ручное добавление.
  const multiAcks = f[i++];
  const advertLocPolicy = f[i++];
  const telemetryByte = f[i++];
  const manualAdd = f[i++];
  const freq = rdU32(f, i) / 1000; i += 4;
  const bw = rdU32(f, i) / 1000; i += 4;
  const sf = f[i++], cr = f[i++];
  const name = i < f.length ? dec.decode(f.subarray(i)).replace(/\0+$/, '').trim() : '';
  return {
    advType, txPower: tx, maxTxPower: maxTx, key: hex(key), lat, lon,
    multiAcks, advertLocPolicy, telemetryByte, manualAdd,
    freqMhz: freq, bwKhz: bw, sf, cr, name,
  };
}

function parseDeviceInfo(f) {
  const ver = f[1];
  // Старые прошивки шлют только версию: поля добавлялись по мере её роста.
  if (ver < 3 || f.length < 80) return { fwVersion: ver };
  return {
    fwVersion: ver,
    maxContacts: f[2] * 2,
    maxChannels: f[3],
    blePin: rdU32(f, 4),
    fwBuild: fixedStr(f, 8, 12),
    model: fixedStr(f, 20, 40),
    version: fixedStr(f, 60, 20),
  };
}

function parseChannelMsg(f, v3) {
  let i = 1, snr = null;
  if (v3) { snr = snrOf(f[1]); i += 3; }       // байт SNR плюс два зарезервированных
  if (f.length < i + 7) return { type: 'malformed', reason: 'сообщение канала обрезано' };
  const channel = f[i], pathLen = f[i + 1], txtType = f[i + 2];
  const ts = rdU32(f, i + 3);
  const raw = dec.decode(f.subarray(i + 7)).replace(/\s+$/, '');
  const { author, text } = splitAuthor(raw);
  return { type: 'channelMsg', channel, hops: pathLen === 0xff ? 0 : pathLen, txtType, ts, text, author, snr };
}

/**
 * Имя отправителя в сообщении канала.
 *
 * Поля для него в протоколе нет — и это не упущение: канал у MeshCore общий,
 * подписи нет ни у кого, и отправитель просто ставит своё имя приставкой к
 * тексту. Так делают их собственные приложения, и мы обязаны делать так же:
 * иначе наши сообщения придут к ним безымянными, а их — с именем, приклеенным
 * к первому слову.
 *
 * Верить такой подписи нельзя (её ставит кто угодно какую угодно), поэтому
 * дальше по коду она — имя для показа, а не признак отправителя.
 */
export function splitAuthor(raw) {
  const at = raw.indexOf(': ');
  if (at > 0 && at <= NAME_MAX && raw.indexOf('\n') === -1) {
    return { author: raw.slice(0, at), text: raw.slice(at + 2) };
  }
  return { author: null, text: raw };
}
const NAME_MAX = 32;

function parseContactMsg(f, v3) {
  let i = 1, snr = null;
  if (v3) { snr = snrOf(f[1]); i += 3; }
  if (f.length < i + Mc.KEY_PREFIX + 6) return { type: 'malformed', reason: 'личное сообщение обрезано' };
  const prefix = f.subarray(i, i + Mc.KEY_PREFIX); i += Mc.KEY_PREFIX;
  const pathLen = f[i], txtType = f[i + 1];
  const ts = rdU32(f, i + 2);
  i += 6;
  // У подписанного сообщения перед текстом идут четыре байта подписи. Не пропустив
  // их, мы показали бы человеку мусор в начале строки.
  if (txtType === Mc.TXT_SIGNED) i += 4;
  const text = i <= f.length ? dec.decode(f.subarray(i)).replace(/\s+$/, '') : '';
  return { type: 'contactMsg', peer: hex(prefix), hops: pathLen === 0xff ? 0 : pathLen, txtType, ts, text, snr };
}

// ---------------------------------------------------- обрамление по кабелю

/** Кадр к плате: '<' и длина двумя байтами. */
export function mcWrap(payload) {
  return concat(new Uint8Array([0x3c, payload.length & 0xff, (payload.length >> 8) & 0xff]), payload);
}

/**
 * Разборщик потока от платы. Кадр начинается с '>', дальше длина двумя байтами.
 * Всё, что вне кадров, — обычный текст журнала прошивки, его отдаём отдельно:
 * выбрасывать нельзя, именно он объясняет, что пошло не так.
 */
export class McFramer {
  constructor() { this.buf = new Uint8Array(0); this.text = ''; }

  feed(chunk, onFrame, onLog) {
    const merged = concat(this.buf, chunk);
    let at = 0;
    for (;;) {
      const start = merged.indexOf(0x3e, at);          // '>'
      if (start < 0) { this.flushText(merged.subarray(at), onLog); at = merged.length; break; }
      if (start > at) this.flushText(merged.subarray(at, start), onLog);
      if (merged.length < start + 3) { at = start; break; }
      const len = merged[start + 1] | (merged[start + 2] << 8);
      if (len > 4096) { at = start + 1; continue; }    // не наш байт, ищем дальше
      if (merged.length < start + 3 + len) { at = start; break; }
      onFrame(merged.subarray(start + 3, start + 3 + len));
      at = start + 3 + len;
    }
    this.buf = merged.subarray(at);
  }

  flushText(bytes, onLog) {
    if (!bytes.length || !onLog) return;
    this.text += dec.decode(bytes, { stream: true });
    const lines = this.text.split(/\r?\n/);
    this.text = lines.pop();
    lines.filter((l) => l.trim()).forEach(onLog);
  }

  reset() { this.buf = new Uint8Array(0); this.text = ''; }
}
