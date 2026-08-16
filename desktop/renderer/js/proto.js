// ЭФИРНЕТ — зеркало firmware/include/efirnet_proto.h и proto/EfirPacket.kt.
// Любое изменение протокола обязано быть повторено во всех четырёх местах
// (прошивка, Android, сервер, это окно), иначе стороны начнут молча выбрасывать
// пакеты друг друга как битые. Порядок байтов — little-endian, как у ESP32.

export const Proto = {
  MAGIC: 0xE7,
  VERSION: 0x01,
  HDR_SIZE: 16,
  TAIL_SIZE: 2,
  MAX_PAYLOAD: 200,
  FRAME_MAX: 16 + 200 + 2,

  BROADCAST: -1,
  CH_SYSTEM: 0,
  CH_SOS: 1,
  CH_MAX: 25,
  CH_GROUP: 26,
  CH_DM: 27,

  T_BEACON: 0x0, T_TEXT: 0x1, T_ACK: 0x2, T_NODEINFO: 0x3,
  T_CHANINFO: 0x4, T_ADMIN: 0x5, T_OTA: 0x6, T_PING: 0x7,
  T_PONG: 0x8, T_GEO: 0x9, T_SOS: 0xA, T_RAW: 0xF,

  FLAG_ENC: 0x01, FLAG_ACK_REQ: 0x02, FLAG_GW: 0x04,
  FLAG_NORELAY: 0x08, FLAG_NOGW: 0x10,

  TTL_DEFAULT: 3,
  TTL_SOS: 7,

  // Транспортные рамки «клиент ↔ плата», общие с Bluetooth.
  KIND_PACKET: 0x01,
  KIND_JSON: 0x02,
};

/** CRC16-CCITT (0x1021, init 0xFFFF) — тот же алгоритм, что в прошивке. */
export function crc16(bytes) {
  let crc = 0xFFFF;
  for (const b of bytes) {
    crc ^= (b & 0xFF) << 8;
    for (let i = 0; i < 8; i++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
    }
  }
  return crc & 0xFFFF;
}

export function serialize(p) {
  const payload = p.payload || new Uint8Array(0);
  if (payload.length > Proto.MAX_PAYLOAD) throw new Error('слишком длинный пакет');

  const body = new Uint8Array(Proto.HDR_SIZE + payload.length);
  const v = new DataView(body.buffer);
  body[0] = Proto.MAGIC;
  body[1] = ((Proto.VERSION << 4) | (p.type & 0x0F)) & 0xFF;
  body[2] = p.channel & 0xFF;
  body[3] = (((p.ttl & 0x07) << 5) | (p.flags & 0x1F)) & 0xFF;
  v.setInt32(4, p.src | 0, true);
  v.setInt32(8, p.dst | 0, true);
  v.setUint16(12, p.msgId & 0xFFFF, true);
  body[14] = payload.length;
  body[15] = p.hops & 0xFF;
  body.set(payload, Proto.HDR_SIZE);

  const crc = crc16(body);
  const out = new Uint8Array(body.length + 2);
  out.set(body, 0);
  out[body.length] = crc & 0xFF;
  out[body.length + 1] = (crc >> 8) & 0xFF;
  return out;
}

export function parse(raw) {
  const n = raw.length;
  if (n < Proto.HDR_SIZE + Proto.TAIL_SIZE || n > Proto.FRAME_MAX) return null;
  if (raw[0] !== Proto.MAGIC) return null;

  const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const verType = raw[1];
  if ((verType >> 4) !== Proto.VERSION) return null;

  const len = raw[14];
  if (len > Proto.MAX_PAYLOAD) return null;
  if (Proto.HDR_SIZE + len + Proto.TAIL_SIZE !== n) return null;

  const got = (raw[n - 1] << 8) | raw[n - 2];
  if (got !== crc16(raw.subarray(0, n - Proto.TAIL_SIZE))) return null;

  const ttlFlags = raw[3];
  return {
    type: verType & 0x0F,
    channel: raw[2],
    ttl: (ttlFlags >> 5) & 0x07,
    flags: ttlFlags & 0x1F,
    src: v.getInt32(4, true),
    dst: v.getInt32(8, true),
    msgId: v.getUint16(12, true),
    hops: raw[15],
    payload: len ? raw.slice(Proto.HDR_SIZE, Proto.HDR_SIZE + len) : new Uint8Array(0),
    rssi: 0,
    snr: 0,
  };
}

/** Компактная координата: 12 байт. */
export function geoToBytes(g) {
  const b = new Uint8Array(12);
  const v = new DataView(b.buffer);
  v.setInt32(0, Math.round(g.lat * 1e7), true);
  v.setInt32(4, Math.round(g.lon * 1e7), true);
  v.setInt16(8, g.altM == null ? -32768 : g.altM, true);
  b[10] = g.accM == null ? 255 : Math.max(0, Math.min(255, g.accM));
  b[11] = Math.max(0, Math.min(255, g.ageMin || 0));
  return b;
}

export function geoFromBytes(b, off = 0) {
  if (b.length < off + 12) return null;
  const v = new DataView(b.buffer, b.byteOffset + off, 12);
  const alt = v.getInt16(8, true);
  const acc = b[off + 10];
  return {
    lat: v.getInt32(0, true) / 1e7,
    lon: v.getInt32(4, true) / 1e7,
    altM: alt === -32768 ? null : alt,
    accM: acc === 255 ? null : acc,
    ageMin: b[off + 11],
  };
}

// ------------------------------------------------------------------ шифрование
// Обычные каналы: AES-128-CTR, ключ = SHA-256("EFIRNET/1|канал|фраза")[0..15].
// Заголовок не шифруется никогда — иначе ретранслятор не сможет решить,
// пересылать ли пакет, и mesh перестанет работать.

const enc = new TextEncoder();

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

export async function channelKey(channel, passphrase) {
  return (await sha256(`EFIRNET/1|${channel}|${passphrase}`)).slice(0, 16);
}

export async function groupKey(name, passphrase) {
  return (await sha256(`EFIRNET/GKY|${name}|${passphrase}`)).slice(0, 16);
}

export async function groupId(name, passphrase) {
  const h = await sha256(`EFIRNET/GRP|${name}|${passphrase}`);
  const v = new DataView(h.buffer);
  const id = v.getInt32(0, true) | 0x80000000;
  return id === Proto.BROADCAST ? 0x80000000 | 0 : id;
}

/** Счётчик CTR собирается из полей заголовка — тех же, что у прошивки и телефона. */
function ctrNonce(p) {
  const n = new Uint8Array(16);
  const v = new DataView(n.buffer);
  v.setInt32(0, p.src | 0, true);
  v.setUint16(4, p.msgId & 0xFFFF, true);
  n[6] = p.channel & 0xFF;
  v.setInt32(7, p.dst | 0, true);
  return n;
}

/** AES-128-CTR: шифрование и расшифровка — одна и та же операция. */
export async function ctr(key, p, data) {
  const k = await crypto.subtle.importKey('raw', key, 'AES-CTR', false, ['encrypt']);
  const out = await crypto.subtle.encrypt(
    { name: 'AES-CTR', counter: ctrNonce(p), length: 64 }, k, data,
  );
  return new Uint8Array(out);
}
