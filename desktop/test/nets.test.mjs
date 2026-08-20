// ============================================================================
//  Чужие сети: поддельные устройства вместо железа.
//
//  Проверяется не разбор отдельного кадра, а весь разговор целиком — порядок
//  команд, ожидание ответа, отсев повторов, раскладка по беседам. Ошибки в этих
//  местах на стенде не видны: они проявляются только на живой плате и выглядят
//  как «иногда не отправляется».
//
//  Запуск:  node test/nets.test.mjs
// ============================================================================

import { Mc, McCodec, McFramer } from '../renderer/js/meshcore.js';

const fail = [];
const ok = (cond, what) => { if (!cond) fail.push(what); console.log((cond ? '  ок  ' : ' СБОЙ ') + what); };

// ---------------------------------------------------------------- MeshCore
const { MeshCoreLink } = await import('../renderer/js/meshcore-link.js');

const enc = new TextEncoder();
function fixed(str, n) { const b = new Uint8Array(n); b.set(enc.encode(str).subarray(0, n)); return b; }
function u32le(v) { return new Uint8Array([v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255]); }
function cat(...p) { const n = p.reduce((a, x) => a + x.length, 0); const o = new Uint8Array(n); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; }

const selfInfo = cat(
  new Uint8Array([Mc.RESP_SELF_INFO, 1, 20, 22]),
  new Uint8Array(32).fill(0xab),
  u32le(55755800), u32le(37617600),      // 55.7558, 37.6176 в микроградусах
  new Uint8Array(4),
  u32le(869618000 / 1000 | 0), u32le(62500 / 1000 | 0),
  new Uint8Array([8, 5]),
  enc.encode('Плата у окна'),
);
const deviceInfo = cat(
  new Uint8Array([Mc.RESP_DEVICE_INFO, 3, 50, 4]), u32le(123456),
  fixed('2026-01-01', 12), fixed('Heltec V3', 40), fixed('v1.9.0', 20),
);
const chanInfo = (i, name) => cat(new Uint8Array([Mc.RESP_CHANNEL_INFO, i]), fixed(name, 32), new Uint8Array(16).fill(i ? 7 : 1));
const emptyChan = (i) => cat(new Uint8Array([Mc.RESP_CHANNEL_INFO, i]), new Uint8Array(48));
const contact = (name, keyByte, hops) => cat(
  new Uint8Array([Mc.RESP_CONTACT]), new Uint8Array(32).fill(keyByte),
  new Uint8Array([1, 0, hops]), new Uint8Array(64),
  fixed(name, 32), u32le(Math.floor(Date.now() / 1000) - 120),
  u32le(55700000), u32le(37600000), u32le(1),
);
const chanMsg = (ch, text, ts) => cat(
  new Uint8Array([Mc.RESP_CHANNEL_MSG_V3, 24, 0, 0, ch, 2, 0]), u32le(ts), enc.encode(text),
);

const mc = new MeshCoreLink();
const sent = [];
mc.send = async (b) => { sent.push(b); };
const mcMsgs = [];
mc.addEventListener('message', (e) => mcMsgs.push(e.detail));

mc.start();
ok(sent.length === 1 && sent[0][0] === Mc.CMD_APP_START, 'MeshCore: первым уходит представление');

mc.onFrame(McCodec.parse(selfInfo));
ok(mc.state.self.name === 'Плата у окна', 'MeshCore: имя платы прочитано');
ok(Math.abs(mc.state.self.freqMhz - 869.618) < 0.001, 'MeshCore: частота 869.618 МГц');
ok(sent[1][0] === Mc.CMD_DEVICE_QUERY, 'MeshCore: следом спрашиваем модель');

mc.onFrame(McCodec.parse(deviceInfo));
ok(mc.state.device.model === 'Heltec V3', 'MeshCore: модель платы');
ok(mc.maxChannels === 4, 'MeshCore: число слотов взято с платы, а не угадано');
ok(sent[2][0] === Mc.CMD_SET_DEVICE_TIME, 'MeshCore: ставим часы');

mc.onFrame(McCodec.parse(new Uint8Array([Mc.RESP_OK])));
ok(sent[3][0] === Mc.CMD_GET_CHANNEL && sent[3][1] === 0, 'MeshCore: пошли каналы');

mc.onFrame(McCodec.parse(chanInfo(0, 'Общий')));
mc.onFrame(McCodec.parse(chanInfo(1, 'Дежурный')));
mc.onFrame(McCodec.parse(emptyChan(2)));
mc.onFrame(McCodec.parse(emptyChan(3)));
ok(mc.state.channels.length === 4, 'MeshCore: прочитаны все четыре слота');
ok(sent[sent.length - 1][0] === Mc.CMD_GET_CONTACTS, 'MeshCore: после каналов — список узлов');

mc.onFrame(McCodec.parse(cat(new Uint8Array([Mc.RESP_CONTACTS_START]), u32le(2))));
const before = sent.length;
mc.onFrame(McCodec.parse(contact('Сосед', 0x11, 0)));
mc.onFrame(McCodec.parse(contact('Ретранслятор', 0x22, 2)));
ok(sent.length === before, 'MeshCore: во время выгрузки узлов команды не шлём');
mc.onFrame(McCodec.parse(cat(new Uint8Array([Mc.RESP_END_OF_CONTACTS]), u32le(9))));
ok(mc.state.phase === 'ready', 'MeshCore: сессия готова');
ok(mc.state.contacts.length === 2, 'MeshCore: два узла в памяти');

const chats = mc.chats();
ok(chats.length === 4, 'MeshCore: в списке 2 канала и 2 узла, пустые слоты скрыты');
ok(chats[0].id === 'ch:0' && chats[0].title === 'Общий', 'MeshCore: первый — общий канал');
ok(chats[2].id.startsWith('node:'), 'MeshCore: узлы идут после каналов');

// Почта: уведомление во время загрузки не должно теряться
const ts = Math.floor(Date.now() / 1000);
mc.onFrame(McCodec.parse(new Uint8Array([Mc.PUSH_MSG_WAITING])));
mc.onFrame(McCodec.parse(chanMsg(0, 'Привет из эфира', ts)));
ok(mcMsgs.length === 1 && mcMsgs[0].text === 'Привет из эфира', 'MeshCore: сообщение канала прочитано');
ok(mc.messagesFor('ch:0').length === 1, 'MeshCore: сообщение легло в свою беседу');
ok(mc.state.messages[0].ts > 1e12, 'MeshCore: время переведено в миллисекунды');

// Повтор того же сообщения не должен раздваиваться
mc.onFrame(McCodec.parse(chanMsg(0, 'Привет из эфира', ts)));
ok(mc.messagesFor('ch:0').length === 1, 'MeshCore: повтор отсеян');

// Отправка. Плата ещё не ответила на чтение почты, и команда обязана подождать:
// у неё очередь на четыре кадра, и обгонять её нельзя.
const beforeSend = sent.length;
mc.sendText('ch:0', 'Ответ');
ok(sent.length === beforeSend, 'MeshCore: отправка ждёт ответа на предыдущую команду');
mc.onFrame(McCodec.parse(new Uint8Array([Mc.RESP_NO_MORE_MESSAGES])));
const last = sent[sent.length - 1];
ok(last[0] === Mc.CMD_SEND_CHANNEL_TXT_MSG && last[2] === 0, 'MeshCore: ответ ушёл в канал 0');
ok(mc.messagesFor('ch:0').some((m) => m.mine && m.text === 'Ответ'), 'MeshCore: своё видно сразу');
ok(mc.sendText('node:ffffffffffff', 'кому') === false, 'MeshCore: незнакомому узлу писать отказываемся');
ok(mc.sendText(chats[2].id, 'привет') === true, 'MeshCore: знакомому узлу — уходит');

// Подпись в канале. Поля отправителя в протоколе нет: имя едет приставкой
// к тексту, и обе стороны обязаны понимать это одинаково.
const wire = new TextDecoder().decode(last.subarray(7));
ok(wire === 'Плата у окна: Ответ', 'MeshCore: своё имя ушло приставкой к тексту');
ok(mc.messagesFor('ch:0').find((m) => m.mine).text === 'Ответ', 'MeshCore: у себя приставку не показываем');

mc.onFrame(McCodec.parse(chanMsg(0, 'Сосед: как слышно', ts + 5)));
const mcGot = mc.messagesFor('ch:0').slice(-1)[0];
ok(mcGot.author === 'Сосед' && mcGot.text === 'как слышно', 'MeshCore: чужая подпись отделена от текста');
ok(mc.nodeName(mcGot) === 'Сосед', 'MeshCore: отправитель назван по подписи');

mc.onFrame(McCodec.parse(chanMsg(0, 'просто текст без двоеточия', ts + 6)));
const plain = mc.messagesFor('ch:0').slice(-1)[0];
ok(plain.author === null && plain.text === 'просто текст без двоеточия',
  'MeshCore: текст без подписи не искалечен');
ok(mc.nodeName(plain) === 'без подписи', 'MeshCore: неподписанное так и названо');

const st = mc.settings();
ok(st.some((r) => /869.618/.test(r.value)), 'MeshCore: в настройках частота с платы');
ok(st.some((r) => r.hint && /868.7/.test(r.hint)), 'MeshCore: предупреждение про российский участок');
ok(/MeshCore/.test(mc.info().title), 'MeshCore: подпись устройства');

// Обрыв посреди загрузки не должен вешать сессию
const mc2 = new MeshCoreLink();
mc2.send = async () => {};
mc2.start();
mc2.onFrame(McCodec.parse(selfInfo));
mc2.pending.deadline = 0;
mc2.tick();                                    // модель не ответила
ok(mc2.state.phase === 'time', 'MeshCore: молчание платы не останавливает загрузку');

// Плата на ESP32 перезагружается от DTR при открытии порта: первое
// представление уходит в никуда, и повтор обязателен.
const mc3 = new MeshCoreLink();
const tries = [];
mc3.send = async (b) => { tries.push(b[0]); };
mc3.start();
for (let i = 0; i < 4; i++) { mc3.pending.deadline = 0; mc3.tick(); }
ok(tries.length === 5 && tries.every((c) => c === Mc.CMD_APP_START),
  'MeshCore: представление повторяется, пока плата грузится');
mc3.pending.deadline = 0; mc3.tick();
ok(/другой сети/.test(mc3.state.lastError), 'MeshCore: исчерпав попытки, говорим прямо');

// ------------------------------------------------------------- Meshtastic
const { Mt, MtCodec, MtFramer } = await import('../renderer/js/meshtastic.js');
const { MeshtasticLink } = await import('../renderer/js/meshtastic-link.js');

// Мини-запись протобуфа для сборки ответов устройства
const vi = (v) => { const o = []; let n = v >>> 0; do { let b = n & 127; n >>>= 7; if (n) b |= 128; o.push(b); } while (n); return o; };
const tag = (f, w) => vi((f << 3) | w);
const pU = (f, v) => (v ? [...tag(f, 0), ...vi(v)] : []);
const pB = (f, b) => [...tag(f, 2), ...vi(b.length), ...b];
const pS = (f, s) => pB(f, [...enc.encode(s)]);
const pF = (f, v) => { const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true); return [...tag(f, 5), ...b]; };
const pFix = (f, v) => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v, true); return [...tag(f, 5), ...b]; };

const mt = new MeshtasticLink();
const mtSent = [];
mt.send = async (b) => { mtSent.push(b); };
const mtMsgs = [];
mt.addEventListener('message', (e) => mtMsgs.push(e.detail));

const frame = (bytes) => mt.onFrame(new Uint8Array(bytes));

frame(pB(3, pU(1, 0xdeadbeef)));                                  // my_info
ok(mt.state.myNodeNum === 0xdeadbeef, 'Meshtastic: свой номер узла');

frame(pB(13, [...pS(1, '2.7.26.abcdef'), ...pU(9, 43)]));         // metadata
ok(mt.state.meta.firmware === '2.7.26.abcdef', 'Meshtastic: версия прошивки');

// config.lora: регион 9 (Россия), набор 4, мощность 20, hop 3
frame(pB(5, pB(6, [...pU(1, 1), ...pU(2, 4), ...pU(7, 9), ...pU(8, 3), ...pU(9, 1), ...pU(10, 20)])));
ok(mt.state.radio.region === 9 && mt.state.radio.txPower === 20, 'Meshtastic: радионастройки прочитаны');

// channel 0 primary «Общий», channel 1 disabled
frame(pB(10, [...pU(1, 0), ...pB(2, [...pB(2, [1, 2, 3, 4]), ...pS(3, 'Общий')]), ...pU(3, 1)]));
frame(pB(10, [...pU(1, 1), ...pB(2, pS(3, 'Пусто')), ...pU(3, 0)]));
ok(mt.state.channels.length === 2, 'Meshtastic: выключенный слот помним — без него не завести канал');
ok(mt.chats().length === 1, 'Meshtastic: но в беседах его нет');
ok(mt.state.channels[0].hasKey === true, 'Meshtastic: у канала есть ключ');

// node_info с координатами
frame(pB(4, [
  ...pU(1, 0x1234abcd),
  ...pB(2, [...pS(1, '!1234abcd'), ...pS(2, 'Дальний узел'), ...pS(3, 'ДУ')]),
  ...pB(3, [...pFix(1, 557558000), ...pFix(2, 376176000)]),
  ...pF(4, 6.25), ...pU(5, Math.floor(Date.now() / 1000)),
]));
ok(mt.state.nodes.length === 1, 'Meshtastic: узел добавлен');
ok(mt.state.nodes[0].position.lat.toFixed(4) === '55.7558', 'Meshtastic: широта разобрана');
ok(mt.state.nodes[0].snr === 6.3 || mt.state.nodes[0].snr === 6.2, 'Meshtastic: SNR как число с точкой');

frame(pU(7, 777));                                                // config_complete_id
ok(mt.state.phase === 'ready', 'Meshtastic: выгрузка настроек закончена');

// Текстовый пакет в канал
const rxTime = Math.floor(Date.now() / 1000);
frame(pB(2, [
  ...pU(1, 0x1234abcd), ...pU(2, 0xffffffff), ...pU(3, 0),
  ...pB(4, [...pU(1, 1), ...pB(2, [...enc.encode('Слышу тебя')])]),
  ...pU(6, 4242), ...pU(7, rxTime), ...pF(8, -8.5), ...pU(9, 2), ...pU(15, 3),
]));
ok(mtMsgs.length === 1 && mtMsgs[0].text === 'Слышу тебя', 'Meshtastic: текст канала прочитан');
ok(mt.messagesFor('ch:0').length === 1, 'Meshtastic: сообщение легло в канал 0');
ok(mt.state.messages[0].hops === 1, 'Meshtastic: пересылки посчитаны как начало минус остаток');

// Тот же пакет второй раз — устройство так делает при повторной синхронизации
frame(pB(2, [
  ...pU(1, 0x1234abcd), ...pU(2, 0xffffffff), ...pU(3, 0),
  ...pB(4, [...pU(1, 1), ...pB(2, [...enc.encode('Слышу тебя')])]),
  ...pU(6, 4242), ...pU(7, rxTime),
]));
ok(mt.messagesFor('ch:0').length === 1, 'Meshtastic: повтор по номеру пакета отсеян');

// Личное сообщение нам
frame(pB(2, [
  ...pU(1, 0x1234abcd), ...pU(2, 0xdeadbeef), ...pU(3, 0),
  ...pB(4, [...pU(1, 1), ...pB(2, [...enc.encode('лично')])]),
  ...pU(6, 4243),
]));
ok(mt.messagesFor('node:305441741').length === 1, 'Meshtastic: личное легло в беседу с узлом');

const mchats = mt.chats();
ok(mchats[0].id === 'ch:0' && mchats[0].title === 'Общий', 'Meshtastic: канал в списке бесед');
ok(mchats[1].title === 'Дальний узел', 'Meshtastic: узел в списке бесед');

mt.sendText('ch:0', 'Отвечаю');
const out = MtCodec.wrap(mtSent[mtSent.length - 1]);
ok(out[0] === 0x94 && out[1] === 0xc3, 'Meshtastic: заголовок кадра');
ok(((out[2] << 8) | out[3]) === out.length - 4, 'Meshtastic: длина старшим байтом вперёд');
ok(mt.messagesFor('ch:0').length === 2, 'Meshtastic: своё сообщение показано сразу');

const msets = mt.settings();
ok(msets.some((r) => r.value === 'Россия'), 'Meshtastic: регион по-русски');
ok(msets.some((r) => /Medium Fast/.test(r.value)), 'Meshtastic: набор параметров назван');

// ------------------------------------------------- запись настроек Meshtastic
//
// Здесь проверяется главное свойство записи: устройство принимает раздел
// ЦЕЛИКОМ, и поля, которых мы не разбираем, обязаны уцелеть. Иначе правка
// одной мощности молча обнуляла бы всё остальное в разделе.

const { pbRead, pbPatch, MtCodec: MC } = await import('../renderer/js/meshtastic.js');

const mt2 = new MeshtasticLink();
const wrote = [];
mt2.send = async (b) => { wrote.push(b); };
const fr2 = (b) => mt2.onFrame(new Uint8Array(b));

fr2(pB(3, pU(1, 0xdeadbeef)));
fr2(pB(5, pB(1, [...pU(1, 0), ...pU(7, 10800), ...pU(9, 0), ...pU(12, 1)])));   // device + чужое поле 12
fr2(pB(5, pB(2, [...pU(1, 900), ...tag(2, 0), 1, ...pU(13, 1)])));              // position
fr2(pB(5, pB(7, [...tag(1, 0), 1, ...pU(2, 0)])));                              // bluetooth
fr2(pB(5, pB(5, [...pU(1, 60)])));                                              // display
fr2(pB(5, pB(6, [...pU(1,1), ...pU(2,4), ...pU(7,9), ...pU(8,3), ...pU(9,1),
                 ...pU(10,20), ...pU(11,2), ...pU(15,1)])));                     // lora + чужое поле 15
fr2(pB(10, [...pU(1,0), ...pB(2, [...pB(2,[1]), ...pS(3,'Общий')]), ...pU(3,1)]));
fr2(pB(10, [...pU(1,1), ...pU(3,0)]));
fr2(pU(7, 1));

ok(mt2.state.phase === 'ready', 'Настройки: выгрузка закончена');
const ids = mt2.groups().map((g) => g.id);
ok(['node','radio','device','position','bluetooth','display'].every((k) => ids.includes(k)),
  'Настройки: разобраны все разделы, а не только радио');
ok(ids.includes('ch:0') && ids.includes('ch:1'),
  'Настройки: занятый канал и свободный слот оба доступны');

// Разбор того, что реально ушло в порт
const adminOf = (list) => list.map((b) => pbRead(pbRead(pbRead(pbRead(b).get(1)[0]).get(4)[0]).get(2)[0]));
const sectionOf = (list, field) => {
  const a = adminOf(list).find((m) => m.has(34));
  return pbRead(pbRead(a.get(34)[0]).get(field)[0]);
};
const f32of = (bits) => { const b = new ArrayBuffer(4);
  new DataView(b).setUint32(0, bits >>> 0, true); return new DataView(b).getFloat32(0, true); };
// Программа не даёт начать вторую правку, пока не кончилась первая. В проверках
// мы гоняем их подряд, поэтому очередь освобождаем руками.
const свободно = () => { mt2.pendingWrite = null; mt2.pendingCheck = null; };

// Рабочая частота: то самое число, которое человек ищет в настройках.
// Считается ровно так же, как в их прошивке, — включая подмену пустого имени
// канала названием набора, без которой у большинства плат вышла бы не та частота.
const { mtNameHash, mtOperatingFreq } = await import('../renderer/js/meshtastic.js');
ok(mtNameHash('a') === 177670, 'Частота: djb2 совпадает с эталонным значением');

const freqNow = mt2.operatingFreq();
ok(Math.abs(freqNow.mhz - 869.075) < 0.001,
  'Частота: РФ и Medium Fast с каналом «Общий» дают 869.075 МГц');

const dflt = mtOperatingFreq(
  { region: 9, usePreset: true, preset: 0, bandwidth: 0, channelNum: 0, overrideFreq: 0 }, '');
ok(Math.abs(dflt.mhz - 869.075) < 0.001,
  'Частота: плата с настройками по умолчанию — 869.075 МГц');
ok(/LongFast/.test(dflt.why), 'Частота: пустое имя канала подменено названием набора');

const byslot = mtOperatingFreq(
  { region: 9, usePreset: true, preset: 4, bandwidth: 0, channelNum: 1, overrideFreq: 0 }, '');
ok(Math.abs(byslot.mhz - 868.825) < 0.001, 'Частота: слот 1 — 868.825 МГц');

const unset = mtOperatingFreq(
  { region: 0, usePreset: true, preset: 0, bandwidth: 0, channelNum: 0, overrideFreq: 0 }, '');
ok(unset.mhz === null && /регион не задан/.test(unset.why),
  'Частота: без региона показываем причину, а не выдуманное число');

const own = mtOperatingFreq(
  { region: 9, usePreset: true, preset: 0, bandwidth: 0, channelNum: 0, overrideFreq: 868.95 }, '');
ok(Math.abs(own.mhz - 868.95) < 0.001, 'Частота: заданная вручную перекрывает слот');

const radioGroup = mt2.groups().find((g) => g.id === 'radio');
ok(/869.075/.test(radioGroup.head || ''), 'Частота: видна первой строкой раздела «Радио»');
const slotField = radioGroup.fields.find((f) => f.key === 'channelNum');
ok(slotField.type === 'select' && slotField.options.some(([, t]) => /869.075 МГц/.test(t)),
  'Частота: выбирается из списка мегагерц, а не вводится номером слота');

// Разрешение на правку. Прошивки с версии 2.5 не принимают запись настроек без
// ключа сеанса, а отвергают её молча — поэтому ключ спрашивается перед каждой
// правкой и прикладывается к каждому сообщению.
const КЛЮЧ = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2]);
const дайКлюч = () => fr2(pB(2, [
  ...pU(1, 0x1234abcd), ...pU(2, 0xdeadbeef), ...pU(3, 0),
  ...pB(4, [...pU(1, 6), ...pB(2, [...pB(101, [...КЛЮЧ])])]),
  ...pU(6, 4444),
]));

const ПАРАМЕТРЫ_РАДИО = { region: 9, preset: 4, txPower: 14, hopLimit: 3,
  channelNum: 1, overrideFreq: 868.95, txEnabled: 1, usePreset: 1,
  bandwidth: 0, spreadFactor: 0, codingRate: 0, overrideDuty: 0, boostedGain: 0 };

wrote.length = 0;
свободно();
const rres = mt2.applyGroup('radio', ПАРАМЕТРЫ_РАДИО);
ok(rres.ok, 'Настройки: радио принято');
ok(wrote.length === 1, 'Разрешение: сначала уходит только запрос ключа, запись ждёт');
ok(adminOf(wrote)[0].has(5), 'Разрешение: запрос настроек — это и есть запрос ключа');

wrote.length = 0;
дайКлюч();
ok(wrote.length === 3, 'Разрешение: получив ключ, отправляем начало, правку и конец');
const подписи = adminOf(wrote).map((m) => m.get(101) && m.get(101)[0]);
ok(подписи.every((k) => k && k.length === 8 && k[0] === 9),
  'Разрешение: ключ приложен к каждому сообщению правки');

const lora = sectionOf(wrote, 6);
ok(lora.get(7)[0] === 9 && lora.get(10)[0] === 14, 'Настройки: регион и мощность записаны');
ok(lora.get(11)[0] === 1, 'Настройки: слот частоты записан');
ok(Math.abs(f32of(lora.get(14)[0]) - 868.95) < 0.001, 'Настройки: своя частота записана числом с точкой');
ok(lora.get(15) && lora.get(15)[0] === 1, 'Настройки: чужое поле раздела уцелело');

// Отправитель, получатель и номер пакета — поля ФИКСИРОВАННОЙ длины. Записанные
// переменной длиной, они заставляют плату отвергнуть весь кадр со словами
// «wrong wire type» — молча для человека. Читаются при этом одинаково, поэтому
// на приёме ошибка не видна: проверять надо именно метку поля в исходящем кадре.
{
  const кадр = MC.adminPacket(0x9e758d18, MC.admGetConfigRequest(Mt.ADM_TYPE_LORA), 0x0b9fafab);
  const внутри = pbRead(kадрPacket(кадр));
  ok(кадр.includes(0x15), 'Кадр: получатель помечен как поле фиксированной длины (0x15)');
  ok(кадр.includes(0x35), 'Кадр: номер пакета помечен как поле фиксированной длины (0x35)');
  ok((внутри.get(2)[0] >>> 0) === 0x9e758d18, 'Кадр: получатель читается обратно верно');
  ok((внутри.get(6)[0] >>> 0) === 0x0b9fafab, 'Кадр: номер пакета читается обратно верно');
  const текст = MC.textPacket({ channel: 0, text: 'проверка', to: 0x9e758d18, id: 0x11223344 });
  const тп = pbRead(pbRead(текст).get(1)[0]);
  ok((тп.get(2)[0] >>> 0) === 0x9e758d18, 'Кадр: у обычного сообщения получатель тоже верен');
  ok(текст.includes(0x15) && текст.includes(0x35),
    'Кадр: обычное сообщение тоже метит поля фиксированной длиной');
}
function kадрPacket(b) { return pbRead(b).get(1)[0]; }

wrote.length = 0;
свободно();
mt2.applyGroup('device', { role: 2, nodeInfoSecs: 3600 });
wrote.length = 0;
дайКлюч();
const dev = sectionOf(wrote, 1);
ok(dev.get(1)[0] === 2 && dev.get(7)[0] === 3600, 'Настройки: роль устройства записана');
ok(dev.get(12) && dev.get(12)[0] === 1, 'Настройки: чужое поле раздела устройства уцелело');

свободно();
ok(!mt2.applyGroup('bluetooth', { enabled: 1, mode: 1, fixedPin: 12 }).ok,
  'Настройки: короткий постоянный ПИН отвергнут');
свободно();
ok(!mt2.applyGroup('radio', { region: 9, preset: 4, txPower: 27, hopLimit: 3, channelNum: 0,
  overrideFreq: 0, txEnabled: 1, usePreset: 1, bandwidth: 0, spreadFactor: 0, codingRate: 0,
  overrideDuty: 0 }).ok, 'Настройки: мощность выше предела региона отвергнута');
свободно();
ok(!mt2.applyGroup('ch:0', { name: '', psk: '' }).ok,
  'Настройки: основной канал выключить нельзя');

wrote.length = 0;
свободно();
ok(mt2.applyGroup('ch:1', { name: 'Дежурный', psk: '00112233445566778899aabbccddeeff' }).ok,
  'Настройки: новый канал принят');
wrote.length = 0;
дайКлюч();
const chAdm = adminOf(wrote).find((m) => m.has(33));
const chan = pbRead(chAdm.get(33)[0]);
const cset = pbRead(chan.get(2)[0]);
ok(chan.get(1)[0] === 1 && chan.get(3)[0] === 2, 'Настройки: слот занят как дополнительный канал');
ok(new TextDecoder().decode(cset.get(3)[0]) === 'Дежурный', 'Настройки: название канала записано');
ok(cset.get(2)[0].length === 16, 'Настройки: ключ канала записан целиком');
свободно();
ok(!mt2.applyGroup('ch:1', { name: 'X', psk: 'AQID' }).ok,
  'Настройки: ключ негодной длины отвергнут до отправки');

// Проверка связи: отвечает на вопрос «слышит ли плата служебные команды».
const проверка = [];
mt2.addEventListener('apply', (e) => { if (e.detail.groupId === 'diag') проверка.push(e.detail); });
wrote.length = 0;
ok(mt2.applyGroup('diag', {}).ok, 'Проверка: запускается');
ok(wrote.length === 1 && adminOf(wrote)[0].has(5),
  'Проверка: посылает служебный запрос и ничего не меняет');
дайКлюч();
ok(проверка.length === 1 && проверка[0].ok && /ключ сеанса/.test(проверка[0].text),
  'Проверка: ответ платы признан успехом');

// «Управляемый» узел: плата сама запретила правку с компьютера. Это надо
// увидеть в её же настройках, а не выяснять молчанием — она и будет молчать.
const мтУпр = new MeshtasticLink();
мтУпр.send = async () => {};
мтУпр.state = { ...мтУпр.state, phase: 'ready', myNodeNum: 0xdeadbeef,
  cfg: { security: { isManaged: true } } };
const упр = мтУпр.applyGroup('diag', {});
ok(!упр.ok && /управляемого/.test(упр.why),
  'Управляемый узел: причина названа сразу, без бесполезного ожидания');

// Признак «управляемого» узла у прошивок постарше лежит в разделе устройства.
// Проверяя только новое место, мы объявили бы такую плату свободной.
const мтСтарая = new MeshtasticLink();
мтСтарая.send = async () => {};
мтСтарая.state = { ...мтСтарая.state, phase: 'ready', myNodeNum: 1,
  cfg: { device: { isManaged: true } } };
ok(мтСтарая.managed().yes, 'Управляемый узел: виден и в разделе устройства');
const стар = мтСтарая.applyGroup('diag', {});
ok(!стар.ok && /управляемого/.test(стар.why),
  'Управляемый узел: старое расположение признака тоже останавливает проверку');

const мтНеЗнаем = new MeshtasticLink();
мтНеЗнаем.send = async () => {};
мтНеЗнаем.state = { ...мтНеЗнаем.state, phase: 'ready', myNodeNum: 1, cfg: {} };
ok(!мтНеЗнаем.managed().yes && мтНеЗнаем.managed().known === false,
  'Управляемый узел: «не сообщила» отличается от «нет»');

// Раздел безопасности должен разбираться, а не выбрасываться
const секКадр = pB(5, pB(8, [...tag(4, 0), 1, ...tag(6, 0), 0]));
const мтСек = new MeshtasticLink();
мтСек.send = async () => {};
мтСек.onFrame(new Uint8Array(секКадр));
ok(мтСек.state.cfg.security && мтСек.state.cfg.security.isManaged === true,
  'Управляемый узел: признак прочитан из раздела безопасности');

// Проверка в два хода: молчание на служебное ещё ничего не доказывает,
// а вот ответ на обычную команду сразу разделяет две разные беды.
const мтТихая = new MeshtasticLink();
мтТихая.send = async () => {};
мтТихая.state = { ...мтТихая.state, phase: 'ready', myNodeNum: 0xdeadbeef };
const исходы = [];
мтТихая.addEventListener('apply', (e) => исходы.push(e.detail.text));
мтТихая.selfTest();
мтТихая.selfTestStage2();                       // первый ход промолчал
ok(/проверяю обычной командой/.test(исходы.join(' ')),
  'Проверка: молчание на служебное ведёт ко второму ходу, а не к приговору');
мтТихая.selfTestConfigCame();                   // а обычная команда прошла
ok(/правку настроек — нет/.test(исходы.join(' ')) && /is_managed/.test(исходы.join(' ')),
  'Проверка: ответ на обычную команду отделяет закрытое управление от потери связи');

// Отказ платы должен доходить до человека словами — и до ОКНА, а не только
// в журнал: иначе отвергнутая правка неотличима от принятой.
let refused = null;
let сказано = null;
mt2.addEventListener('refused', (e) => { refused = e.detail; });
mt2.addEventListener('apply', (e) => { сказано = e.detail; });
fr2(pB(2, [...pU(1, 0xdeadbeef), ...pU(2, 0xdeadbeef), ...pU(3, 0),
  ...pB(4, [...pU(1, 5), ...pB(2, pU(3, 33))]), ...pU(6, 77)]));
ok(/запрещена/.test(refused || ''), 'Настройки: отказ устройства переведён на русский');
ok(сказано && !сказано.ok && /отказала/.test(сказано.text),
  'Настройки: отказ виден в окне, а не только в журнале');

// Подтверждение: не верим слову «отправлено», а перечитываем плату.
свободно();
mt2.applyGroup('radio', ПАРАМЕТРЫ_РАДИО);
дайКлюч();
сказано = null;
// Плата отвечает теми же значениями, что мы просили
fr2(pB(5, pB(6, [...pU(1, 1), ...pU(2, 4), ...pU(7, 9), ...pU(8, 3), ...pU(9, 1),
  ...pU(10, 14), ...pU(11, 1), ...pF(14, 868.95)])));
fr2(pU(7, 2));
ok(сказано && сказано.ok && /подтвердила/.test(сказано.text),
  'Подтверждение: совпавшие значения признаны принятыми');

// А теперь плата «забыла» мощность — правка не легла, и это должно быть видно
свободно();
mt2.applyGroup('radio', ПАРАМЕТРЫ_РАДИО);
дайКлюч();
сказано = null;
fr2(pB(5, pB(6, [...pU(1, 1), ...pU(2, 4), ...pU(7, 9), ...pU(8, 3), ...pU(9, 1),
  ...pU(10, 20), ...pU(11, 1), ...pF(14, 868.95)])));
fr2(pU(7, 3));
ok(сказано && !сказано.ok && /Мощность/.test(сказано.text),
  'Подтверждение: расхождение названо поимённо, а не скрыто');
ok(!/868\.9500122/.test(сказано.text),
  'Подтверждение: округление 32-разрядного числа не выдаётся за расхождение');

// ---------------------------------------------------- запись настроек MeshCore
const mc4 = new MeshCoreLink();
const mcWrote = [];
mc4.send = async (b) => { mcWrote.push(b); };
mc4.start();
mc4.onFrame(McCodec.parse(selfInfo));
mc4.onFrame(McCodec.parse(deviceInfo));
mc4.onFrame(McCodec.parse(new Uint8Array([Mc.RESP_OK])));
for (let i = 0; i < 4; i++) mc4.onFrame(McCodec.parse(i < 2 ? chanInfo(i, 'К' + i) : emptyChan(i)));
mc4.onFrame(McCodec.parse(cat(new Uint8Array([Mc.RESP_CONTACTS_START]), u32le(0))));
mc4.onFrame(McCodec.parse(cat(new Uint8Array([Mc.RESP_END_OF_CONTACTS]), u32le(1))));
ok(mc4.state.phase === 'ready', 'MeshCore: готов к правке');
ok(mc4.groups().map((g) => g.id).join(',') === 'node,radio,geo,other,ch:0,ch:1,ch:2',
  'MeshCore: разделы правки на месте, включая свободный слот');

mcWrote.length = 0;
ok(mc4.applyGroup('radio', { freq: 868.95, bw: 125, sf: 9, cr: 5, txPower: 14 }).ok,
  'MeshCore: настройки радио приняты');
const rf = mcWrote.find((b) => b[0] === Mc.CMD_SET_RADIO_PARAMS);
const rdv = new DataView(rf.buffer, rf.byteOffset, rf.byteLength);
ok(rdv.getUint32(1, true) === 868950 && rdv.getUint32(5, true) === 125000,
  'MeshCore: частота и полоса умножены на тысячу, как ждёт прошивка');
ok(!mc4.applyGroup('radio', { freq: 868.95, bw: 125, sf: 4, cr: 5, txPower: 14 }).ok,
  'MeshCore: негодный SF отвергнут до отправки');
ok(!mc4.applyGroup('radio', { freq: 868.95, bw: 125, sf: 9, cr: 5, txPower: 99 }).ok,
  'MeshCore: мощность выше возможностей платы отвергнута');

mc4.queue = []; mc4.pending = null; mcWrote.length = 0;
ok(mc4.applyGroup('geo', { lat: 55.7558, lon: 37.6176 }).ok, 'MeshCore: координаты приняты');
const gf = mcWrote.find((b) => b[0] === Mc.CMD_SET_ADVERT_LATLON);
const gdv = new DataView(gf.buffer, gf.byteOffset, gf.byteLength);
ok(gdv.getInt32(1, true) === 55755800, 'MeshCore: широта в микроградусах');
ok(!mc4.applyGroup('geo', { lat: 200, lon: 0 }).ok, 'MeshCore: невозможная широта отвергнута');

mc4.queue = []; mc4.pending = null; mcWrote.length = 0;
ok(!mc4.applyGroup('other', { pin: 123, manualAdd: 0 }).ok, 'MeshCore: короткий ПИН отвергнут');
ok(mc4.applyGroup('other', { pin: 0, manualAdd: 1 }).ok, 'MeshCore: ПИН можно снять нулём');
// Вторая команда уйдёт только после ответа на первую — очередь работает.
mc4.onFrame(McCodec.parse(new Uint8Array([Mc.RESP_OK])));
const of = mcWrote.find((b) => b[0] === Mc.CMD_SET_OTHER_PARAMS);
ok(of && of[1] === 1, 'MeshCore: ручное добавление узлов записано');

// Очередь после правки радио ждёт перечитывания — оно проверено выше и здесь
// только мешает. Освобождаем её, чтобы смотреть на канал, а не на очередь.
mc4.queue = [];
mc4.pending = null;
mcWrote.length = 0;
ok(mc4.applyGroup('ch:2', { name: 'Новый', psk: '00112233445566778899aabbccddeeff' }).ok,
  'MeshCore: новый канал принят');
const cf = mcWrote.find((b) => b[0] === Mc.CMD_SET_CHANNEL);
ok(cf.length === 50 && cf[1] === 2, 'MeshCore: кадр канала ровно 50 байт');
ok(!mc4.applyGroup('ch:2', { name: 'X', psk: 'AQID' }).ok,
  'MeshCore: ключ не 16 байт отвергнут');

// Разбор потока: журнал вперемешку с кадрами и разрыв посередине
const fr = new MtFramer();
const got = [], logs = [];
const real = MtCodec.wrap(new Uint8Array(pU(7, 5)));
const stream = cat(enc.encode('INFO | загрузка\n'), real.subarray(0, 3));
fr.feed(stream, (f) => got.push(f), (l) => logs.push(l));
ok(got.length === 0 && logs[0] === 'INFO | загрузка', 'Meshtastic: журнал отделён, обрывок придержан');
fr.feed(real.subarray(3), (f) => got.push(f), (l) => logs.push(l));
ok(got.length === 1, 'Meshtastic: кадр собран из двух кусков');
fr.feed(MtCodec.wake(), (f) => got.push(f), () => {});
ok(got.length === 1, 'Meshtastic: байты пробуждения за кадры не приняты');

console.log(fail.length ? '\nПРОВАЛЕНО: ' + fail.length : '\nвсе проверки пройдены');
process.exit(fail.length ? 1 : 0);
