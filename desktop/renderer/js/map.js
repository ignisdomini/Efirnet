// ЭФИРНЕТ — карта сети. Leaflet и тайлы OpenStreetMap: своих серверов карт
// у проекта нет, а привязываться к платным было бы странно для сети,
// которая существует именно на случай отсутствия связи.

let map = null;
let layer = null;
let meMarker = null;

// Метка узла рисуется разметкой, а не картинкой: имя у каждого своё,
// и заранее нарисованным значком такое не покрыть.
function nodeIcon(name, fresh, alarm) {
  const color = alarm ? '#FF3B3B' : (fresh ? '#FFB020' : '#8A6A2E');
  return L.divIcon({
    className: '',
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-14px)">
             <div style="width:14px;height:14px;border-radius:50%;background:${color};
                         box-shadow:0 0 0 4px ${color}33,0 0 10px ${color}88"></div>
             <div style="margin-top:3px;padding:2px 7px;border-radius:6px;white-space:nowrap;
                         background:rgba(11,11,13,.92);border:1px solid ${color}99;
                         color:${color};font:600 12px/1.2 'Segoe UI',sans-serif">${name}</div>
           </div>`,
    iconSize: [0, 0],
  });
}

export function initMap() {
  // Leaflet с версии 1.9 подставляет в угол карты свой значок с флагом.
  // Убираем префикс целиком, оставляя ссылку на саму библиотеку текстом.
  // Строка «© OpenStreetMap» остаётся обязательно: этого требует лицензия
  // картографических данных ODbL, и убирать её нельзя.
  map = L.map('map', { zoomControl: true, attributionControl: true })
    .setView([55.75, 37.62], 5);
  map.attributionControl.setPrefix('Leaflet');

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap',
  }).addTo(map);

  layer = L.layerGroup().addTo(map);

  // Карта создаётся в скрытой вкладке и не знает своего размера,
  // поэтому при первом показе её надо пересчитать — иначе видна серая полоса.
  window.addEventListener('efir-map-shown', () => setTimeout(() => map.invalidateSize(), 60));
  window.addEventListener('efir-focus', (e) => {
    map.setView([e.detail.lat, e.detail.lon], 14);
  });
}

export function setNodes(nodes) {
  if (!layer) return;
  layer.clearLayers();
  const pts = [];
  for (const n of nodes) {
    if (n.lat == null || n.lon == null) continue;
    const fresh = Date.now() - (n.seen || 0) < 15 * 60000;
    const name = n.name || (n.id >>> 0).toString(16).toUpperCase().padStart(8, '0').slice(-4);
    const m = L.marker([n.lat, n.lon], { icon: nodeIcon(name, fresh, n.alarm) }).addTo(layer);
    const seen = n.seen ? new Date(n.seen).toLocaleTimeString('ru') : '—';
    m.bindPopup(`<b>${name}</b><br>слышали в ${seen}` +
      (n.rssi ? `<br>RSSI ${n.rssi} дБм, SNR ${(n.snr || 0).toFixed(1)}` : '') +
      (n.batt != null ? `<br>батарея ${n.batt}%` : ''));
    pts.push([n.lat, n.lon]);
  }
  if (pts.length === 1) map.setView(pts[0], Math.max(map.getZoom(), 12));
  else if (pts.length > 1) map.fitBounds(L.latLngBounds(pts).pad(0.25));
}

export function setMe(me) {
  if (!map || !me) return;
  const icon = L.divIcon({
    className: '',
    html: `<div style="width:16px;height:16px;border-radius:50%;background:#F2EDE3;
                       border:3px solid #0A0E14;box-shadow:0 0 0 4px rgba(242,237,227,.25);
                       transform:translate(-50%,-50%)"></div>`,
    iconSize: [0, 0],
  });
  if (meMarker) meMarker.setLatLng([me.lat, me.lon]).setIcon(icon);
  else meMarker = L.marker([me.lat, me.lon], { icon }).addTo(map).bindPopup('Я');
}
