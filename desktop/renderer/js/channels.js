// ЭФИРНЕТ — 25 тематических каналов. Зеркало firmware/include/channels.h
// и seedChannels() на сервере: номера обязаны совпадать, иначе собеседники
// окажутся в разных каналах с одинаковыми названиями.
//
// enc — канал шифрованный: без общей парольной фразы участники не прочитают
// друг друга. online — канал выходит в интернет через шлюз; таких всего два.

export const CHANNELS = [
  { n: 1,  title: 'ЧС и тревога',        icon: '🆘', enc: false, online: true, fixed: true },
  { n: 2,  title: 'Общий',               icon: '💬', enc: false },
  { n: 3,  title: 'Рядом',               icon: '📍', enc: false, note: 'только прямая слышимость' },
  { n: 4,  title: 'Туризм и походы',     icon: '🥾', enc: false },
  { n: 5,  title: 'Охота и рыбалка',     icon: '🎣', enc: false },
  { n: 6,  title: 'Погода',              icon: '🌦', enc: false },
  { n: 7,  title: 'Поиск и спасение',    icon: '🔦', enc: false, online: true },
  { n: 8,  title: 'Медицина',            icon: '⚕️', enc: false },
  { n: 9,  title: 'Дороги и транспорт',  icon: '🚗', enc: false },
  { n: 10, title: 'Радиолюбители',       icon: '📻', enc: false },
  { n: 11, title: 'Барахолка',           icon: '🏷', enc: false },
  { n: 12, title: 'Семья',               icon: '👨‍👩‍👧', enc: true },
  { n: 13, title: 'Дача и СНТ',          icon: '🏡', enc: true },
  { n: 14, title: 'Объект и вахта',      icon: '🏗', enc: true },
  { n: 15, title: 'Ферма',               icon: '🐄', enc: false },
  { n: 16, title: 'Горы',                icon: '⛰', enc: false },
  { n: 17, title: 'Море и реки',         icon: '⚓', enc: false },
  { n: 18, title: 'Экспедиции',          icon: '🏕', enc: true },
  { n: 19, title: 'Оффроуд',             icon: '🛻', enc: false },
  { n: 20, title: 'Дроны и RC',          icon: '🚁', enc: false },
  { n: 21, title: 'Игры и страйкбол',    icon: '🎯', enc: false },
  { n: 22, title: 'Школа и дети',        icon: '🏫', enc: true },
  { n: 23, title: 'Поиск животных',      icon: '🐾', enc: false },
  { n: 24, title: 'Поддержка',           icon: '🛠', enc: false },
  { n: 25, title: 'Тест и отладка',      icon: '🧪', enc: false },
];

export function channelByNumber(n) {
  return CHANNELS.find((c) => c.n === n) || { n, title: `Канал ${n}`, icon: '📡', enc: false };
}
