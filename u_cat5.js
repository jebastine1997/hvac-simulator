/* Fluid category 5 break tank and booster set for laboratory water: mains in through a float valve with a Type AB air gap,
   a cold water storage tank (temperature matters for Legionella), duty/standby booster pumps on a pressure loop. */
(function () {
  const { clamp, sq, drive, PI, piStep, logOnce, logMsg, f1, base } = SIM;
  const VOL = 3000;
  function make() {
    const I = base({ lvl: 80, Tw: 12, iv: 1, P: [drive(), drive()], pm: ['auto', 'auto'], duty: 0, pi: PI(0.6), p: 4, sp: 4, dryT: [0, 0], dmg: [0, 0], over: 0, waste: 0,
      ivShut: 0, ivOpen: 0, ptF: 0, llF: 0, insF: 0, gapF: 0, tripF: [0, 0], lowUse: 0,
      sup: { Tout: 12, demand: 1.2, mainsOn: 1 } });
    for (let i = 0; i < 3000; i++) step(I, 0.1, null);
    clearHistory(I); return I;
  }
  function clearHistory(I) { I.t = 0; I.log = []; I.flags = {}; I.since = {}; I.hist = []; }
  function step(I, dt, ext) {
    I.t += dt;
    const S = I.sup, power = ext ? ext.power !== false : true, Tout = ext ? ext.Tout : S.Tout, mainsOn = ext ? ext.mainsOn !== false : !!S.mainsOn;
    const dem = (ext ? ext.demand : S.demand) * (I.lowUse ? 0.03 : 1);
    /* inlet: float valve opens below 85 %, shuts at 95 %; stuck faults override */
    if (I.lvl < 85) I.iv = 1; if (I.lvl > 95) I.iv = 0;
    const open = I.ivOpen ? 1 : I.ivShut ? 0 : I.iv;
    const Qin = open && mainsOn ? 2.2 : 0, Tin = clamp(6 + 0.35 * Tout, 6, 18);
    /* boosters: duty/standby on a pressure loop; low-level cut-out stops them at 15 % */
    const ok = (i) => !I.P[i].fail && I.pm[i] === 'auto', d = I.duty;
    const lowCut = I.lvl < 15 && !I.llF;
    const pm = SIM.sensorRead(I,"cat5","discharge",I.ptF ? 0 : I.p);
    I.P.forEach((p, i) => { if (I.tripF[i] && !p.fail) p.fail = 'trip'; p.run = !lowCut && ((I.pm[i] === 'hand' && !p.fail) || (ok(i) && (i === d || !ok(d)))) ? 1 : 0; p.en = p.run && power ? 1 : 0; });
    if (I.P.some((p, i) => p.en && I.pm[i] === 'auto')) piStep(I.pi, I.sp - pm, 0.08, 6, dt, 0.2, 1); else I.pi.out = 0.6;
    I.P.forEach((p, i) => { const ref = p.en ? (I.pm[i] === 'hand' ? 1 : I.pi.out) : 0; p.spd += clamp(ref - p.spd, -dt / 3, dt / 3); });
    const lvlOK = I.lvl > 2;
    const Qp = I.P.reduce((a, p) => a + (p.spd > 0.05 && lvlOK ? sq(Math.max(0, 7 * p.spd * p.spd - I.p) / 0.12) : 0), 0);
    const Qd = dem * sq(Math.max(I.p, 0) / 4);
    I.p = clamp(I.p + (Qp - Qd) * 0.8 * dt, 0, 8);
    I.P.forEach((p, i) => { if (p.spd > 0.5 && I.lvl < 3) { I.dryT[i] += dt; if (I.dryT[i] > 60 && !I.dmg[i]) { I.dmg[i] = 1; p.fail = 'dry'; logMsg(I, 'BOOSTER PUMP ' + (i + 1) + ' DAMAGED: ran dry with the low-level cut-out failed'); } } else I.dryT[i] = 0; });
    /* tank volume and overflow through the warning pipe (weir) */
    const V = (I.lvl / 100) * VOL;
    const Vn = V + (Qin - Qp) * dt;
    if (Vn > VOL) { I.waste += (Vn - VOL) / 1000; I.over = 1; logOnce(I, 'ov', 'Cat 5 tank warning pipe discharging: inlet valve not shutting'); } else I.over = 0;
    I.lvl = clamp((Math.min(Vn, VOL) / VOL) * 100, 0, 100);
    /* stored water temperature: fresh cold water in, heat from the plant room */
    const Troom = 22 + 0.4 * Math.max(0, Tout - 12), UA = I.insF ? 0.35 : 0.012; /* kW/K: insulated vs bare tank walls */
    I.Tw += ((Qin * (Tin - I.Tw) + (UA / 4.19) * (Troom - I.Tw)) / Math.max(V, 50)) * dt;
    if (I.Tw > 20) logOnce(I, 'tw', 'Cat 5 tank water above 20 °C: Legionella growth risk');
    if (I.p < 2.5 && dem > 0.2) logOnce(I, 'lp', 'Lab water pressure low: taps and lab equipment short of water');
    I.r = { power, Qin, Qp, Qd, dem, p: I.p, pm, Tin, Troom, mainsOn, ok: I.p > 2.5 };
  }
  function repair(I) { I.P.forEach((p) => { p.fail = ''; }); Object.assign(I, { ivShut: 0, ivOpen: 0, ptF: 0, llF: 0, insF: 0, gapF: 0, tripF: [0, 0], dmg: [0, 0], lowUse: 0, waste: 0, jobs: [], flags: {} }); I.Tw = Math.min(I.Tw, 14); }
  const pst = (I, i) => { const p = I.P[i]; return p.fail === 'dry' ? 'DAMAGED (dry run)' : p.fail ? 'TRIPPED' : !I.r.power && p.run ? 'NO POWER' : I.pm[i] === 'off' ? 'Off' : p.en ? 'Running ' + Math.round(p.spd * 100) + ' %' : 'Standby'; };
  const svg = () => `<svg viewBox="0 0 1000 560" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Category 5 break tank: mains inlet with float valve and Type AB air gap, weir overflow, tank, booster pumps, pressure vessel and lab water distribution">
 <g data-tip="mains"><path d="M20 80 H300 V130" stroke="var(--cob)" stroke-width="8" fill="none"/><text x="20" y="66" class="s">Mains cold water</text><text id="mt" x="20" y="104" class="s"></text></g>
 <g data-tip="iv"><rect x="284" y="96" width="32" height="20" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><path d="M284 96 L316 116 M284 116 L316 96" stroke="var(--ink)" stroke-width="2"/><line x1="300" y1="116" x2="360" y2="190" stroke="var(--ink)" stroke-width="2"/><circle id="ball" cx="360" cy="190" r="12" fill="var(--amb)"/><text id="ivt" x="320" y="92" class="s"></text><path id="jet" d="M300 130 V176" stroke="var(--cob)" stroke-width="5" class="flow"/></g>
 <g data-tip="gap"><line x1="270" x2="330" y1="132" y2="132" stroke="var(--red)" stroke-dasharray="4 3"/><line x1="270" x2="330" y1="160" y2="160" stroke="var(--red)" stroke-dasharray="4 3"/><text x="200" y="150" class="s" style="fill:var(--red)">Type AB air gap</text><g id="hose"></g></g>
 <g data-tip="tank"><rect x="200" y="160" width="380" height="300" fill="var(--bg)" stroke="var(--ink)" stroke-width="3"/><rect id="wat" x="203" y="300" width="374" height="157" fill="var(--air)" opacity=".45"/><text x="390" y="485" text-anchor="middle" class="m s">break tank 3000 L (insulated)</text><text id="lt" x="390" y="230" text-anchor="middle" style="font-size:18px"></text><text id="tt" x="390" y="256" text-anchor="middle" class="s"></text></g>
 <g data-tip="weir"><rect x="580" y="160" width="40" height="40" fill="var(--zone)" stroke="var(--ink)"/><path d="M620 180 H680 V240" stroke="var(--mut)" stroke-width="5" fill="none"/><text x="690" y="236" class="s">warning pipe</text><g id="spill"></g></g>
 ${[0, 1].map((i) => `<g data-tip="p${i}"><path d="M${290 + i * 120} 460 V500 H${330 + i * 120}" stroke="var(--air)" stroke-width="5" fill="none"/><circle cx="${350 + i * 120}" cy="500" r="20" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><g id="pi${i}" class="spin"><path d="M${338 + i * 120} 500 h24 M${350 + i * 120} 488 v24" stroke="var(--ink)" stroke-width="3"/></g><text x="${350 + i * 120}" y="540" text-anchor="middle" class="s">booster ${i + 1}</text><text id="pt${i}" x="${350 + i * 120}" y="556" text-anchor="middle" class="m s"></text></g>`).join('')}
 <g data-tip="pv"><path d="M370 500 H700 V400" stroke="var(--cob)" stroke-width="6" fill="none"/><rect x="640" y="410" width="40" height="70" rx="18" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="690" y="470" class="m s">pressure vessel</text></g>
 <g data-tip="pt"><circle cx="760" cy="400" r="14" fill="var(--bg)" stroke="var(--cob)" stroke-width="3"/><text x="760" y="378" text-anchor="middle" class="s">pressure transducer</text><text id="ptx" x="760" y="430" text-anchor="middle" class="s"></text></g>
 <g data-tip="labs"><path d="M700 400 V320 H960" stroke="var(--cob)" stroke-width="6" fill="none"/><rect x="800" y="250" width="180" height="60" rx="6" fill="var(--zone)" stroke="var(--ink)"/><text x="810" y="274" class="s" style="font-weight:700">Lab sinks and equipment</text><text id="lw" x="810" y="296" class="s"></text></g>
 <g class="hl" pointer-events="none"></g>
</svg>`;
  function draw(I, q) {
    const r = I.r, h = 2.97 * I.lvl;
    q('wat').setAttribute('y', 457 - h); q('wat').setAttribute('height', h);
    q('lt').textContent = Math.round(I.lvl) + ' %'; q('tt').textContent = 'Stored water ' + f1(I.Tw) + ' °C (keep below 20)'; q('tt').style.fill = I.Tw > 20 ? 'var(--red)' : 'var(--ink)';
    q('mt').textContent = r.mainsOn ? 'Supply on · ' + f1(r.Tin) + ' °C' : 'MAINS SUPPLY OFF'; q('mt').style.fill = r.mainsOn ? 'var(--ink)' : 'var(--red)';
    q('ivt').textContent = r.Qin > 0 ? 'open' : 'shut'; q('jet').style.opacity = r.Qin > 0 ? 1 : 0; q('ball').setAttribute('cy', 457 - h - 8);
    q('hose').innerHTML = I.gapF ? '<path d="M300 130 V300" stroke="var(--red)" stroke-width="4"/><text x="200" y="320" style="fill:var(--red)" class="s">hose below water: NO AIR GAP</text>' : '';
    q('spill').innerHTML = I.over ? '<path d="M680 240 v30" stroke="var(--air)" stroke-width="4" class="flow"/><text x="690" y="262" style="fill:var(--red)" class="s">DISCHARGING</text>' : '';
    [0, 1].forEach((i) => { q('pi' + i).style.animationPlayState = I.P[i].spd > 0.05 ? 'running' : 'paused'; q('pt' + i).textContent = pst(I, i); q('pt' + i).style.fill = I.P[i].fail ? 'var(--red)' : 'var(--mut)'; });
    q('ptx').textContent = 'BMS ' + f1(r.pm) + ' bar' + (I.ptF ? ' (real ' + f1(r.p) + ')' : ''); q('ptx').style.fill = I.ptF ? 'var(--red)' : 'var(--ink)';
    q('lw').textContent = f1(r.Qd) + ' of ' + f1(r.dem) + ' L/s · ' + f1(r.p) + ' bar'; q('lw').style.fill = r.ok ? 'var(--ink)' : 'var(--red)';
  }
  function tips(I) {
    const r = I.r, T = {
      mains: ['Mains cold water', 'Wholesome drinking water from the water company. It must never be contaminated by what is downstream.', () => (r.mainsOn ? 'On, ' + f1(r.Tin) + ' °C' : 'OFF')],
      iv: ['Float (ball) valve', 'Opens when the tank level falls and shuts when it is full. If it sticks open the tank overflows; if it sticks shut the tank empties.', () => (r.Qin > 0 ? 'Open ' + f1(r.Qin) + ' L/s' : 'Shut') + (I.ivOpen ? ' · STUCK OPEN' : I.ivShut ? ' · STUCK SHUT' : '')],
      gap: ['Type AB air gap (fluid category 5)', 'A physical gap between the inlet and the highest possible water level, with a weir overflow so the inlet can never be submerged. Labs are a category 5 risk (the highest), so the mains must be protected by an air gap like this. Nothing must ever bridge it.', () => (I.gapF ? 'BRIDGED by a hose: backflow risk' : 'Intact')],
      tank: ['Break tank (cold water storage)', 'Stores water at atmospheric pressure behind the air gap. Keep it below 20 °C and turn it over regularly so Legionella cannot grow. Inspect and clean it periodically.', () => Math.round(I.lvl) + ' % · ' + f1(I.Tw) + ' °C'],
      weir: ['Weir overflow and warning pipe', 'If the float valve fails open, water spills here where someone will see it.', () => (I.over ? 'DISCHARGING · ' + f1(I.waste) + ' m³ wasted' : 'Dry')],
      pv: ['Pressure vessel', 'Smooths the pressure so the pumps do not start and stop on every tap.', () => f1(r.p) + ' bar'],
      pt: ['Pressure transducer', 'Tells the booster controller the outlet pressure. If it fails at 0, the pumps run flat out and the pressure goes far too high.', () => 'Reads ' + f1(r.pm) + ' bar, real ' + f1(r.p)],
      labs: ['Laboratory water', 'Sinks, eyewash, glass washers and lab equipment downstream of the break tank.', () => f1(r.Qd) + ' L/s at ' + f1(r.p) + ' bar'],
    };
    [0, 1].forEach((i) => { T['p' + i] = ['Booster pump ' + (i + 1), 'Duty and standby variable-speed pumps hold about 4 bar. They stop at 15 % tank level to avoid running dry.', () => pst(I, i) + ' · mode ' + I.pm[i].toUpperCase()]; });
    return T;
  }
  const gauges = (I) => [['gL', 'Tank level', Math.round(I.lvl) + ' %', I.lvl / 100, I.lvl < 20 ? 2 : I.lvl < 40 ? 1 : 0, 'Tank level', ''], ['gT', 'Stored water', f1(I.Tw) + ' °C', clamp(I.Tw / 30, 0, 1), I.Tw > 20 ? 2 : I.Tw > 18 ? 1 : 0, 'Stored water temperature', 'Below 20 °C for Legionella control.'], ['gP', 'Lab water', f1(I.r.p) + ' bar', I.r.p / 7, I.r.p < 2.5 || I.r.p > 6 ? 2 : 0, 'Outlet pressure', 'About 4 bar.'], ['gD', 'Lab demand', f1(I.r.dem) + ' L/s', I.r.dem / 3, 0, 'Demand', '']];
  const points = (I) => [['Tank level', Math.round(I.lvl) + ' %'], ['Stored water temperature', f1(I.Tw) + ' °C'], ['Incoming water temperature', f1(I.r.Tin) + ' °C'], ['Outlet pressure (BMS)', f1(I.r.pm) + ' bar'], ['Pressure setpoint', I.sp + ' bar'], ['Booster 1', pst(I, 0)], ['Booster 2', pst(I, 1)], ['Overflow', I.over ? 'Discharging' : 'Dry'], ['Water wasted', f1(I.waste) + ' m³']];
  function alarms(I) {
    const r = I.r, L = [
      ['lp', r.p < 2.5 && r.dem > 0.2, 20, 'U', 'Lab water pressure low', ['labs', 'p0', 'p1'], f1(r.p) + ' bar at the labs.', ['Boosters running? Tank empty? Mains off?'], ['Restore the supply. Labs may need to stop work.']],
      ['hp', r.p > 6, 10, 'U', 'Lab water pressure too high', ['pt', 'labs'], f1(r.p) + ' bar.', ['Is the pressure transducer reading correctly?'], ['Stop the pumps by hand until the sensor is fixed.']],
      ['ll', I.lvl < 20, 0, I.lvl < 15 ? 'U' : 'H', 'Cat 5 tank level low', ['tank', 'iv'], Math.round(I.lvl) + ' %.', ['Is the float valve opening? Mains supply on?'], ['Find why it is not filling.']],
      ['ov', !!I.over, 0, 'H', 'Cat 5 tank overflowing', ['weir', 'iv'], 'Warning pipe discharging.', ['Float valve stuck open?'], ['Isolate and repair the float valve. Water is being wasted.']],
      ['tw', I.Tw > 20, 60, I.Tw > 25 ? 'U' : 'H', 'Cat 5 tank water above 20 °C', ['tank'], f1(I.Tw) + ' °C stored.', ['Low use (stagnation)? Tank insulation damaged? Plant room hot?'], ['Increase turnover (flush), repair insulation, tell the water hygiene team. They may sample and disinfect.']],
      ['pwr', !r.power, 0, 'U', 'Cat 5 boosters have no power', ['p0', 'p1'], 'Booster panel.', ['Mains failure? They are on the generator.'], ['Check they restart.']],
      ['mn', !r.mainsOn, 0, 'H', 'Mains water supply off', ['mains'], 'Incoming main.', ['Water company work? Burst main?'], ['Conserve water. The tank lasts a limited time.']],
    ];
    I.P.forEach((p, i) => { if (p.fail) L.push(['p' + i, true, 0, 'U', 'Booster pump ' + (i + 1) + ': ' + pst(I, i).toLowerCase(), ['p' + i], 'Booster ' + (i + 1) + '.', ['Has the standby started?'], ['Reset or repair.']]); if (I.pm[i] !== 'auto') L.push(['m' + i, true, 0, 'H', 'Booster ' + (i + 1) + ' not in Auto', ['p' + i], 'Pump mode.', ['Why?'], ['Return to Auto.']]); });
    return L;
  }
  function explain(I) {
    const r = I.r, W = [];
    W.push('Mains water enters through a float valve and falls through a <b>Type AB air gap</b> into the break tank. That gap protects the public water supply from the labs, which are a fluid category 5 risk.' + (I.gapF ? ' <b class="rd">A hose has been pushed down into the tank: the air gap is bridged, so lab water could be siphoned back into the mains.</b>' : ''));
    W.push('The tank is <b>' + Math.round(I.lvl) + ' %</b> full and the water is <b>' + f1(I.Tw) + ' °C</b>' + (I.Tw > 20 ? ' <b class="rd">(above 20 °C: Legionella can grow)</b>' : '') + '. The boosters hold <b>' + f1(r.p) + ' bar</b> for ' + f1(r.Qd) + ' L/s of lab water.');
    if (I.lowUse) W.push('<b>Low use</b>: hardly any water is drawn, so the tank water sits still and warms towards the plant room temperature (' + f1(r.Troom) + ' °C).');
    if (I.ptF) W.push('<b class="rd">The pressure transducer reads 0</b>, so the controller drives the pumps flat out.');
    return W;
  }
  function controls(I, mode) {
    const site = mode === 'site', S = I.sup, box = (i) => ({ t: 'box', title: 'Booster ' + (i + 1), status: () => pst(I, i), items: [{ t: 'seg', opts: [['auto', 'Auto'], ['hand', 'Hand'], ['off', 'Off']], get: () => I.pm[i], set: (v) => (I.pm[i] = v) }, { t: 'btn', label: 'Reset booster ' + (i + 1), on: () => { if (!I.dmg[i]) { I.P[i].fail = ''; I.tripF[i] = 0; } } }] });
    return [
      { label: 'Supplies', items: [...(site ? [{ t: 'ro', label: 'Lab demand (from the site)', get: () => f1(I.r.dem) + ' L/s' }, { t: 'ro', label: 'Mains water', get: () => (I.r.mainsOn ? 'On' : 'OFF') }] : [{ t: 'range', label: 'Lab water demand', min: 0, max: 3, step: 0.1, get: () => S.demand, set: (v) => (S.demand = v), fmt: (v) => v + ' L/s' }, { t: 'seg', label: 'Mains water', opts: [[1, 'On'], [0, 'Off']], get: () => S.mainsOn, set: (v) => (S.mainsOn = +v) }, { t: 'range', label: 'Outside temperature', min: -5, max: 35, get: () => S.Tout, set: (v) => (S.Tout = v), fmt: (v) => v + ' °C' }]), { t: 'btn', label: 'Low use (holiday shutdown)', act: () => I.lowUse, on: () => (I.lowUse ^= 1) }] },
      { label: 'Boosters', items: [{ t: 'seg', label: 'Duty', opts: [[0, 'Booster 1'], [1, 'Booster 2']], get: () => I.duty, set: (v) => (I.duty = +v) }, box(0), box(1), { t: 'range', label: 'Pressure setpoint', min: 2, max: 6, step: 0.5, get: () => I.sp, set: (v) => (I.sp = v), fmt: (v) => v + ' bar' }] },
      { label: 'Faults', items: [{ t: 'grid', items: [{ t: 'btn', bad: 1, label: 'Float valve stuck shut', act: () => I.ivShut, on: () => (I.ivShut ^= 1) }, { t: 'btn', bad: 1, label: 'Float valve stuck open', act: () => I.ivOpen, on: () => (I.ivOpen ^= 1) }, { t: 'btn', bad: 1, label: 'Booster 1 trip', act: () => I.tripF[0], on: () => (I.tripF[0] = 1) }, { t: 'btn', bad: 1, label: 'Pressure transducer failed', act: () => I.ptF, on: () => (I.ptF ^= 1) }, { t: 'btn', bad: 1, label: 'Low-level cut-out failed', act: () => I.llF, on: () => (I.llF ^= 1) }, { t: 'btn', bad: 1, label: 'Tank insulation damaged', act: () => I.insF, on: () => (I.insF ^= 1) }, { t: 'btn', bad: 1, label: 'Hose bridging the air gap', act: () => I.gapF, on: () => (I.gapF ^= 1) }] }, { t: 'hint', text: 'Some faults (a bridged air gap, damaged insulation) are only found by inspection: use the Maintenance tab.' }] },
    ];
  }
  const learn = `<h3>Why a Cat 5 break tank</h3><p>UK water regulations put fluids into five categories. Laboratory water is <b>category 5</b>, the highest risk. Where mains water feeds a cat 5 risk, the supply must be protected by a physical <b>air gap</b> (Type AA or AB) so contaminated water can never be siphoned back into the public main.</p><p>A <b>break tank</b> with a Type AB air gap and a weir overflow does this. Because the water loses its mains pressure in the tank, a <b>booster set</b> re-pressurises it for the labs.</p><h3>Water hygiene (Legionella)</h3><p>Stored cold water should stay <b>below 20 °C</b>. Low use, warm plant rooms and poor insulation let it warm up. The BMS trends tank temperature; the water hygiene team checks and cleans the tank to a schedule.</p><h3>Experiments</h3><ol><li>Float valve stuck shut: the tank empties, the boosters stop at 15 %, the labs lose water.</li><li>Float valve stuck open: the warning pipe discharges.</li><li>Low use with damaged insulation in summer: the tank water warms above 20 °C.</li><li>Pressure transducer failed: the pressure climbs far too high.</li><li>Low-level cut-out failed with the float valve shut: a booster runs dry and is damaged.</li></ol>`;
  const zones = { mains: 'r16,56,300,60', iv: 'r280,88,96,116', gap: 'r196,126,140,40', tank: 'r196,156,388,308', weir: 'r576,156,180,110', pv: 'r636,406,120,80', pt: 'c760,400,24', labs: 'r796,246,188,68' };
  [0, 1].forEach((i) => { zones['p' + i] = 'c' + (350 + i * 120) + ',500,28'; });
  const trends = [{ lo: 0, hi: 100, fmt: (v) => v + ' %', series: [['Tank level', 'var(--cob)', (I) => I.lvl]] }, { lo: 0, hi: 30, fmt: (v) => v, series: [['Stored °C', 'var(--red)', (I) => I.Tw], ['20 °C limit', 'var(--amb)', () => 20, 1], ['Pressure bar ×4', 'var(--grn)', (I) => I.r.p * 4]] }];
  SIM.UNITS.cat5 = { id: 'cat5', name: 'Cat 5 break tank and boosters', group: 'Water', blurb: 'Fluid category 5 break tank with a Type AB air gap for the lab water, duty/standby boosters, and stored water temperature for Legionella control.', make, step, repair, clearHistory, view: { wide: 1, svg, draw, tips, gauges, points, alarms, explain, controls, learn, zones, trends } };
})();

