/* ЭФИРНЕТ — прикидка дальности и пропускной способности прямо в браузере.
   Считаем честно: время в эфире по формуле LoRa, дальность — эмпирическая оценка,
   о чём под калькулятором сказано прямым текстом. */
(function () {
  const root = document.getElementById('rangeSim');
  if (!root) return;

  const $ = (id) => document.getElementById(id);
  const env = $('simEnv'), h = $('simH'), sf = $('simSF'), hops = $('simHops');

  // Время в эфире LoRa: символ = 2^SF / BW, плюс преамбула и служебные символы.
  function airtimeMs(sfv, payload) {
    const BW = 125000, CR = 1, DE = sfv >= 11 ? 1 : 0, IH = 0, CRC = 1, PREAMBLE = 8;
    const tSym = Math.pow(2, sfv) / BW * 1000;
    const tPre = (PREAMBLE + 4.25) * tSym;
    const num = 8 * payload - 4 * sfv + 28 + 16 * CRC - 20 * IH;
    const den = 4 * (sfv - 2 * DE);
    const nPay = 8 + Math.max(Math.ceil(num / den) * (CR + 4), 0);
    return tPre + nPay * tSym;
  }

  function update() {
    const k = parseFloat(env.value);           // коэффициент местности
    const hv = parseInt(h.value, 10);          // высота антенны
    const sv = parseInt(sf.value, 10);
    const hp = parseInt(hops.value, 10);

    $('simHv').value = hv;
    $('simSFv').value = sv;
    $('simHopsv').value = hp;

    // База 4 км на SF9 в открытой местности; каждый шаг SF даёт примерно +25% дальности,
    // высота антенны — через корень (радиогоризонт растёт как sqrt(h)).
    const base = 4 * k * Math.pow(1.25, sv - 9) * Math.sqrt(hv / 2);
    const total = base * (hp + 1);

    const air = airtimeMs(sv, 60);
    const perHour = Math.floor(3600 * 1000 * 0.10 / air);   // скважность 10%

    $('simRange').textContent = (total >= 10 ? total.toFixed(0) : total.toFixed(1)) + ' км';
    $('simAir').textContent   = air.toFixed(0) + ' мс';
    $('simRate').textContent  = perHour.toLocaleString('ru-RU');
  }

  [env, h, sf, hops].forEach((el) => el.addEventListener('input', update));
  update();
})();
