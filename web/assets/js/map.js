/* ЭФИРНЕТ — карта узлов на Leaflet. Тайлы OpenStreetMap, никаких коммерческих карт. */
(function () {
  const el = document.getElementById('map');
  if (!el || typeof L === 'undefined') return;

  const params = new URLSearchParams(location.search);
  const focusLat = parseFloat(params.get('lat'));
  const focusLon = parseFloat(params.get('lon'));

  // Leaflet с версии 1.9 подставляет в угол карты свой значок с флагом.
  // Убираем префикс целиком, оставляя ссылку на саму библиотеку текстом.
  // Строка «© OpenStreetMap» остаётся обязательно: этого требует лицензия
  // картографических данных ODbL, и убирать её нельзя.
  const map = L.map(el, { zoomControl: true, attributionControl: true })
    .setView([55.75, 37.62], 4);   // умолчание — центр европейской части
  map.attributionControl.setPrefix('<a href="https://leafletjs.com" rel="noopener">Leaflet</a>');

  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap',
  }).addTo(map);

  const layer = L.layerGroup().addTo(map);

  function icon(cls) {
    return L.divIcon({ className: '', html: `<div class="nmark ${cls}"></div>`, iconSize: [16, 16], iconAnchor: [8, 8] });
  }

  function ago(mins) {
    if (mins < 1) return 'только что';
    if (mins < 60) return mins + ' мин назад';
    if (mins < 1440) return Math.round(mins / 60) + ' ч назад';
    return Math.round(mins / 1440) + ' сут назад';
  }

  let fitted = false;

  async function load() {
    let j;
    try {
      j = await (await fetch('/api/nodes.php', { cache: 'no-store' })).json();
    } catch (e) { return; }

    layer.clearLayers();
    const pts = [];

    (j.nodes || []).forEach((n) => {
      const m = L.marker([n.lat, n.lon], { icon: icon(n.online ? 'nmark--on' : 'nmark--off') });
      m.bindPopup(
        `<b>${n.name}</b><br>` +
        `<span style="font-family:monospace">${n.id}</span><br>` +
        `${n.online ? 'в сети' : 'был ' + ago(n.mins)}<br>` +
        `батарея ${n.batt}% · RSSI ${n.rssi} · SNR ${n.snr.toFixed(1)}<br>` +
        `прошивка ${n.fw || '—'}`
      );
      m.addTo(layer);
      pts.push([n.lat, n.lon]);
    });

    (j.alarms || []).forEach((a) => {
      const m = L.marker([a.lat, a.lon], { icon: icon('nmark--sos'), zIndexOffset: 1000 });
      m.bindPopup(`<b>🆘 ТРЕВОГА</b><br>от ${a.id}<br>${a.text || ''}<br>` +
                  new Date(a.ts * 1000).toLocaleString('ru-RU'));
      m.addTo(layer);
      pts.push([a.lat, a.lon]);
    });

    const cnt = document.getElementById('mapcount');
    if (cnt) cnt.textContent = `узлов на карте: ${(j.nodes || []).length}`;

    // Подгоняем масштаб один раз: иначе карта будет прыгать под руками у того,
    // кто её уже подвинул сам.
    if (!fitted && pts.length) {
      fitted = true;
      if (isFinite(focusLat) && isFinite(focusLon)) map.setView([focusLat, focusLon], 13);
      else if (pts.length === 1) map.setView(pts[0], 12);
      else map.fitBounds(L.latLngBounds(pts).pad(0.2));
    } else if (!fitted && isFinite(focusLat) && isFinite(focusLon)) {
      fitted = true;
      map.setView([focusLat, focusLon], 13);
    }
  }

  load();
  setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30000);
})();
