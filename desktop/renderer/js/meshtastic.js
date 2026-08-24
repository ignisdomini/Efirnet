// ============================================================================
//  Meshtastic — разбор кадров устройства.
//
//  Их прошивка разговаривает протобуфом. Готовой библиотеки здесь нет намеренно:
//  программа не тянет ничего из сети, а весь protobuf.js ради полутора десятков
//  полей — несоразмерная плата. Поэтому ниже свой разборщик формата: он читает
//  сообщение в набор «номер поля → значения», а незнакомые поля пропускает.
//  Это ровно то поведение, которое сам формат и предписывает, — прошивки разных
//  версий добавляют поля, и на неизвестном спотыкаться нельзя.
//
//  Схема сверена с mesh.proto, config.proto и channel.proto из
//  github.com/meshtastic/protobufs. Файлы под GPL-3.0 — здесь не копия, а
//  разбор по описанию; наше приложение и так под той же лицензией.
//
//  Обрамление по кабелю: 0x94 0xC3, затем длина ДВУМЯ байтами старшим вперёд.
//  Порядок обратный принятому у MeshCore и у нас — на это легко попасться.
// ============================================================================

export const Mt = {
  START1: 0x94,
  START2: 0xc3,
  MAX_FRAME: 512,

  BROADCAST: 0xffffffff,

  PORT_TEXT: 1,
  PORT_POSITION: 3,
  PORT_NODEINFO: 4,
  PORT_TELEMETRY: 67,
  PORT_ADMIN: 6,
  PORT_ROUTING: 5,

  // Поля AdminMessage. Номера сверены с admin.proto — на память их брать нельзя:
  // ошибка в номере не вызовет отказа, устройство просто молча ничего не сделает.
  ADM_GET_CONFIG_REQ: 5,
  ADM_SESSION_PASSKEY: 101,

  // Тип раздела для запроса настроек — ОТДЕЛЬНЫЙ перечень, не совпадающий с
  // номерами полей внутри Config. Я перепутал их: просил раздел 6, что в этом
  // перечне означает Bluetooth, а не радио.
  ADM_TYPE_DEVICE: 0,
  ADM_TYPE_LORA: 5,
  ADM_SET_OWNER: 32,
  ADM_SET_CHANNEL: 33,
  ADM_SET_CONFIG: 34,
  ADM_BEGIN_EDIT: 64,
  ADM_COMMIT_EDIT: 65,
  ADM_REBOOT_SEC: 97,

  // Номера разделов внутри Config. Устройство присылает их все сразу, когда
  // мы просим настройки, — и разбирать надо тоже все, иначе часть просто
  // теряется по дороге.
  CFG_DEVICE: 1,
  CFG_POSITION: 2,
  CFG_POWER: 3,
  CFG_NETWORK: 4,
  CFG_DISPLAY: 5,
  CFG_LORA: 6,
  CFG_BLUETOOTH: 7,
  CFG_SECURITY: 8,

  ROLE_DISABLED: 0,
  ROLE_PRIMARY: 1,
  ROLE_SECONDARY: 2,
};

export const MT_REGIONS = {
  0: 'не задан', 1: 'США', 2: 'EU 433', 3: 'EU 868', 4: 'Китай', 5: 'Япония',
  6: 'Австралия', 7: 'Корея', 8: 'Тайвань', 9: 'Россия', 10: 'Индия',
  11: 'NZ 865', 12: 'Таиланд', 13: 'LoRa 2.4 ГГц', 14: 'UA 433', 15: 'UA 868',
  16: 'MY 433', 17: 'MY 919', 18: 'SG 923',
};

/** Роль узла. От неё зависит, пересылает ли он чужое и как часто говорит сам. */
export const MT_ROLES = {
  0: 'Клиент — обычный узел',
  1: 'Клиент молчащий — не пересылает чужое',
  2: 'Маршрутизатор — пересылает, экономит эфир',
  3: 'Маршрутизатор-клиент (устарело)',
  4: 'Ретранслятор — только пересылка, себя не показывает',
  5: 'Трекер — часто шлёт координаты',
  6: 'Датчик — шлёт показания',
  7: 'TAK',
  8: 'Клиент скрытый — не объявляет о себе',
  9: 'Потеряшка — маяк для поиска',
  10: 'TAK-трекер',
  11: 'Маршрутизатор поздний — пересылает последним',
};

export const MT_GPS_MODES = { 0: 'выключен', 1: 'включён', 2: 'нет приёмника' };
export const MT_BT_MODES = { 0: 'случайный ПИН', 1: 'постоянный ПИН', 2: 'без ПИНа' };

export const MT_PRESETS = {
  0: 'Long Fast', 1: 'Long Slow', 2: 'Very Long Slow', 3: 'Medium Slow',
  4: 'Medium Fast', 5: 'Short Slow', 6: 'Short Fast', 7: 'Long Moderate',
  8: 'Short Turbo', 9: 'Long Turbo', 10: 'Lite Fast', 11: 'Lite Slow',
  12: 'Narrow Fast', 13: 'Narrow Slow', 14: 'Tiny Fast', 15: 'Tiny Slow',
  16: 'Medium Turbo',
};

/**
 * Границы участка и предел мощности по регионам. Нужны, чтобы перевести
 * «слот 2» в частоту: устройство сообщает номер слота, а человеку нужны
 * мегагерцы — по ним он решает, не мешает ли эта сеть нашей.
 * Значения сверены с RegionInfo из их прошивки.
 */
export const MT_REGION_BANDS = {
  // spacing — дополнительный промежуток между слотами. У всех участков ниже он
  // нулевой; отличен от нуля он лишь у диапазона 2.4 ГГц, которого здесь нет.
  2:  { from: 433.0, to: 434.0, spacing: 0, dbm: 12 },   // EU 433
  3:  { from: 869.4, to: 869.65, spacing: 0, dbm: 16 },  // EU 868
  9:  { from: 868.7, to: 869.2, spacing: 0, dbm: 20 },   // Россия
  10: { from: 865.0, to: 867.0, spacing: 0, dbm: 30 },   // Индия
  14: { from: 433.0, to: 434.7, spacing: 0, dbm: 10 },   // UA 433
  15: { from: 868.0, to: 868.6, spacing: 0, dbm: 14 },   // UA 868
  24: { from: 863.0, to: 868.0, spacing: 0, dbm: 20 },   // KZ 863
};

/**
 * Полоса и скорость каждого набора. Прошивка сообщает только номер, а от полосы
 * зависит рабочая частота — поэтому таблица нужна и обязана быть точной.
 * Значения сверены с их описанием радионастроек.
 *
 * `name` — то, чем прошивка подменяет ПУСТОЕ имя основного канала. Это не
 * украшение: при нулевом слоте именно от этой строки считается частота.
 * Где значение неизвестно — null, и тогда мы честно говорим, что не считаем.
 */
export const MT_PRESET_RF = {
  0:  { bw: 250,  sf: 11,   name: 'LongFast' },
  1:  { bw: 125,  sf: 12,   name: 'LongSlow' },
  2:  { bw: 62.5, sf: 12,   name: null },       // устарел, из описаний убран
  3:  { bw: 250,  sf: 10,   name: 'MediumSlow' },
  4:  { bw: 250,  sf: 9,    name: 'MediumFast' },
  5:  { bw: 250,  sf: 8,    name: 'ShortSlow' },
  6:  { bw: 250,  sf: 7,    name: 'ShortFast' },
  7:  { bw: 125,  sf: 11,   name: 'LongMod' },
  8:  { bw: 500,  sf: 7,    name: 'ShortTurbo' },
  9:  { bw: 500,  sf: 11,   name: 'LongTurbo' },
  10: { bw: 125,  sf: null, name: null },
  11: { bw: 125,  sf: null, name: null },
  12: { bw: 62.5, sf: null, name: null },
  13: { bw: 62.5, sf: null, name: null },
  14: { bw: 20,   sf: null, name: null },
  15: { bw: 20,   sf: null, name: null },
  16: { bw: 500,  sf: null, name: null },
};

/** Сколько слотов помещается в участок при такой полосе. */
export function mtSlotCount(region, bwKhz) {
  const band = MT_REGION_BANDS[region];
  if (!band || !bwKhz) return 0;
  return Math.floor((band.to - band.from) / ((band.spacing || 0) + bwKhz / 1000));
}

/**
 * Частота слота. Устройство раскладывает участок на слоты шириной в полосу
 * и нумерует их С ЕДИНИЦЫ; внутри же считает от нуля — отсюда «слот минус один».
 * Формула повторяет ту, что в их прошивке.
 */
export function mtSlotFreq(region, bwKhz, slot) {
  const band = MT_REGION_BANDS[region];
  const count = mtSlotCount(region, bwKhz);
  if (!band || !slot || count < 1 || slot > count) return null;
  return band.from + bwKhz / 2000 + (slot - 1) * (bwKhz / 1000);
}

/**
 * Хеш имени канала — тот самый djb2, которым прошивка выбирает слот, когда
 * номер не задан. Пять тысяч триста восемьдесят один и умножение на тридцать
 * три: числа не наши, менять их нельзя.
 */
export function mtNameHash(str) {
  let h = 5381;
  const bytes = new TextEncoder().encode(str);
  for (const b of bytes) {
    // Держим результат в пределах 32 разрядов без знака: в JavaScript
    // умножение больших чисел молча теряет точность.
    h = (((h << 5) >>> 0) + h + b) >>> 0;
  }
  return h >>> 0;
}

/**
 * Рабочая частота платы — то самое число, которое человек и ищет в настройках.
 *
 * Путей три, и порядок у них строгий: заданная вручную перекрывает всё; иначе
 * частоту задаёт номер слота; а если и он не задан — слот выбирается хешем
 * имени основного канала, причём ПУСТОЕ имя прошивка подменяет названием
 * набора параметров. Не учтя последнего, мы показали бы не ту частоту у
 * большинства плат: имя канала по умолчанию как раз пустое.
 *
 * Где посчитать нельзя, возвращаем причину, а не число: неверная частота хуже
 * отсутствующей — по ней человек будет искать сеть не там.
 */
export function mtOperatingFreq(r, primaryChannelName) {
  if (!r) return { mhz: null, why: 'настройки радио ещё не прочитаны' };
  if (r.overrideFreq) return { mhz: r.overrideFreq, why: 'задана вручную' };

  const band = MT_REGION_BANDS[r.region];
  if (!band) {
    return { mhz: null, why: r.region === 0
      ? 'регион не задан — плата не передаёт'
      : 'участок этого региона нам неизвестен' };
  }
  const rf = MT_PRESET_RF[r.preset];
  const bw = r.usePreset ? (rf && rf.bw) : r.bandwidth;
  if (!bw) return { mhz: null, why: 'полоса этого набора нам неизвестна' };

  const count = mtSlotCount(r.region, bw);
  if (count < 1) return { mhz: null, why: 'при такой полосе слоты в участок не помещаются' };

  if (r.channelNum) {
    const mhz = mtSlotFreq(r.region, bw, r.channelNum);
    return mhz ? { mhz, why: 'слот ' + r.channelNum + ' из ' + count }
               : { mhz: null, why: 'слота ' + r.channelNum + ' в участке нет, всего их ' + count };
  }

  // Слот не задан — его выбирает имя основного канала.
  let name = primaryChannelName || '';
  if (!name) {
    if (!r.usePreset) name = 'Custom';
    else if (rf && rf.name) name = rf.name;
    else return { mhz: null, why: 'имя канала пустое, а подставляемое имя этого набора неизвестно' };
  }
  const idx = mtNameHash(name) % count;
  return {
    mhz: band.from + bw / 2000 + idx * (bw / 1000),
    why: 'слот ' + (idx + 1) + ' из ' + count + ' — выбран по имени канала «' + name + '»',
  };
}

// ---------------------------------------------------------------- протобуф

const dec = new TextDecoder();
const enc = new TextEncoder();

/**
 * Читает сообщение в карту «номер поля → массив значений». Значение — либо
 * целое (varint и fixed), либо Uint8Array (для строк, вложенных сообщений).
 * Повторяющиеся поля собираются в массив, поэтому смотреть можно и одно, и все.
 */
export function pbRead(buf) {
  const out = new Map();
  let i = 0;
  while (i < buf.length) {
    const [tag, n1] = varint(buf, i);
    if (n1 < 0) break;
    i = n1;
    const field = tag >>> 3;
    const wire = tag & 7;
    let value;
    if (wire === 0) {
      const [v, n] = varint(buf, i);
      if (n < 0) break;
      value = v; i = n;
    } else if (wire === 2) {
      const [len, n] = varint(buf, i);
      if (n < 0 || n + len > buf.length) break;
      value = buf.subarray(n, n + len); i = n + len;
    } else if (wire === 5) {
      if (i + 4 > buf.length) break;
      value = (buf[i] | (buf[i + 1] << 8) | (buf[i + 2] << 16) | (buf[i + 3] << 24)) >>> 0;
      i += 4;
    } else if (wire === 1) {
      if (i + 8 > buf.length) break;
      // 64-битных полей в нужном нам наборе нет: пропускаем, не теряя разбор.
      value = null; i += 8;
    } else {
      break;                       // группы (3 и 4) в этом формате не встречаются
    }
    if (!out.has(field)) out.set(field, []);
    out.get(field).push(value);
  }
  return out;
}

function varint(buf, i) {
  let result = 0, shift = 0;
  while (i < buf.length) {
    const b = buf[i++];
    // Сдвиг больше 31 в JavaScript ломается, поэтому старшие разряды
    // домножаем, а не сдвигаем. Числа до 2^53 при этом остаются точными.
    result += shift < 28 ? (b & 0x7f) << shift : (b & 0x7f) * Math.pow(2, shift);
    if ((b & 0x80) === 0) return [result, i];
    shift += 7;
    if (shift > 63) return [0, -1];
  }
  return [0, -1];
}

const one = (m, f) => { const a = m.get(f); return a && a.length ? a[a.length - 1] : undefined; };
const num = (m, f, d = 0) => { const v = one(m, f); return typeof v === 'number' ? v : d; };
const str = (m, f, d = '') => { const v = one(m, f); return v instanceof Uint8Array ? dec.decode(v) : d; };
const sub = (m, f) => { const v = one(m, f); return v instanceof Uint8Array ? pbRead(v) : null; };
const bin = (m, f) => { const v = one(m, f); return v instanceof Uint8Array ? v : null; };
/** fixed32 со знаком: координаты приходят именно так. */
const sfix = (m, f) => { const v = one(m, f); return typeof v === 'number' ? (v | 0) : 0; };

/**
 * Заменить поля в готовом сообщении, сохранив всё остальное байт в байт.
 *
 * Это не прихоть. Устройство принимает LoRaConfig ЦЕЛИКОМ и заменяет им
 * прежний: если отправить только изменённое поле, все остальные молча
 * обнулятся. А мы разбираем не все поля — у прошивок новее нашей есть свои.
 * Пересобирать сообщение из разобранного значит стереть то, чего мы не поняли.
 * Поэтому правим исходные байты: чужое переносится как есть.
 */
export function pbPatch(raw, fields) {
  const out = [];
  let i = 0;
  while (i < raw.length) {
    const start = i;
    const [tagV, n1] = varint(raw, i);
    if (n1 < 0) break;
    i = n1;
    const field = tagV >>> 3;
    const wire = tagV & 7;
    if (wire === 0) { const [, n] = varint(raw, i); if (n < 0) break; i = n; }
    else if (wire === 2) { const [len, n] = varint(raw, i); if (n < 0 || n + len > raw.length) break; i = n + len; }
    else if (wire === 5) { i += 4; }
    else if (wire === 1) { i += 8; }
    else break;
    if (i > raw.length) break;
    if (!(field in fields)) for (let k = start; k < i; k++) out.push(raw[k]);
  }
  // Своё дописываем в конец. Порядок полей в этом формате значения не имеет.
  for (const k of Object.keys(fields)) {
    const v = fields[k];
    if (v && v.length) for (const b of v) out.push(b);
  }
  return new Uint8Array(out);
}

// ---------------------------------------------------------------- запись

function wVarint(v) {
  const out = [];
  let n = v >>> 0;
  do { let b = n & 0x7f; n = n >>> 7; if (n) b |= 0x80; out.push(b); } while (n);
  return out;
}
function wTag(field, wire) { return wVarint((field << 3) | wire); }
function wUint(field, v) { return v ? [...wTag(field, 0), ...wVarint(v)] : []; }
function wBytes(field, bytes) {
  return [...wTag(field, 2), ...wVarint(bytes.length), ...bytes];
}
/**
 * Поле фиксированной длины: четыре байта как есть, младшим вперёд.
 *
 * Так записаны отправитель, получатель и номер пакета. Записать их переменной
 * длиной нельзя: плата отвергает весь кадр целиком со словами «wrong wire type»
 * — молча для человека и без единого следа, если не смотреть её журнал.
 * Читаются они при этом одинаково, поэтому ошибка не видна на приёме.
 */
function wFixed32(field, v) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, v >>> 0, true);
  return [...wTag(field, 5), ...b];
}

/** Число с плавающей точкой: так едет своя частота. */
function wFloat(field, v) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setFloat32(0, v, true);
  return [...wTag(field, 5), ...b];
}

export const MtCodec = {
  /**
   * Запрос настроек. Устройство в ответ высыпает всё, что о себе знает,
   * и заканчивает подтверждением с тем же числом — по нему и понятно,
   * что выгрузка закончилась.
   */
  wantConfig(id) {
    return new Uint8Array(wUint(3, id));   // ToRadio.want_config_id
  },

  heartbeat() {
    return new Uint8Array(wBytes(7, []));  // ToRadio.heartbeat — пустое сообщение
  },

  disconnect() {
    return new Uint8Array([...wTag(4, 0), 1]);
  },

  /**
   * Текст в канал. Шифрует само устройство — ключ канала лежит у него,
   * и наружу он не выдаётся. Поэтому отправляем открытым полем decoded.
   */
  textPacket({ channel, text, to = Mt.BROADCAST, id, hopLimit = 3, wantAck = false }) {
    const payload = enc.encode(text);
    const data = [
      ...wUint(1, Mt.PORT_TEXT),        // Data.portnum
      ...wBytes(2, payload),            // Data.payload
    ];
    const packet = [
      ...wFixed32(2, to),               // MeshPacket.to — четыре байта, не varint
      ...wUint(3, channel),             // MeshPacket.channel — номер, не имя
      ...wBytes(4, data),               // MeshPacket.decoded
      ...wFixed32(6, id),               // MeshPacket.id — тоже фиксированной длины
      ...wUint(9, hopLimit),            // MeshPacket.hop_limit
      ...(wantAck ? [...wTag(10, 0), 1] : []),
    ];
    return new Uint8Array(wBytes(1, packet));   // ToRadio.packet
  },

  // ------------------------------------------------------- изменение настроек
  //
  // Настройки меняются служебным сообщением самому себе. Оно уходит тем же
  // путём, что и обычное, но с портом 6 — устройство узнаёт его и исполняет.
  //
  // Ключ сеанса, которого требует прошивка с версии 2.5, здесь не нужен:
  // отправленное подключённой программой сообщение приходит с from = 0, и
  // проверка ключа для таких прямо пропущена (AdminModule.cpp). Проверять
  // некого — у кабеля и так физический доступ к плате.

  /** Обёртка: служебное сообщение самому себе. */
  adminPacket(myNodeNum, adminBytes, id) {
    const data = [
      ...wUint(1, Mt.PORT_ADMIN),
      ...wBytes(2, [...adminBytes]),
      ...wTag(3, 0), 1,                 // Data.want_response — нужен ответ об ошибке
    ];
    const packet = [
      ...wFixed32(2, myNodeNum),        // сами себе: устройство замкнёт пакет внутри
      ...wBytes(4, data),
      ...wFixed32(6, id),
      ...wUint(9, 3),                   // предел пересылок
      ...wTag(10, 0), 1,                // ждём подтверждения
    ];
    return new Uint8Array(wBytes(1, packet));
  },

  /**
   * Начало и конец правки. Между ними устройство копит изменения и не
   * перезагружается на каждом: иначе смена региона оборвала бы связь до того,
   * как успеет уйти смена мощности.
   */
  admBeginEdit() { return new Uint8Array([...wTag(Mt.ADM_BEGIN_EDIT, 0), 1]); },

  /**
   * Запрос настроек. Нужен не ради самих настроек — они у нас уже есть, — а
   * ради ключа сеанса: устройство прикладывает его к ответу на любой ЗАПРОС,
   * а проверяет только у записей. Так и добывается разрешение на правку.
   */
  admGetConfigRequest(type) {
    return new Uint8Array(wUint(Mt.ADM_GET_CONFIG_REQ, type));
  },

  /** Приложить ключ сеанса к готовому служебному сообщению. */
  admSign(adminBytes, passkey) {
    if (!passkey || !passkey.length) return adminBytes;
    return pbPatch(adminBytes, {
      [Mt.ADM_SESSION_PASSKEY]: new Uint8Array(wBytes(Mt.ADM_SESSION_PASSKEY, [...passkey])),
    });
  },
  admCommitEdit() { return new Uint8Array([...wTag(Mt.ADM_COMMIT_EDIT, 0), 1]); },

  /** Имя узла. Длинное видно в списках, короткое — на экранах и картах. */
  admSetOwner(longName, shortName) {
    const u = [];
    if (longName) u.push(...wBytes(2, [...enc.encode(longName)]));
    if (shortName) u.push(...wBytes(3, [...enc.encode(shortName)]));
    return new Uint8Array(wBytes(Mt.ADM_SET_OWNER, u));
  },

  /**
   * Раздел настроек целиком. Устройство заменяет его тем, что мы прислали, —
   * отсюда и правка исходных байтов вместо сборки заново.
   */
  admSetConfig(section, rawSection) {
    const cfg = wBytes(section, [...rawSection]);
    return new Uint8Array(wBytes(Mt.ADM_SET_CONFIG, cfg));
  },

  admSetLora(rawLora) { return MtCodec.admSetConfig(Mt.CFG_LORA, rawLora); },

  /**
   * Канал целиком. Как и с настройками радио, устройство заменяет запись
   * полностью — поэтому правим исходные байты, а не собираем заново.
   */
  admSetChannel(rawChannel) {
    return new Uint8Array(wBytes(Mt.ADM_SET_CHANNEL, [...rawChannel]));
  },

  /** Куски Channel и ChannelSettings для подстановки в pbPatch. */
  chanField: {
    index: (v) => new Uint8Array(wUint(1, v)),
    settings: (raw) => new Uint8Array(wBytes(2, [...raw])),
    role: (v) => new Uint8Array(wUint(3, v)),
    name: (s) => (s ? new Uint8Array(wBytes(3, [...enc.encode(s)])) : new Uint8Array(0)),
    psk: (bytes) => (bytes && bytes.length
      ? new Uint8Array(wBytes(2, [...bytes])) : new Uint8Array(0)),
  },

  admReboot(seconds) {
    return new Uint8Array([...wTag(Mt.ADM_REBOOT_SEC, 0), ...wVarint(seconds)]);
  },

  /**
   * Готовые куски для подстановки в pbPatch.
   *
   * Пустой ответ — не забывчивость: в этом формате значение по умолчанию
   * (ноль, ложь, пустая строка) не передаётся вовсе, и отсутствие поля
   * означает ровно его. Поэтому «выключено» — это пусто.
   */
  loraField: {
    usePreset: (on) => (on ? new Uint8Array([...wTag(1, 0), 1]) : new Uint8Array(0)),
    preset: (v) => new Uint8Array(wUint(2, v)),
    bandwidth: (v) => new Uint8Array(wUint(3, v)),
    spreadFactor: (v) => new Uint8Array(wUint(4, v)),
    codingRate: (v) => new Uint8Array(wUint(5, v)),
    region: (v) => new Uint8Array(wUint(7, v)),
    hopLimit: (v) => new Uint8Array(wUint(8, v)),
    txEnabled: (on) => (on ? new Uint8Array([...wTag(9, 0), 1]) : new Uint8Array(0)),
    txPower: (v) => new Uint8Array(wUint(10, v)),
    channelNum: (v) => new Uint8Array(wUint(11, v)),
    overrideDuty: (on) => (on ? new Uint8Array([...wTag(12, 0), 1]) : new Uint8Array(0)),
    boostedGain: (on) => (on ? new Uint8Array([...wTag(13, 0), 1]) : new Uint8Array(0)),
    // Ноль означает «своя частота не задана», а ноль в этом формате не
    // передаётся вовсе — поэтому пусто.
    overrideFreq: (v) => (v ? new Uint8Array(wFloat(14, v)) : new Uint8Array(0)),
  },

  deviceField: {
    role: (v) => new Uint8Array(wUint(1, v)),
    nodeInfoSecs: (v) => new Uint8Array(wUint(7, v)),
  },

  positionField: {
    broadcastSecs: (v) => new Uint8Array(wUint(1, v)),
    smart: (on) => (on ? new Uint8Array([...wTag(2, 0), 1]) : new Uint8Array(0)),
    fixed: (on) => (on ? new Uint8Array([...wTag(3, 0), 1]) : new Uint8Array(0)),
    gpsUpdateSecs: (v) => new Uint8Array(wUint(5, v)),
    gpsMode: (v) => new Uint8Array(wUint(13, v)),
  },

  bluetoothField: {
    enabled: (on) => (on ? new Uint8Array([...wTag(1, 0), 1]) : new Uint8Array(0)),
    mode: (v) => new Uint8Array(wUint(2, v)),
    fixedPin: (v) => new Uint8Array(wUint(3, v)),
  },

  displayField: {
    screenOnSecs: (v) => new Uint8Array(wUint(1, v)),
    flip: (on) => (on ? new Uint8Array([...wTag(5, 0), 1]) : new Uint8Array(0)),
    units: (v) => new Uint8Array(wUint(6, v)),
    clock12h: (on) => (on ? new Uint8Array([...wTag(12, 0), 1]) : new Uint8Array(0)),
  },

  /** Кадр к устройству: заголовок и длина старшим байтом вперёд. */
  wrap(payload) {
    const out = new Uint8Array(payload.length + 4);
    out[0] = Mt.START1;
    out[1] = Mt.START2;
    out[2] = (payload.length >> 8) & 0xff;
    out[3] = payload.length & 0xff;
    out.set(payload, 4);
    return out;
  },

  /**
   * Байты пробуждения. Устройство могло уснуть или остаться с недочитанным
   * кадром от прошлого сеанса: эта последовательность и будит его, и сбивает
   * разборщик в начальное состояние.
   */
  wake() {
    const out = new Uint8Array(4 * 32);
    for (let i = 0; i < 32; i++) out.set([Mt.START1, Mt.START2, 0, 0], i * 4);
    return out;
  },

  // ------------------------------------------------------------ разбор

  parse(frame) {
    const m = pbRead(frame);
    if (m.has(2)) return { type: 'packet', packet: parsePacket(pbRead(one(m, 2))) };
    if (m.has(3)) return { type: 'myInfo', myNodeNum: num(pbRead(one(m, 3)), 1) };
    if (m.has(4)) return { type: 'node', node: parseNodeInfo(pbRead(one(m, 4))) };
    if (m.has(5)) return { type: 'config', config: parseConfig(pbRead(one(m, 5))) };
    if (m.has(6)) return { type: 'devLog', line: str(pbRead(one(m, 6)), 1) };
    if (m.has(7)) return { type: 'configDone', id: num(m, 7) };
    if (m.has(8)) return { type: 'rebooted' };
    if (m.has(10)) return { type: 'channel', channel: parseChannel(pbRead(one(m, 10)), one(m, 10)) };
    if (m.has(13)) return { type: 'metadata', meta: parseMetadata(pbRead(one(m, 13))) };
    if (m.has(9) || m.has(11) || m.has(12)) return { type: 'ignored' };
    return { type: 'unknown' };
  },
};

function parsePacket(m) {
  const p = {
    from: num(m, 1) >>> 0,
    to: num(m, 2) >>> 0,
    channel: num(m, 3),
    id: num(m, 6) >>> 0,
    rxTime: num(m, 7),
    hopLimit: num(m, 9),
    rssi: sfix(m, 12),
    hopStart: num(m, 15),
    encrypted: !!bin(m, 5),
    port: 0,
    text: null,
    position: null,
  };
  // SNR — число с плавающей точкой в поле 8. Достаём вручную: остальные
  // числа в наборе целые, и ради одного поля общий разбор усложнять незачем.
  const snrRaw = one(m, 8);
  p.snr = typeof snrRaw === 'number' ? Math.round(f32(snrRaw) * 10) / 10 : null;

  const d = sub(m, 4);
  if (!d) return p;
  p.port = num(d, 1);
  const payload = bin(d, 2);
  if (!payload) return p;
  if (p.port === Mt.PORT_TEXT) p.text = dec.decode(payload);
  else if (p.port === Mt.PORT_ROUTING) p.routingError = num(pbRead(payload), 3);
  else if (p.port === Mt.PORT_ADMIN) {
    // В ответах устройство присылает ключ сеанса. Без него оно отвергает
    // любую правку настроек, пришедшую не от подключённой программы, —
    // и мы обязаны возвращать этот ключ в каждой своей записи.
    const a = pbRead(payload);
    const key = bin(a, Mt.ADM_SESSION_PASSKEY);
    if (key && key.length) p.sessionPasskey = key;
  }
  else if (p.port === Mt.PORT_POSITION) p.position = parsePosition(pbRead(payload));
  else if (p.port === Mt.PORT_NODEINFO) p.user = parseUser(pbRead(payload));
  return p;
}

/** Обратно из битов в число с плавающей точкой. */
function f32(bits) {
  const b = new ArrayBuffer(4);
  new DataView(b).setUint32(0, bits >>> 0, true);
  return new DataView(b).getFloat32(0, true);
}

function parseUser(m) {
  return {
    id: str(m, 1),
    longName: str(m, 2),
    shortName: str(m, 3),
    hwModel: num(m, 5),
    role: num(m, 7),
  };
}

function parsePosition(m) {
  const lat = sfix(m, 1), lon = sfix(m, 2);
  if (!lat && !lon) return null;         // ноль здесь значит «не сообщал»
  return { lat: lat / 1e7, lon: lon / 1e7, alt: num(m, 3), time: num(m, 4) };
}

function parseNodeInfo(m) {
  const u = sub(m, 2);
  const pos = sub(m, 3);
  const metrics = sub(m, 6);
  return {
    num: num(m, 1) >>> 0,
    user: u ? parseUser(u) : null,
    position: pos ? parsePosition(pos) : null,
    snr: typeof one(m, 4) === 'number' ? Math.round(f32(one(m, 4)) * 10) / 10 : null,
    lastHeard: num(m, 5),
    battery: metrics ? num(metrics, 1) : 0,
    hops: num(m, 9),
  };
}

function parseChannel(m, raw) {
  const s = sub(m, 2);
  const role = num(m, 3);
  const psk = s ? bin(s, 2) : null;
  return {
    index: num(m, 1),
    role,
    enabled: role !== Mt.ROLE_DISABLED,
    name: s ? str(s, 3) : '',
    hasKey: !!(psk && psk.length),
    psk,
    // Исходные байты — чтобы вернуть канал устройству, не потеряв полей,
    // которых мы не разбираем (ретрансляция в MQTT, настройки модулей).
    raw,
    rawSettings: s ? one(m, 2) : null,
  };
}

function parseConfig(m) {
  const lora = sub(m, 6);
  const dev = sub(m, 1);
  const pos = sub(m, 2);
  const bt = sub(m, 7);
  const disp = sub(m, 5);

  if (dev) {
    return {
      kind: 'device', raw: one(m, 1),
      role: num(dev, 1),
      rebroadcast: num(dev, 6),
      nodeInfoSecs: num(dev, 7),
      isManaged: num(dev, 9) === 1,
    };
  }
  if (pos) {
    return {
      kind: 'position', raw: one(m, 2),
      broadcastSecs: num(pos, 1),
      smart: num(pos, 2) === 1,
      fixed: num(pos, 3) === 1,
      gpsUpdateSecs: num(pos, 5),
      gpsMode: num(pos, 13),
    };
  }
  if (bt) {
    return {
      kind: 'bluetooth', raw: one(m, 7),
      enabled: num(bt, 1) === 1,
      mode: num(bt, 2),
      fixedPin: num(bt, 3),
    };
  }
  const sec = sub(m, 8);
  if (sec) {
    // Раздел безопасности. Ради одного поля: is_managed заставляет плату
    // МОЛЧА игнорировать настройку с подключённого компьютера — ни ответа,
    // ни ошибки. Не прочитав его, объяснить «ничего не происходит» нечем.
    return {
      kind: 'security', raw: one(m, 8),
      isManaged: num(sec, 4) === 1,
      serialEnabled: num(sec, 5) === 1,
      debugLog: num(sec, 6) === 1,
      adminChannel: num(sec, 8) === 1,
      hasAdminKey: !!(sec.get(3) && sec.get(3).length && sec.get(3).some((k) => k && k.length)),
    };
  }
  if (disp) {
    return {
      kind: 'display', raw: one(m, 5),
      screenOnSecs: num(disp, 1),
      flip: num(disp, 5) === 1,
      units: num(disp, 6),
      clock12h: num(disp, 12) === 1,
    };
  }
  if (lora) {
    return {
      kind: 'lora',
      // Исходные байты нужны для обратной записи: см. pbPatch.
      raw: one(m, 6),
      usePreset: num(lora, 1) === 1,
      preset: num(lora, 2),
      bandwidth: num(lora, 3),
      spreadFactor: num(lora, 4),
      codingRate: num(lora, 5),
      region: num(lora, 7),
      hopLimit: num(lora, 8),
      txEnabled: num(lora, 9) === 1,
      txPower: num(lora, 10),
      channelNum: num(lora, 11),
      overrideDuty: num(lora, 12) === 1,
      boostedGain: num(lora, 13) === 1,
      overrideFreq: typeof one(lora, 14) === 'number' ? f32(one(lora, 14)) : 0,
    };
  }
  // Остальные разделы (питание, сеть, безопасность) мы не показываем, но и не
  // теряем: если понадобятся, исходные байты уже здесь.
  for (const f of [3, 4, 9, 10]) if (m.has(f)) return { kind: 'section' + f, raw: one(m, f) };
  return { kind: 'other' };
}

function parseMetadata(m) {
  return {
    firmware: str(m, 1),
    hasBluetooth: num(m, 5) === 1,
    role: num(m, 7),
    hwModel: num(m, 9),
  };
}

// ------------------------------------------------------------ ключи каналов
//
// Ключ канала в этом формате — просто байты, и длина у него говорящая:
//   пусто    — шифрования нет, канал читает кто угодно;
//   1 байт   — номер стандартного ключа (1 — тот самый общеизвестный);
//   16 байт  — AES-128;
//   32 байта — AES-256.
// Стандартный ключ защитой не является: он записан в исходниках и известен
// всем. Он отделяет каналы друг от друга, а не от посторонних.

/**
 * Отказы устройства. Без них правка настроек выглядит так: нажал «применить»,
 * ничего не изменилось, причины нет. Устройство её называет — надо перевести.
 */
export const MT_ERRORS = {
  1: 'нет маршрута до узла',
  2: 'узел отказался принять',
  3: 'узел не ответил вовремя',
  4: 'нет подходящего интерфейса',
  5: 'исчерпаны попытки передачи',
  6: 'нет такого канала',
  7: 'сообщение слишком велико',
  8: 'ответа не последовало',
  9: 'исчерпано разрешённое эфирное время — подождите',
  32: 'устройство не поняло запрос',
  33: 'правка настроек запрещена на этом устройстве',
  34: 'не сошлись ключи',
  35: 'неизвестный открытый ключ',
  36: 'просрочен ключ сеанса правки',
  37: 'этому отправителю правка не разрешена',
};

export function pskToText(psk) {
  if (!psk || !psk.length) return '';
  if (psk.length === 1) return psk[0] === 0 ? '' : 'стандартный';
  return b64encode(psk);
}

export function pskDescribe(psk) {
  if (!psk || !psk.length || (psk.length === 1 && psk[0] === 0)) return 'без шифрования';
  if (psk.length === 1) return 'стандартный ключ — известен всем, разделяет каналы, но не защищает';
  return 'свой ключ, AES-' + (psk.length * 8);
}

/**
 * Обратно из текста в байты. Принимаем и base64, и шестнадцатеричную запись:
 * ключи ходят между людьми в обоих видах, и заставлять человека переводить
 * одно в другое — верный способ получить неверный ключ.
 */
export function pskFromText(text) {
  const t = String(text || '').trim();
  if (!t) return { psk: new Uint8Array(0) };
  if (/^(стандартный|default)$/i.test(t)) return { psk: new Uint8Array([1]) };
  if (/^[0-9a-f]{32}$/i.test(t) || /^[0-9a-f]{64}$/i.test(t)) {
    const out = new Uint8Array(t.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(t.substr(i * 2, 2), 16);
    return { psk: out };
  }
  let raw;
  try { raw = b64decode(t); } catch (e) { return { err: 'ключ не разобран: ожидается base64 или шестнадцатеричная запись' }; }
  if (raw.length !== 16 && raw.length !== 32 && raw.length !== 1) {
    return { err: 'ключ должен быть 16 или 32 байта (получилось ' + raw.length + ')' };
  }
  return { psk: raw };
}

export function newPsk() {
  const b = new Uint8Array(32);
  (globalThis.crypto || require('crypto').webcrypto).getRandomValues(b);
  return b;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function b64encode(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63]
      + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=')
      + (i + 2 < bytes.length ? B64[n & 63] : '=');
  }
  return out;
}
function b64decode(str) {
  const t = str.replace(/[-_]/g, (c) => (c === '-' ? '+' : '/')).replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor(t.length * 3 / 4));
  let bits = 0, acc = 0, at = 0;
  for (const ch of t) {
    const v = B64.indexOf(ch);
    if (v < 0) throw new Error('плохой символ');
    acc = (acc << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out[at++] = (acc >> bits) & 0xff; }
  }
  return out.subarray(0, at);
}

// ---------------------------------------------------- обрамление по кабелю

/**
 * Разборщик потока. Между кадрами устройство печатает обычный текст журнала,
 * поэтому заголовок ищем, а не ждём на первом же байте.
 */
export class MtFramer {
  constructor() { this.buf = new Uint8Array(0); this.text = ''; }

  feed(chunk, onFrame, onLog) {
    const merged = new Uint8Array(this.buf.length + chunk.length);
    merged.set(this.buf); merged.set(chunk, this.buf.length);
    let at = 0;
    for (;;) {
      let start = -1;
      for (let i = at; i + 1 < merged.length; i++) {
        if (merged[i] === Mt.START1 && merged[i + 1] === Mt.START2) { start = i; break; }
      }
      if (start < 0) {
        // Последний байт может оказаться началом заголовка — придержим его.
        const keep = merged.length && merged[merged.length - 1] === Mt.START1 ? 1 : 0;
        this.flushText(merged.subarray(at, merged.length - keep), onLog);
        at = merged.length - keep;
        break;
      }
      if (start > at) this.flushText(merged.subarray(at, start), onLog);
      if (merged.length < start + 4) { at = start; break; }
      const len = (merged[start + 2] << 8) | merged[start + 3];
      if (len > Mt.MAX_FRAME) { at = start + 1; continue; }   // не заголовок, а совпадение
      if (len === 0) { at = start + 4; continue; }            // байты пробуждения
      if (merged.length < start + 4 + len) { at = start; break; }
      onFrame(merged.subarray(start + 4, start + 4 + len));
      at = start + 4 + len;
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
