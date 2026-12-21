/* Process cooling: plate heat exchanger from chilled water to a closed process loop, duty/standby pumps, expansion vessel, flow switch interlock, lab equipment. */
(function () {
  const { clamp, sq, act, actStep, PI, piStep, lag, eqpc, hx, drive, logOnce, logMsg, f1, pc, base } = SIM;
  const CW = 4.19, KV = 0.45, UA0 = 15, FLOW = 4, CLOOP = 3350, CEQ = 400;
  function make() {
    const I = base({ mode: ['auto', 'auto'], duty: 0, sp: 15, F: [drive(), drive()], acts: { v: act(0.5, 1, 30) }, pi: PI(0.5),
      Ts: 15, Tr: 18, Teq: 20, eqOn: 1, eqT: 0, dmgT: 0, dead: 0, psys: 2, cavT: [0, 0], foul: 0, leak: 0, ilFail: 0, pwrAct: 0,
      sup: { chwT: 6, chwOn: 1, P: 50 } });
    for (let i = 0; i < 2400; i++) step(I, 0.1, null);
    clearHistory(I); return I;
  }
  function clearHistory(I) { I.t = 0; I.log = []; I.flags = {}; I.since = {}; I.hist = []; }
  function step(I, dt, ext) {
    I.t += dt;
    const F = I.F, D = I.acts, power = ext ? ext.power !== false : true, chwT = ext ? ext.chw.T : I.sup.chwT;
    const d = I.duty, ok = (i) => !F[i].fail && I.mode[i] === 'auto';
    F.forEach((f, i) => { if (f.trip && !f.fail) f.fail = 'trip'; f.run = (I.mode[i] === 'hand' && !f.fail) || (ok(i) && (i === d || !ok(d))) ? 1 : 0; f.en = f.run && power ? 1 : 0; f.spd += clamp((f.en ? 1 : 0) - f.spd, -dt / 5, dt / 5); });
    /* loop pressure: leaks lower it; below 0.8 bar pumps cavitate */
    if (I.leak) I.psys = Math.max(0, I.psys - 0.004 * dt);
    const cav = I.psys < 0.8;
    F.forEach((f, i) => { if (cav && f.spd > 0.5) { I.cavT[i] += dt; if (I.cavT[i] > 60 && !f.fail) { f.fail = 'cav'; logMsg(I, 'Process pump ' + (i + 1) + ' damaged by cavitation (loop pressure ' + f1(I.psys) + ' bar)'); } } });
    const flow = Math.min(FLOW, F.reduce((a, f) => a + f.spd * FLOW, 0)) * (cav ? clamp(I.psys / 0.8, 0, 1) : 1);
    const kv = KV * eqpc(D.v.pos), fchw = ext ? ext.chw.flow : I.sup.chwOn ? kv * sq(60) : 0;
    const UA = UA0 * (I.foul ? 0.3 : 1);
    const P = I.eqOn && !I.dead ? I.sup.P : 0;
    /* equipment and loop */
    let Qphe = 0;
    if (flow > 0.2) {
      I.Tr = I.Ts + P / (CW * flow);
      Qphe = hx(UA, CW * flow, CW * fchw, I.Tr, chwT);
      const TsNew = I.Tr - Qphe / (CW * flow);
      I.Ts = lag(I.Ts, TsNew, dt, CLOOP / (CW * flow) / 4);
      I.Teq = lag(I.Teq, I.Tr + 3, dt, 30);
    } else { I.Teq += (P * dt) / CEQ; I.Teq = Math.max(I.Teq, I.Ts); I.Ts = lag(I.Ts, 20, dt, 1800); I.Tr = I.Ts; }
    D.v.cmd = F.some((f) => f.en) ? piStep(I.pi, SIM.sensorRead(I,"process","supply",I.Ts) - I.sp, 0.1, 40, dt, 0, 1) : 0;
    for (const k in D) actStep(D[k], dt, I.pwrAct);
    /* equipment interlock: trips the equipment on low flow or high water temperature */
    const bad = flow < 1.5 || I.Ts > 22;
    if (I.eqOn && bad && !I.ilFail) { I.eqT += dt; if (I.eqT > 5) { I.eqOn = 0; logMsg(I, 'Lab equipment tripped by its cooling interlock (' + (flow < 1.5 ? 'low flow' : 'water too warm: ' + f1(I.Ts) + ' °C') + '). Experiments lost'); } } else I.eqT = 0;
    if (I.eqOn && I.Teq > 35 && !I.dead) { I.dmgT += dt; if (I.dmgT > 60) { I.dead = 1; logMsg(I, 'LAB EQUIPMENT DAMAGED: ran overheated at ' + Math.round(I.Teq) + ' °C with its interlock failed'); } } else I.dmgT = 0;
    if (I.Teq > 30 && I.eqOn) logOnce(I, 'eqh', 'Lab equipment overheating');
    I.r = { flow, fchw, kv, Q: Qphe, chwT, P, power, cav };
  }
  function repair(I) { I.F.forEach((f) => { f.trip = 0; f.fail = ''; }); Object.assign(I, { jobs: [], psys: 2, cavT: [0, 0], foul: 0, leak: 0, ilFail: 0, dead: 0, eqOn: 1, pwrAct: 0, Teq: 20, flags: {} }); I.acts.v.stuck = 0; }
  const pst = (I, i) => { const f = I.F[i]; return f.fail === 'cav' ? 'DAMAGED (cavitation)' : f.fail ? 'TRIPPED' : !I.r.power && f.run ? 'NO POWER' : f.en ? 'Running' : I.mode[i] === 'off' ? 'Off' : 'Standby'; };
  const eqW = (I) => (I.dead ? 'DAMAGED' : I.eqOn ? 'Running' : 'TRIPPED by interlock');
  const svg = () => `<svg viewBox="0 0 1000 540" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Process cooling: chilled water through a valve into a plate heat exchanger, and a closed process loop with two pumps, expansion vessel, flow switch and lab equipment">
 <text x="60" y="40">Chilled water side</text><text x="560" y="40">Process loop (closed)</text>
 <g data-tip="chw"><path id="cin" d="M40 150 H340" stroke="var(--cold)" stroke-width="7"/><path id="cout" d="M340 330 H40" stroke="#7aa" stroke-width="7"/><text x="50" y="138" class="s">CHW from chiller plant</text><text id="chwt" x="50" y="180" class="s"></text><text x="50" y="360" class="s">CHW return</text></g>
 <g data-tip="v"><rect x="186" y="140" width="30" height="20" fill="var(--bg)" stroke="var(--ink)"/><path d="M186 140 L216 160 M186 160 L216 140" stroke="var(--ink)" stroke-width="2"/><text id="vt" x="201" y="128" text-anchor="middle" class="s"></text></g>
 <g data-tip="phe"><rect x="340" y="110" width="150" height="260" rx="6" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/>${[0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => `<line x1="${356 + k * 15}" y1="124" x2="${356 + k * 15}" y2="356" stroke="${k % 2 ? 'var(--cold)' : 'var(--hot)'}" stroke-width="3"/>`).join('')}<rect id="foulr" x="342" y="112" width="146" height="256" fill="#8a6a3a" opacity="0"/><text x="415" y="396" text-anchor="middle" class="s">plate heat exchanger</text><text id="qt" x="415" y="416" text-anchor="middle" class="s"></text></g>
 <path id="lsup" data-tip="loop" d="M490 150 H900 V250" stroke="var(--cold)" stroke-width="7" fill="none"/><path id="lret" data-tip="loop" d="M900 330 V420 H700 M640 420 H560 M520 420 H500 V330 H490" stroke="var(--hot)" stroke-width="7" fill="none"/>
 <text data-tip="loop" id="tst" x="560" y="138" class="s"></text><text data-tip="loop" id="trt" x="720" y="446" class="s"></text>
 ${[0, 1].map((i) => `<g data-tip="p${i}"><circle cx="${i ? 540 : 670}" cy="420" r="20" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><g id="pi${i}" class="spin"><path d="M${(i ? 540 : 670) - 12} 420 h24 M${i ? 540 : 670} 408 v24" stroke="var(--ink)" stroke-width="3"/></g><text x="${i ? 540 : 670}" y="462" text-anchor="middle" class="s">pump ${i + 1}</text><text id="pt${i}" x="${i ? 540 : 670}" y="480" text-anchor="middle" class="m s"></text></g>`).join('')}
 <g data-tip="exp"><path d="M760 420 V470" stroke="var(--ink)" stroke-width="3"/><rect x="740" y="470" width="40" height="56" rx="18" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="790" y="500" class="s">expansion vessel</text><text id="pst" x="790" y="520" class="s"></text></g>
 <g data-tip="fs"><circle cx="760" cy="150" r="9" fill="var(--cob)"/><text x="760" y="132" text-anchor="middle" class="m s">flow switch</text><text id="ft" x="760" y="180" text-anchor="middle" class="s"></text></g>
 <g data-tip="eq"><rect x="820" y="250" width="160" height="80" rx="8" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><rect id="eqh" x="820" y="250" width="160" height="80" rx="8" fill="#ff3b1f" opacity="0"/><text x="900" y="274" text-anchor="middle">Lab equipment</text><text id="eqt" x="900" y="296" text-anchor="middle" class="s"></text><text id="eqs" x="900" y="316" text-anchor="middle" class="s"></text></g>
 <g id="drip"></g>
 <g class="hl" pointer-events="none"></g>
</svg>`;
  function draw(I, q) {
    const r = I.r;
    q('chwt').textContent = f1(r.chwT) + ' °C · ' + f1(r.fchw) + ' kg/s'; q('vt').textContent = pc(I.acts.v.pos);
    q('foulr').setAttribute('opacity', I.foul ? 0.35 : 0); q('qt').textContent = f1(r.Q) + ' kW transferred';
    q('tst').textContent = 'Supply ' + f1(I.Ts) + ' °C · ' + f1(r.flow) + ' kg/s'; q('trt').textContent = 'Return ' + f1(I.Tr) + ' °C';
    q('lsup').setAttribute('stroke', I.Ts > 22 ? 'var(--hot)' : 'var(--cold)');
    [0, 1].forEach((i) => { q('pi' + i).style.animationPlayState = I.F[i].spd > 0.1 ? 'running' : 'paused'; q('pt' + i).textContent = pst(I, i); q('pt' + i).style.fill = I.F[i].fail ? 'var(--red)' : 'var(--mut)'; });
    q('pst').textContent = f1(I.psys) + ' bar'; q('pst').style.fill = I.psys < 1 ? 'var(--red)' : 'var(--ink)';
    q('ft').textContent = r.flow < 1.5 ? 'NO FLOW' : 'flow OK'; q('ft').style.fill = r.flow < 1.5 ? 'var(--red)' : 'var(--grn)';
    q('eqt').textContent = Math.round(I.Teq) + ' °C · ' + f1(r.P) + ' kW'; q('eqs').textContent = eqW(I); q('eqs').style.fill = I.eqOn && !I.dead ? 'var(--grn)' : 'var(--red)';
    q('eqh').setAttribute('opacity', clamp((I.Teq - 25) / 30, 0, 0.6).toFixed(2));
    q('drip').innerHTML = I.leak ? '<path d="M600 426 v30 M612 428 v24" stroke="var(--air)" stroke-width="3" class="flow"/><text x="606" y="510" text-anchor="middle" style="fill:var(--red)" class="s">LEAK</text>' : '';
  }
  function tips(I) {
    const r = I.r, pt = (i) => ['Process pump ' + (i + 1), 'Circulates the process water. Duty and standby: if the duty pump fails, the standby starts. Below about 0.8 bar loop pressure, the water boils at the pump inlet (cavitation), which damages the impeller.', () => pst(I, i)];
    return { p0: pt(0), p1: pt(1),
      chw: ['Chilled water supply', 'From the chiller plant. It cools the process loop through the plate heat exchanger, so the two waters never mix.', () => f1(r.chwT) + ' °C · ' + f1(r.fchw) + ' kg/s'],
      v: ['CHW control valve', 'Opens to hold the process supply water at ' + I.sp + ' °C.', () => pc(I.acts.v.pos)],
      phe: ['Plate heat exchanger', 'Thin plates with chilled water on one side and process water on the other. Over years, deposits build up on the plates (fouling) and it transfers much less heat.', () => f1(r.Q) + ' kW' + (I.foul ? ' · FOULED' : '')],
      loop: ['Process loop', 'A closed loop of treated water to the lab equipment. The equipment needs it cold and flowing.', () => 'Supply ' + f1(I.Ts) + ' °C · return ' + f1(I.Tr) + ' °C · ' + f1(r.flow) + ' kg/s'],
      exp: ['Expansion vessel and loop pressure', 'Keeps the sealed loop at about 2 bar. A leak makes the pressure fall.', () => f1(I.psys) + ' bar'],
      fs: ['Flow switch', 'Part of the equipment interlock. No flow means the equipment is tripped before it can overheat.', () => (r.flow < 1.5 ? 'NO FLOW' : 'Flow OK') + (I.ilFail ? ' · INTERLOCK FAILED' : '')],
      eq: ['Lab equipment', 'Water-cooled lab equipment (for example NMR compressors, lasers, X-ray tubes). Its interlock trips it if the cooling water is too warm or not flowing. A trip loses experiments, but it saves the equipment.', () => eqW(I) + ' · ' + Math.round(I.Teq) + ' °C'] };
  }
  function gauges(I) {
    const r = I.r;
    return [['gS', 'Supply', f1(I.Ts) + ' °C', clamp(I.Ts / 30, 0, 1), I.Ts > 22 ? 2 : I.Ts > 18 ? 1 : 0, 'Process supply temperature', 'Setpoint ' + I.sp + ' °C. The equipment trips above 22 °C.'],
      ['gR', 'Return', f1(I.Tr) + ' °C', clamp(I.Tr / 35, 0, 1), 0, 'Process return temperature', 'After the equipment.'],
      ['gF', 'Flow', f1(r.flow) + ' kg/s', r.flow / FLOW, r.flow < 1.5 ? 2 : 0, 'Loop flow', 'The equipment trips below 1.5 kg/s.'],
      ['gP', 'Loop pressure', f1(I.psys) + ' bar', I.psys / 3, I.psys < 0.8 ? 2 : I.psys < 1.3 ? 1 : 0, 'Loop pressure', 'About 2 bar normally. Below 0.8 bar the pumps cavitate.'],
      ['gE', 'Equipment', Math.round(I.Teq) + ' °C', clamp(I.Teq / 50, 0, 1), I.dead || I.Teq > 35 ? 2 : !I.eqOn || I.Teq > 28 ? 1 : 0, 'Equipment temperature', eqW(I)],
      ['gV', 'CHW valve', pc(I.acts.v.pos), I.acts.v.pos, I.acts.v.pos > 0.95 ? 1 : 0, 'CHW valve', 'Fully open means the loop needs more cooling than it can get.']];
  }
  const points = (I) => [['Pump 1', pst(I, 0)], ['Pump 2', pst(I, 1)], ['Loop flow', f1(I.r.flow) + ' kg/s'], ['Supply temperature', f1(I.Ts) + ' °C'], ['Setpoint', I.sp + ' °C'], ['Return temperature', f1(I.Tr) + ' °C'], ['Loop pressure', f1(I.psys) + ' bar'], ['CHW valve', pc(I.acts.v.pos)], ['CHW temperature', f1(I.r.chwT) + ' °C'], ['Heat transferred', f1(I.r.Q) + ' kW'], ['Equipment', eqW(I)], ['Equipment temperature', Math.round(I.Teq) + ' °C']];
  function alarms(I) {
    const r = I.r, L = [
      ['dead', !!I.dead, 0, 'U', 'Lab equipment DAMAGED by overheating', ['eq'], 'The lab equipment.', ['Why did its interlock not trip it?'], ['Tell the equipment owner. It needs specialist repair. Fix the interlock.']],
      ['eq', !I.eqOn && !I.dead, 0, 'U', 'Lab equipment tripped by its cooling interlock', ['eq', 'fs'], 'The equipment is off and experiments are lost.', ['Flow lost (pumps)? Water too warm (chilled water, valve, fouling)?'], ['Fix the cooling, then tell the equipment owner they can restart.']],
      ['hot', I.Ts > 18, 60, I.Ts > 22 ? 'U' : 'H', 'Process water too warm: ' + f1(I.Ts) + ' °C', ['loop', 'phe'], 'Process supply.', ['Chilled water available and cold? Valve open? Heat exchanger fouled?'], ['Restore cooling before the equipment trips.']],
      ['flow', r.flow < 1.5, 5, 'U', 'Process loop: no flow', ['p0', 'p1', 'fs'], 'Process pumps.', ['Both pumps failed or off? Loop pressure too low?'], ['Start a pump. Check the loop pressure first.']],
      ['psl', I.psys < 1.3, 0, I.psys < 0.8 ? 'U' : 'H', 'Loop pressure low: ' + f1(I.psys) + ' bar', ['exp'], 'Sealed process loop.', ['Leak? Water on the floor, at joints, the equipment?'], ['Find the leak. Top up the loop to 2 bar (and check the water treatment).']],
      ['chw', r.chwT > 12, 60, 'H', 'Chilled water too warm for process cooling', ['chw'], 'CHW ' + f1(r.chwT) + ' °C.', ['Chiller plant?'], ['Restore chilled water.']],
      ['pwr', !r.power, 0, 'U', 'Process pumps have no power', ['p0', 'p1'], 'Pump supply.', ['Mains failure? Generator?'], ['Check the pumps restart.']],
    ];
    I.F.forEach((f, i) => { if (f.fail) L.push(['f' + i, true, 0, 'U', 'Process pump ' + (i + 1) + ' ' + pst(I, i).toLowerCase(), ['p' + i], 'Pump ' + (i + 1) + '.', ['Has the standby started?'], ['Reset once' + (f.fail === 'cav' ? ' after restoring the loop pressure (the impeller may need replacing)' : '') + '.']]); });
    if (I.acts.v.man || I.mode.some((m) => m !== 'auto')) L.push(['man', true, 0, 'H', 'Manual override', ['v'], 'Valve or pump not in Auto.', ['Why?'], ['Return to Auto.']]);
    return L;
  }
  function explain(I) {
    const r = I.r, W = [];
    if (I.dead) W.push('<b class="rd">The lab equipment is damaged.</b> Its cooling failed, and its interlock (which should have tripped it) had failed too, so it kept running until it overheated.');
    else if (!I.eqOn) W.push('<b>The lab equipment has been tripped by its interlock</b>: the cooling water was ' + (r.flow < 1.5 ? 'not flowing' : 'too warm') + '. The equipment is safe, but the experiments running on it are lost.');
    W.push('The equipment puts <b>' + f1(r.P) + ' kW</b> into the loop. The heat exchanger passes <b>' + f1(r.Q) + ' kW</b> to the chilled water' + (r.Q < r.P - 2 ? ', <b>not enough</b>, so the loop is warming up.' : '.'));
    W.push('Process water: supply <b>' + f1(I.Ts) + ' °C</b> (setpoint ' + I.sp + ' °C), return ' + f1(I.Tr) + ' °C, flow ' + f1(r.flow) + ' kg/s. The CHW valve is ' + pc(I.acts.v.pos) + ' open.');
    if (I.foul) W.push('<b>The heat exchanger is fouled</b>: it transfers only 30 % of its design heat, so the valve opens fully and still cannot hold the setpoint.');
    if (I.leak) W.push('<b>The loop is leaking</b>: pressure ' + f1(I.psys) + ' bar. Below 0.8 bar, the pumps cavitate and lose flow.');
    if (r.chwT > 10) W.push('The chilled water is <b>' + f1(r.chwT) + ' °C</b>, too warm to cool the loop to ' + I.sp + ' °C.');
    return W;
  }
  function controls(I, mode) {
    const site = mode === 'site', box = (i) => ({ t: 'box', title: 'Pump ' + (i + 1), status: () => pst(I, i), items: [{ t: 'seg', opts: [['auto', 'Auto'], ['hand', 'Hand'], ['off', 'Off']], get: () => I.mode[i], set: (v) => (I.mode[i] = v) }, { t: 'btn', label: 'Reset pump ' + (i + 1), on: () => { I.F[i].trip = 0; I.F[i].fail = ''; I.cavT[i] = 0; } }] });
    return [
      { label: 'Supplies', items: [{ t: 'range', label: 'Equipment heat load', min: 0, max: 120, step: 5, get: () => I.sup.P, set: (v) => (I.sup.P = v), fmt: (v) => v + ' kW' }, { t: 'btn', label: 'Restart equipment', on: () => { if (!I.dead) I.eqOn = 1; }, dis: () => I.eqOn || I.dead },
        ...(site ? [{ t: 'h', text: 'From the connected site' }, { t: 'ro', label: 'CHW from chillers', get: () => f1(I.r.chwT) + ' °C, ' + f1(I.r.fchw) + ' kg/s' }, { t: 'ro', label: 'Power', get: () => (I.r.power ? 'On' : 'OFF') }] : [{ t: 'h', text: 'Chilled water' }, { t: 'seg', opts: [[1, 'Available'], [0, 'Lost']], get: () => I.sup.chwOn, set: (v) => (I.sup.chwOn = +v) }, { t: 'range', label: 'CHW temperature', min: 4, max: 20, get: () => I.sup.chwT, set: (v) => (I.sup.chwT = v), fmt: (v) => v + ' °C' }])] },
      { label: 'Loop', items: [{ t: 'seg', label: 'Duty pump', opts: [[0, 'Pump 1'], [1, 'Pump 2']], get: () => I.duty, set: (v) => (I.duty = +v) }, box(0), box(1), { t: 'range', label: 'Supply setpoint', min: 10, max: 20, get: () => I.sp, set: (v) => (I.sp = v), fmt: (v) => v + ' °C' }, { t: 'btn', label: 'Top up loop to 2 bar', on: () => (I.psys = 2) }] },
      { label: 'Valve', items: SIM.actControls(I, { v: 'CHW control valve' }) },
      { label: 'Faults', items: [{ t: 'grid', items: [{ t: 'btn', bad: 1, label: 'Pump 1 trip', act: () => I.F[0].trip, on: () => (I.F[0].trip = 1) }, { t: 'btn', bad: 1, label: 'Pump 2 trip', act: () => I.F[1].trip, on: () => (I.F[1].trip = 1) }, { t: 'btn', bad: 1, label: 'Loop leak', act: () => I.leak, on: () => (I.leak ^= 1) }, { t: 'btn', bad: 1, label: 'Heat exchanger fouled', act: () => I.foul, on: () => (I.foul ^= 1) }, { t: 'btn', bad: 1, label: 'Valve stuck', act: () => I.acts.v.stuck, on: () => (I.acts.v.stuck ^= 1) }, { t: 'btn', bad: 1, label: 'Equipment interlock failed', act: () => I.ilFail, on: () => (I.ilFail ^= 1) }] }, { t: 'btn', label: 'Clear all faults', on: () => { I.F.forEach((f) => (f.trip = 0)); Object.assign(I, { leak: 0, foul: 0, ilFail: 0 }); I.acts.v.stuck = 0; } }] },
    ];
  }
  const learn = `<h3>How it works</h3><p>Lab equipment such as NMR compressors and lasers needs clean, cold, steady cooling water. A <b>closed process loop</b> feeds it, and a <b>plate heat exchanger</b> passes the heat to the building chilled water, so the two waters never mix.</p><p>The <b>CHW valve</b> holds the process water at about 15 °C. <b>Duty and standby pumps</b> keep it flowing. The equipment has its own <b>interlock</b>: no flow, or water above 22 °C, trips it. That loses the experiment but saves the machine.</p><h3>Experiments</h3><ol><li>Pump 1 trip: the standby takes over, and the equipment is fine.</li><li>Trip both pumps: the interlock trips the equipment in seconds.</li><li>Same again with the interlock failed: the equipment overheats and is damaged.</li><li>Loop leak: pressure falls, the pumps cavitate, flow is lost.</li><li>Heat exchanger fouled with 100 kW of equipment: the valve opens fully but cannot keep up.</li><li>Chilled water at 18 °C: it is impossible to make 15 °C process water.</li></ol>`;
  const zones = { chw: 'r40,130,150,60', v: 'r180,120,42,48', phe: 'r334,104,162,272', loop: 'r490,130,420,30', p0: 'c670,420,28', p1: 'c540,420,28', exp: 'r734,464,52,68', fs: 'c760,150,18', eq: 'r814,244,172,92' };
  const trends = [{ lo: 0, hi: 40, fmt: (v) => v + ' °C', series: [['Supply', 'var(--cob)', (I) => I.Ts], ['Return', 'var(--red)', (I) => I.Tr], ['Equipment', 'var(--amb)', (I) => I.Teq], ['CHW', 'var(--cold)', (I) => I.r.chwT, 1]] }, { lo: 0, hi: 100, fmt: (v) => v, series: [['Valve %', 'var(--grn)', (I) => I.acts.v.pos * 100], ['Flow kg/s ×20', 'var(--cob)', (I) => I.r.flow * 20], ['Pressure bar ×30', '#8a5cf6', (I) => I.psys * 30]] }];
  SIM.UNITS.process = { id: 'process', name: 'Process cooling', group: 'Water', blurb: 'Closed process loop for lab equipment: plate heat exchanger from chilled water, duty/standby pumps, expansion vessel and the equipment interlock.', make, step, repair, clearHistory, view: { wide: 1, svg, draw, tips, gauges, points, alarms, explain, controls, learn, zones, trends } };
})();

