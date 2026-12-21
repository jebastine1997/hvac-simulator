/* Rainwater harvesting: roof catchment, pre-tank filter, underground storage tank with overflow, submersible pumps lifting
   to a header tank in the plant room, mains top-up through a Type AA air gap, UV disinfection, and WC flushing demand. */
(function () {
  const { clamp, drive, logOnce, logMsg, f1, base } = SIM;
  const TANK = 20000, HDR = 600;
  function make() {
    const I = base({ lvl: 60, hl: 70, P: [drive(), drive()], pm: ['auto', 'auto'], duty: 0, fill: 0, top: 0, rainUsed: 0, mainsUsed: 0, ofl: 0,
      filtF: 0, solF: 0, hsF: 0, uvF: 0, tripF: [0, 0],
      sup: { rain: 1, demand: 1.0, mainsOn: 1 } });
    for (let i = 0; i < 3000; i++) step(I, 0.1, null);
    clearHistory(I); I.rainUsed = 0; I.mainsUsed = 0; return I;
  }
  function clearHistory(I) { I.t = 0; I.log = []; I.flags = {}; I.since = {}; I.hist = []; }
  function step(I, dt, ext) {
    I.t += dt;
    const S = I.sup, power = ext ? ext.power !== false : true, rain = ext ? ext.rain : S.rain, dem = ext ? ext.demand : S.demand, mainsOn = ext ? ext.mainsOn !== false : !!S.mainsOn;
    /* roof: 2000 m², runoff 0.8; the filter passes 90 % to the tank, or 30 % when blocked */
    const Qroof = rain * 2000 * 0.8 / 3600, Qtank = Qroof * (I.filtF ? 0.3 : 0.9);
    /* header tank control on its level switch (stuck fault reads 80 %) */
    const hRead = SIM.sensorRead(I,"rain","header",I.hsF ? 95 : I.hl);
    if (hRead < 40) I.fill = 1; if (hRead > 90) I.fill = 0;
    if (I.lvl < 10) I.lock = 1; if (I.lvl > 15) I.lock = 0; /* dry-run float with hysteresis */
    const rainOK = !I.lock;
    const ok = (i) => !I.P[i].fail && I.pm[i] === 'auto', d = I.duty;
    I.P.forEach((p, i) => { if (I.tripF[i] && !p.fail) p.fail = 'trip'; p.run = rainOK && ((I.pm[i] === 'hand' && !p.fail) || (I.fill && ok(i) && (i === d || !ok(d)))) ? 1 : 0; p.en = p.run && power ? 1 : 0; p.spd += clamp(p.en - p.spd, -dt / 3, dt / 3); });
    const Qpump = I.P.reduce((a, p) => a + p.spd * 2.5, 0);
    /* mains top-up through a Type AA air gap when the header is low and rainwater cannot fill it */
    if (hRead < 25 && Qpump < 0.5) I.top = 1; if (hRead > 50 || Qpump > 0.5) I.top = 0;
    const Qtop = I.top && !I.solF && mainsOn && power ? 2 : 0;
    const hV = (I.hl / 100) * HDR, Qwc = hV > 5 ? dem : 0;
    I.hl = clamp(((hV + (Qpump + Qtop - Qwc) * dt) / HDR) * 100, 0, 100);
    const V = (I.lvl / 100) * TANK + (Qtank - Qpump) * dt;
    I.ofl = V > TANK ? 1 : 0; I.lvl = clamp((Math.min(V, TANK) / TANK) * 100, 0, 100);
    I.rainUsed += (Qwc * (Qpump > 0 || !Qtop ? 1 : 0.2)) * dt / 1000; I.mainsUsed += Qtop * dt / 1000;
    if (I.hl < 5 && dem > 0.2) logOnce(I, 'wc', 'Header tank empty: WCs cannot flush');
    if (I.uvF) logOnce(I, 'uv', 'UV lamp failed: harvested water is not being disinfected');
    I.r = { power, rain, Qroof, Qtank, Qpump, Qtop, Qwc, dem, hRead, mainsOn, pct: I.rainUsed + I.mainsUsed > 0.01 ? (I.rainUsed / (I.rainUsed + I.mainsUsed)) * 100 : 100 };
  }
  function repair(I) { I.P.forEach((p) => (p.fail = '')); Object.assign(I, { filtF: 0, solF: 0, hsF: 0, uvF: 0, tripF: [0, 0], jobs: [], flags: {} }); I.hl = Math.max(I.hl, 50); }
  const pst = (I, i) => { const p = I.P[i]; return p.fail ? 'TRIPPED' : !I.r.power && p.run ? 'NO POWER' : I.pm[i] === 'off' ? 'Off' : p.en ? 'Running' : I.lock ? 'Locked: tank low' : 'Standby'; };
  const svg = () => `<svg viewBox="0 0 1000 560" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Rainwater harvesting: roof and downpipe, filter, underground tank with overflow, pumps, header tank with mains top-up air gap, UV unit and WC flushing">
 <g data-tip="roof"><path d="M20 90 L180 40 L340 90 Z" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="180" y="78" text-anchor="middle" class="s">roof 2000 m²</text><g id="drops"></g><text id="rt" x="20" y="30" class="s"></text><path d="M330 90 V200 H380" stroke="var(--mut)" stroke-width="7" fill="none"/></g>
 <g data-tip="filt"><rect x="380" y="180" width="50" height="50" rx="6" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="405" y="250" text-anchor="middle" class="m s">filter</text><text id="fft" x="405" y="268" text-anchor="middle" class="s"></text><path d="M430 215 H470 V300" stroke="var(--mut)" stroke-width="5" fill="none"/></g>
 <rect x="0" y="290" width="600" height="270" fill="#8a6a3a" opacity=".15"/>
 <g data-tip="tank"><rect x="200" y="300" width="380" height="240" rx="20" fill="var(--bg)" stroke="var(--ink)" stroke-width="3"/><rect id="wat" x="203" y="400" width="374" height="137" fill="#7fb7a7" opacity=".6"/><text x="390" y="555" text-anchor="middle" class="m s">underground tank 20 m³</text><text id="lt" x="390" y="340" text-anchor="middle" style="font-size:18px"></text></g>
 <g data-tip="ofl"><path d="M200 330 H120 V420" stroke="var(--mut)" stroke-width="5" fill="none"/><text x="40" y="440" class="s">overflow to</text><text x="40" y="456" class="s">storm drain</text><text id="oft" x="40" y="476" class="s"></text></g>
 ${[0, 1].map((i) => `<g data-tip="p${i}"><rect x="${300 + i * 120}" y="480" width="40" height="50" rx="8" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><g id="pi${i}" class="spin"><path d="M${310 + i * 120} 505 h20 M${320 + i * 120} 495 v20" stroke="var(--ink)" stroke-width="3"/></g><path d="M${320 + i * 120} 480 V260 H640" stroke="#7fb7a7" stroke-width="4" fill="none"/><text id="pt${i}" x="${320 + i * 120}" y="470" text-anchor="middle" class="m s"></text></g>`).join('')}
 <g data-tip="uv"><rect x="600" y="240" width="60" height="40" rx="6" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="630" y="265" text-anchor="middle" class="s">UV</text><text id="uvt" x="630" y="296" text-anchor="middle" class="s"></text></g>
 <g data-tip="hdr"><rect x="700" y="160" width="160" height="160" fill="var(--bg)" stroke="var(--ink)" stroke-width="3"/><rect id="hw" x="703" y="240" width="154" height="77" fill="#7fb7a7" opacity=".6"/><text x="780" y="340" text-anchor="middle" class="m s">header tank 600 L</text><text id="ht" x="780" y="190" text-anchor="middle" class="s"></text><path d="M660 260 H700" stroke="#7fb7a7" stroke-width="4"/></g>
 <g data-tip="top"><path d="M960 60 H800 V120" stroke="var(--cob)" stroke-width="6" fill="none"/><text x="820" y="50" class="s">mains top-up</text><rect x="785" y="80" width="30" height="20" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><text id="tpt" x="822" y="96" class="s"></text><line x1="770" x2="830" y1="126" y2="126" stroke="var(--red)" stroke-dasharray="4 3"/><text x="840" y="132" class="s" style="fill:var(--red)">Type AA air gap</text><path id="tj" d="M800 120 V170" stroke="var(--cob)" stroke-width="4" class="flow"/></g>
 <g data-tip="wc"><path d="M860 300 H930 V400" stroke="#7fb7a7" stroke-width="5" fill="none"/><rect x="890" y="400" width="90" height="60" rx="6" fill="var(--zone)" stroke="var(--ink)"/><text x="935" y="424" text-anchor="middle" class="s" style="font-weight:700">WC flushing</text><text id="wct" x="935" y="446" text-anchor="middle" class="s"></text></g>
 <text id="sav" x="700" y="520" class="s"></text>
 <g class="hl" pointer-events="none"></g>
</svg>`;
  function draw(I, q) {
    const r = I.r;
    q('rt').textContent = r.rain > 0 ? 'Rain ' + f1(r.rain) + ' mm/h → ' + f1(r.Qroof) + ' L/s off the roof' : 'Dry';
    q('drops').innerHTML = r.rain > 0 ? [60, 120, 180, 240, 300].map((x) => `<path d="M${x} 10 l-6 14" stroke="var(--cob)" stroke-width="2"/>`).join('') : '';
    q('fft').textContent = I.filtF ? 'BLOCKED' : 'clean'; q('fft').style.fill = I.filtF ? 'var(--red)' : 'var(--ink)';
    const h = 2.34 * I.lvl; q('wat').setAttribute('y', 537 - h); q('wat').setAttribute('height', h); q('lt').textContent = Math.round(I.lvl) + ' %';
    q('oft').textContent = I.ofl ? 'OVERFLOWING' : ''; [0, 1].forEach((i) => { q('pi' + i).style.animationPlayState = I.P[i].spd > 0.05 ? 'running' : 'paused'; q('pt' + i).textContent = pst(I, i); q('pt' + i).style.fill = I.P[i].fail ? 'var(--red)' : 'var(--mut)'; });
    q('uvt').textContent = I.uvF ? 'LAMP FAILED' : 'on'; q('uvt').style.fill = I.uvF ? 'var(--red)' : 'var(--grn)';
    const hh = 1.54 * I.hl; q('hw').setAttribute('y', 317 - hh); q('hw').setAttribute('height', hh); q('ht').textContent = Math.round(I.hl) + ' % (switch reads ' + Math.round(r.hRead) + ')';
    q('tpt').textContent = r.Qtop > 0 ? 'OPEN' : I.solF ? 'STUCK SHUT' : 'shut'; q('tj').style.opacity = r.Qtop > 0 ? 1 : 0;
    q('wct').textContent = f1(r.Qwc) + ' of ' + f1(r.dem) + ' L/s'; q('wct').style.fill = r.Qwc < r.dem - 0.05 ? 'var(--red)' : 'var(--ink)';
    q('sav').textContent = 'Rainwater share ' + Math.round(r.pct) + ' % · mains used ' + f1(I.mainsUsed) + ' m³';
  }
  function tips(I) {
    const r = I.r, T = {
      roof: ['Roof catchment', 'Rain off the roof is collected by the gutters and downpipes.', () => f1(r.Qroof) + ' L/s'],
      filt: ['Pre-tank filter', 'Removes leaves and grit; the dirty water goes to the drain. A blocked filter sends most of the rain to waste.', () => (I.filtF ? 'BLOCKED: only 30 % reaches the tank' : 'Clean: 90 % reaches the tank')],
      tank: ['Underground storage tank', 'Stores the rainwater. Below 10 % the pumps are locked off to protect them.', () => Math.round(I.lvl) + ' %'],
      ofl: ['Overflow', 'When the tank is full the extra goes to the storm drain.', () => (I.ofl ? 'Overflowing' : 'Not overflowing')],
      uv: ['UV disinfection', 'Ultraviolet light kills bacteria in the harvested water before it is used. Lamps need replacing about once a year.', () => (I.uvF ? 'LAMP FAILED' : 'Working')],
      hdr: ['Header (break) tank', 'Feeds the WCs. Filled by the rainwater pumps, or by mains top-up when there is no rainwater.', () => Math.round(I.hl) + ' %, the level switch reads ' + Math.round(r.hRead) + ' %' + (I.hsF ? ' (STUCK HIGH)' : '')],
      top: ['Mains top-up with Type AA air gap', 'A solenoid valve lets mains water fall through an air gap into the header tank when the rainwater runs out, so the mains is never connected to the non-potable water.', () => (r.Qtop > 0 ? 'Topping up ' + f1(r.Qtop) + ' L/s' : 'Shut') + (I.solF ? ' · SOLENOID STUCK' : '')],
      wc: ['WC flushing', 'The main use of harvested water in offices and labs. It ends up in the foul drain.', () => f1(r.Qwc) + ' L/s'],
    };
    [0, 1].forEach((i) => { T['p' + i] = ['Rainwater pump ' + (i + 1), 'Submersible pumps in the tank lift water to the header tank. Duty and standby.', () => pst(I, i)]; });
    return T;
  }
  const gauges = (I) => [['gT', 'Rain tank', Math.round(I.lvl) + ' %', I.lvl / 100, I.lvl < 10 ? 1 : 0, 'Rain tank', ''], ['gH', 'Header tank', Math.round(I.hl) + ' %', I.hl / 100, I.hl < 10 ? 2 : I.hl < 25 ? 1 : 0, 'Header tank', ''], ['gR', 'Rain', f1(I.r.rain) + ' mm/h', I.r.rain / 20, 0, 'Rainfall', ''], ['gS', 'Rainwater share', Math.round(I.r.pct) + ' %', I.r.pct / 100, 0, 'Share of WC water that was rainwater', '']];
  const points = (I) => [['Rain tank level', Math.round(I.lvl) + ' %'], ['Header level switch', Math.round(I.r.hRead) + ' %'], ['Pump 1', pst(I, 0)], ['Pump 2', pst(I, 1)], ['Mains top-up', I.r.Qtop > 0 ? 'Open' : 'Shut'], ['UV', I.uvF ? 'Lamp failed' : 'On'], ['Rainwater used', f1(I.rainUsed) + ' m³'], ['Mains used', f1(I.mainsUsed) + ' m³']];
  function alarms(I) {
    const r = I.r, L = [
      ['wc', I.hl < 10 && r.dem > 0.2, 30, 'U', 'WC flushing water lost', ['hdr', 'wc'], 'Header tank ' + Math.round(I.hl) + ' %.', ['Rain pumps? Tank empty? Mains top-up solenoid? Level switch?'], ['Restore a supply to the header tank.']],
      ['uv', !!I.uvF, 0, 'H', 'UV lamp failed', ['uv'], 'UV disinfection unit.', ['Lamp hours?'], ['Replace the lamp. Water hygiene risk.']],
      ['fl', I.filtF && r.rain > 0.5, 60, 'H', 'Rainwater filter blocked', ['filt'], 'Most rain is going to waste.', ['Leaves, silt?'], ['Clean the filter.']],
      ['pwr', !r.power, 0, 'H', 'Rainwater plant has no power', ['p0'], 'Not on the generator.', ['Mains failure?'], ['The header tank lasts a while; WCs then stop.']],
      ['top', I.top && (I.solF || !r.mainsOn), 30, 'U', 'Mains top-up not working', ['top'], 'Header tank needs mains water but none is coming.', ['Solenoid? Mains water off?'], ['Repair the solenoid.']],
    ];
    I.P.forEach((p, i) => { if (p.fail) L.push(['p' + i, true, 0, 'H', 'Rainwater pump ' + (i + 1) + ' tripped', ['p' + i], 'Pump ' + (i + 1) + '.', ['Standby running?'], ['Reset.']]); });
    return L;
  }
  function explain(I) {
    const r = I.r, W = [];
    W.push(r.rain > 0 ? 'It is raining <b>' + f1(r.rain) + ' mm/h</b>: ' + f1(r.Qroof) + ' L/s comes off the roof and ' + f1(r.Qtank) + ' L/s reaches the tank.' : 'It is dry: nothing is coming off the roof.');
    W.push('The tank is <b>' + Math.round(I.lvl) + ' %</b> full. The header tank is ' + Math.round(I.hl) + ' %; the WCs use ' + f1(r.Qwc) + ' L/s.');
    if (r.Qtop > 0) W.push('<b>Mains is topping up the header tank</b>: there is no rainwater to pump.');
    if (I.hsF) W.push('<b class="rd">The header level switch is stuck reading 95 %</b>, so neither the pumps nor the top-up refill it.');
    W.push('So far ' + Math.round(r.pct) + ' % of the flushing water has been rainwater.');
    return W;
  }
  function controls(I, mode) {
    const site = mode === 'site', S = I.sup;
    return [
      { label: 'Supplies', items: site ? [{ t: 'ro', label: 'Rain (site weather)', get: () => f1(I.r.rain) + ' mm/h' }, { t: 'ro', label: 'WC demand', get: () => f1(I.r.dem) + ' L/s' }, { t: 'ro', label: 'Mains water', get: () => (I.r.mainsOn ? 'On' : 'OFF') }] : [{ t: 'range', label: 'Rain', min: 0, max: 30, get: () => S.rain, set: (v) => (S.rain = v), fmt: (v) => v + ' mm/h' }, { t: 'range', label: 'WC demand', min: 0, max: 3, step: 0.1, get: () => S.demand, set: (v) => (S.demand = v), fmt: (v) => v + ' L/s' }, { t: 'seg', label: 'Mains water', opts: [[1, 'On'], [0, 'Off']], get: () => S.mainsOn, set: (v) => (S.mainsOn = +v) }] },
      { label: 'Pumps', items: [0, 1].map((i) => ({ t: 'box', title: 'Pump ' + (i + 1), status: () => pst(I, i), items: [{ t: 'seg', opts: [['auto', 'Auto'], ['hand', 'Hand'], ['off', 'Off']], get: () => I.pm[i], set: (v) => (I.pm[i] = v) }, { t: 'btn', label: 'Reset pump ' + (i + 1), on: () => { I.P[i].fail = ''; I.tripF[i] = 0; } }] })) },
      { label: 'Faults', items: [{ t: 'grid', items: [{ t: 'btn', bad: 1, label: 'Pump 1 trip', act: () => I.tripF[0], on: () => (I.tripF[0] = 1) }, { t: 'btn', bad: 1, label: 'Filter blocked', act: () => I.filtF, on: () => (I.filtF ^= 1) }, { t: 'btn', bad: 1, label: 'Top-up solenoid stuck shut', act: () => I.solF, on: () => (I.solF ^= 1) }, { t: 'btn', bad: 1, label: 'Header level switch stuck high', act: () => I.hsF, on: () => (I.hsF ^= 1) }, { t: 'btn', bad: 1, label: 'UV lamp failed', act: () => I.uvF, on: () => (I.uvF ^= 1) }] }, { t: 'hint', text: 'Try a dry spell (rain 0) with the top-up solenoid stuck: the WCs run out.' }] },
    ];
  }
  const learn = `<h3>How it works</h3><p>Rain from the roof runs through a <b>filter</b> into an <b>underground tank</b>. Submersible <b>pumps</b> lift it through a <b>UV unit</b> into a <b>header tank</b> that feeds the WCs. When the rainwater runs out, a solenoid lets <b>mains water</b> into the header tank through a <b>Type AA air gap</b>, so the mains is never connected to harvested water.</p><p>The BMS usually monitors tank level, pump status and faults, top-up, UV status and the water meters (rainwater vs mains used).</p><h3>Experiments</h3><ol><li>Rain 0 for a long time: the tank drains, the pumps lock off and mains tops up.</li><li>Then stick the top-up solenoid: the WCs run out.</li><li>Heavy rain with the filter blocked: most of it goes to waste.</li><li>Header level switch stuck: the header tank empties while the BMS shows 80 %.</li></ol>`;
  const zones = { roof: 'r16,26,330,70', filt: 'r376,176,58,58', tank: 'r196,296,388,248', ofl: 'r30,320,175,160', uv: 'r596,236,68,48', hdr: 'r696,156,168,168', top: 'r766,40,214,140', wc: 'r886,396,98,68' };
  [0, 1].forEach((i) => { zones['p' + i] = 'r' + (296 + i * 120) + ',476,48,58'; });
  const trends = [{ lo: 0, hi: 100, fmt: (v) => v + ' %', series: [['Rain tank', '#7fb7a7', (I) => I.lvl], ['Header tank', 'var(--cob)', (I) => I.hl]] }, { lo: 0, hi: 15, fmt: (v) => v, series: [['Rain mm/h', 'var(--mut)', (I) => I.r.rain], ['Top-up L/s', 'var(--red)', (I) => I.r.Qtop * 5]] }];
  SIM.UNITS.rain = { id: 'rain', name: 'Rainwater harvesting', group: 'Water', blurb: 'Roof rainwater to an underground tank, pumps, UV, header tank with mains top-up through an air gap, feeding WC flushing.', make, step, repair, clearHistory, view: { wide: 1, svg, draw, tips, gauges, points, alarms, explain, controls, learn, zones, trends } };
})();

