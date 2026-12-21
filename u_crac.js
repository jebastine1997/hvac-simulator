/* Server room with two chilled-water CRAC units (duty and standby), raised floor, hot and cold aisles, IT load and thermal shutdown. */
(function () {
  const { clamp, sq, act, actStep, PI, piStep, lag, eqpc, hx, drive, logOnce, logMsg, f1, pc, base } = SIM;
  const KV = 0.55, UA = 12, QMAX = 4.5, CROOM = 1500;
  function make() {
    const I = base({ mode: ['auto', 'auto'], duty: 0, sat: 18, F: [drive(), drive()], acts: { v0: act(0.5, 1, 30), v1: act(0, 1, 30) }, pi: [PI(0.5), PI(0.5)],
      Tr: 30, it: 1, itP: 60, lagOn: 0, filt: [0, 0], drift: 0, leak: 0, leakT: 0, pwrAct: 0, shutT: 0,
      sup: { chwT: 6, chwOn: 1, itP: 60 } });
    for (let i = 0; i < 2400; i++) step(I, 0.1, null);
    clearHistory(I); return I;
  }
  function clearHistory(I) { I.t = 0; I.log = []; I.flags = {}; I.since = {}; I.hist = []; }
  function step(I, dt, ext) {
    I.t += dt;
    const F = I.F, D = I.acts, r0 = I.r, power = ext ? ext.power !== false : true;
    const chwT = ext ? ext.chw.T : I.sup.chwT, P = I.it ? (ext ? I.sup.itP : I.sup.itP) : 0;
    /* duty / standby: standby starts if duty fails or the servers get warm */
    const d = I.duty, ok = (i) => !F[i].fail && I.mode[i] === 'auto';
    const warm = (r0.Tin ?? 22) > 27;
    if (warm) I.lagOn = 1; else if ((r0.Tin ?? 22) < 24) I.lagOn = 0;
    F.forEach((f, i) => { if (f.trip && !f.fail) f.fail = 'trip'; f.run = (I.mode[i] === 'hand' && !f.fail) || (ok(i) && (i === d || !ok(d) || I.lagOn)) ? 1 : 0; f.en = f.run && power ? 1 : 0; f.spd += clamp((f.en ? 1 : 0) - f.spd, -dt / 10, dt / 10); });
    /* coils */
    const Qair = F.map((f, i) => f.spd * QMAX * (I.filt[i] ? 0.5 : 1));
    const kv = [0, 1].map((i) => KV * eqpc(D['v' + i].pos));
    const kvT = kv[0] + kv[1] + 1e-6;
    const flowT = ext ? ext.chw.flow : (I.sup.chwOn ? kvT * sq(60) : 0);
    const flows = kv.map((k) => (flowT * k) / kvT);
    const Qc = [0, 1].map((i) => { const Ca = 1.2 * 1.006 * Qair[i]; return Qair[i] > 0.1 ? hx(UA, Ca, 4.19 * flows[i], I.Tr, chwT) : 0; });
    const Ts = [0, 1].map((i) => (Qair[i] > 0.1 ? I.Tr - Qc[i] / (1.2 * 1.006 * Qair[i]) : I.Tr));
    /* each CRAC controls its own supply air temperature */
    [0, 1].forEach((i) => { const m = SIM.sensorRead(I,"crac","sat-"+i,Ts[i] + (I.drift ? -4 : 0)); D['v' + i].cmd = F[i].en ? piStep(I.pi[i], m - I.sat, 0.08, 30, dt, 0, 1) : 0; });
    for (const k in D) actStep(D[k], dt, I.pwrAct);
    /* room heat balance */
    const QaT = Qair[0] + Qair[1], Tsup = QaT > 0.1 ? (Qair[0] * Ts[0] + Qair[1] * Ts[1]) / QaT : I.Tr;
    const Qit = P / (1.2 * 1.006 * 12), rec = QaT > 0.1 ? clamp(1 - QaT / Math.max(Qit, 0.1), 0.2, 1) : 1;
    const Tin = Tsup + rec * (I.Tr - Tsup);
    I.Tr += ((P + 2 - Qc[0] - Qc[1] + 0.3 * (22 - I.Tr)) * dt) / CROOM;
    /* thermal shutdown of the servers */
    if (I.it && Tin > 35) { I.shutT += dt; if (I.shutT > 30) { I.it = 0; logMsg(I, 'IT OUTAGE: servers shut themselves down at ' + f1(Tin) + ' °C inlet to protect their hardware'); } } else I.shutT = 0;
    if (Tin > 27) logOnce(I, 'w', 'Server inlet above 27 °C (top of the recommended range)');
    if (Tin > 32) logOnce(I, 'h', 'Server inlet above 32 °C: hardware at risk');
    if (I.leak) { I.leakT += dt; if (I.leakT > 600) logOnce(I, 'lk', 'Water under the raised floor for 10 minutes, near the power distribution: electrical hazard'); } else I.leakT = 0;
    I.r = { Qair, flows, Qc, Ts, Tsup, Tin, P, kv: kvT, Q: Qc[0] + Qc[1], chwT, power, rec };
  }
  function repair(I) { I.F.forEach((f) => { f.trip = 0; f.fail = ''; }); Object.assign(I, { filt: [0, 0], drift: 0, leak: 0, pwrAct: 0, flags: {} }); I.jobs = []; for (const k in I.acts) I.acts[k].stuck = 0; }
  const fst = (I, i) => { const f = I.F[i]; return f.fail ? 'FAN FAILED' : !I.r.power && f.run ? 'NO POWER' : f.en ? 'Running' + (i !== I.duty ? ' (standby called)' : '') : I.mode[i] === 'off' ? 'Off' : 'Standby'; };
  const svg = () => `<svg viewBox="0 0 1000 560" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Server room with two CRAC units, raised floor, cold and hot aisles, three server racks and a leak detection cable">
 <rect data-tip="room" x="60" y="80" width="880" height="380" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/>
 <rect id="hot" data-tip="room" x="62" y="82" width="876" height="300" fill="#ff7a00" opacity="0"/>
 <line x1="60" y1="380" x2="940" y2="380" stroke="var(--ink)" stroke-width="3" stroke-dasharray="14 6"/><text x="70" y="420" class="m s">raised floor void (cold air plenum)</text>
 <g data-tip="leak"><path id="lkc" d="M120 445 H880" stroke="var(--grn)" stroke-width="4" stroke-dasharray="2 6"/><g id="pud"></g><text x="500" y="452" text-anchor="middle" class="m s">leak detection cable</text></g>
 ${[0, 1].map((i) => { const x = i ? 820 : 80; return `<g data-tip="c${i}"><rect x="${x}" y="150" width="100" height="230" rx="4" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="${x + 50}" y="172" text-anchor="middle">CRAC ${i + 1}</text><circle cx="${x + 50}" cy="230" r="26" fill="none" stroke="var(--ink)" stroke-width="2"/><g id="cf${i}" class="spin"><path d="M${x + 30} 230 h40 M${x + 50} 210 v40" stroke="var(--ink)" stroke-width="3"/></g><rect x="${x + 12}" y="280" width="76" height="40" fill="#d6e8ff" stroke="var(--cold)"/><text x="${x + 50}" y="305" text-anchor="middle" class="s">coil</text><text id="ct${i}" x="${x + 50}" y="345" text-anchor="middle" class="s"></text><text id="cs${i}" x="${x + 50}" y="365" text-anchor="middle" class="s"></text></g>
   <g data-tip="v${i}"><path d="M${x + 50} 40 V150" stroke="var(--cold)" stroke-width="5"/><rect x="${x + 36}" y="96" width="28" height="18" fill="var(--bg)" stroke="var(--ink)"/><path d="M${x + 36} 96 L${x + 64} 114 M${x + 36} 114 L${x + 64} 96" stroke="var(--ink)" stroke-width="2"/><text id="vt${i}" x="${i ? x + 30 : x + 70}" y="110" text-anchor="${i ? 'end' : 'start'}" class="s"></text></g>
   <path id="fa${i}" d="M${x + 50} 380 V400 H${i ? 650 : 350}" stroke="var(--air)" stroke-width="4" fill="none" class="flow"/>`; }).join('')}
 <text x="500" y="56" text-anchor="middle" class="s">CHW from chiller plant</text>
 ${[300, 470, 640].map((x, k) => `<g data-tip="rack"><rect x="${x}" y="200" width="70" height="180" fill="#2b3240" stroke="var(--ink)"/>${[0, 1, 2, 3, 4, 5, 6].map((j) => `<rect x="${x + 6}" y="${210 + j * 24}" width="58" height="16" fill="#3d4658"/><circle class="led" cx="${x + 56}" cy="${218 + j * 24}" r="3" fill="var(--grn)"/>`).join('')}</g>`).join('')}
 <g data-tip="cold"><path d="M260 380 V200 M430 380 V200" stroke="var(--air)" stroke-width="3" stroke-dasharray="6 6" class="flow"/><text x="250" y="190" class="s" text-anchor="middle">cold aisle</text><text id="tin" x="250" y="140" text-anchor="middle" style="font-size:22px"></text><text x="250" y="114" text-anchor="middle" class="m s">server inlet</text></g>
 <g data-tip="hotA"><text x="570" y="190" class="s" text-anchor="middle">hot aisle</text><text id="trt" x="570" y="140" text-anchor="middle" style="font-size:22px"></text><text x="570" y="114" text-anchor="middle" class="m s">room return</text></g>
 <text id="itt" x="500" y="500" text-anchor="middle"></text>
 <g class="hl" pointer-events="none"></g>
</svg>`;
  function draw(I, q) {
    const r = I.r;
    q('hot').setAttribute('opacity', clamp((r.Tin - 24) / 30, 0, 0.45).toFixed(2));
    [0, 1].forEach((i) => { const f = I.F[i]; q('cf' + i).style.animationPlayState = f.spd > 0.05 ? 'running' : 'paused'; q('ct' + i).textContent = f1(r.Qc[i]) + ' kW · ' + f1(r.Ts[i]) + ' °C'; q('cs' + i).textContent = fst(I, i); q('cs' + i).style.fill = f.fail ? 'var(--red)' : 'var(--ink)'; q('vt' + i).textContent = pc(I.acts['v' + i].pos); q('fa' + i).style.opacity = r.Qair[i] > 0.2 ? 1 : 0; });
    const c = r.Tin > 32 ? 'var(--red)' : r.Tin > 27 ? 'var(--amb)' : 'var(--ink)';
    q('tin').textContent = f1(r.Tin) + ' °C'; q('tin').style.fill = c; q('trt').textContent = f1(I.Tr) + ' °C';
    q('itt').textContent = I.it ? 'IT load ' + f1(r.P) + ' kW · servers running' : 'SERVERS SHUT DOWN: IT OUTAGE'; q('itt').style.fill = I.it ? 'var(--ink)' : 'var(--red)';
    q('lkc').setAttribute('stroke', I.leak ? 'var(--red)' : 'var(--grn)');
    q('pud').innerHTML = I.leak ? '<ellipse cx="560" cy="440" rx="70" ry="8" fill="var(--air)" opacity=".6"/><text x="560" y="478" text-anchor="middle" style="fill:var(--red)" class="s">WATER</text>' : '';
    q('itt').ownerSVGElement.querySelectorAll('.led').forEach((l) => l.setAttribute('fill', !I.it ? '#555' : r.Tin > 32 ? 'var(--red)' : r.Tin > 27 ? 'var(--amb)' : 'var(--grn)'));
  }
  function tips(I) {
    const r = I.r, ct = (i) => ['CRAC ' + (i + 1), 'A computer room air conditioner. Its fan draws hot air from the room, cools it over a chilled-water coil and blows it under the raised floor, up through the floor grilles into the cold aisle.', () => fst(I, i) + ' · ' + f1(r.Qair[i]) + ' m³/s · cooling ' + f1(r.Qc[i]) + ' kW · supply ' + f1(r.Ts[i]) + ' °C'];
    const vt = (i) => ['CRAC ' + (i + 1) + ' chilled-water valve', 'Opens to hold the CRAC supply air at ' + I.sat + ' °C.', () => pc(I.acts['v' + i].pos) + ' · ' + f1(r.flows[i]) + ' kg/s at ' + f1(r.chwT) + ' °C'];
    return { c0: ct(0), c1: ct(1), v0: vt(0), v1: vt(1),
      room: ['Server room', 'The servers turn almost all their electrical power into heat. With no cooling, a room like this warms by a couple of degrees a minute.', () => 'Room return ' + f1(I.Tr) + ' °C · IT ' + f1(r.P) + ' kW'],
      rack: ['Server racks', 'Servers pull air in at the front (cold aisle) and blow it out hot at the back (hot aisle). The LEDs turn amber above 27 °C inlet and red above 32 °C. At 35 °C they shut themselves down.', () => (I.it ? 'Running' : 'SHUT DOWN') + ' · inlet ' + f1(r.Tin) + ' °C'],
      cold: ['Cold aisle and server inlet', 'The temperature that matters. The recommended range is 18 to 27 °C. If the CRACs move less air than the servers need, hot air recirculates over the racks.', () => f1(r.Tin) + ' °C · recirculation ' + Math.round(r.rec * 100) + ' %'],
      hotA: ['Hot aisle', 'Air coming out of the servers, going back to the CRACs.', () => f1(I.Tr) + ' °C'],
      leak: ['Leak detection cable', 'Runs under the raised floor and alarms if water touches it: from a CRAC coil, a pipe or a condensate drain. Water near power cables is dangerous.', () => (I.leak ? 'WATER DETECTED' : 'Dry')] };
  }
  function gauges(I) {
    const r = I.r;
    return [['gI', 'Server inlet', f1(r.Tin) + ' °C', clamp((r.Tin - 15) / 25, 0, 1), r.Tin > 32 ? 2 : r.Tin > 27 ? 1 : 0, 'Server inlet temperature', 'Recommended 18 to 27 °C. Servers shut down at 35 °C.'],
      ['gR', 'Room return', f1(I.Tr) + ' °C', clamp((I.Tr - 15) / 30, 0, 1), I.Tr > 40 ? 2 : I.Tr > 35 ? 1 : 0, 'Hot aisle / return air', 'Normally about 12 °C above the inlet.'],
      ['gP', 'IT load', I.it ? f1(r.P) + ' kW' : 'OUTAGE', I.it ? r.P / 120 : 1, I.it ? 0 : 2, 'IT load', 'Heat the servers make.'],
      ['g0', 'CRAC 1', f1(r.Qc[0]) + ' kW', r.Qc[0] / 100, I.F[0].fail ? 2 : 0, 'CRAC 1 cooling', fst(I, 0)],
      ['g1', 'CRAC 2', f1(r.Qc[1]) + ' kW', r.Qc[1] / 100, I.F[1].fail ? 2 : 0, 'CRAC 2 cooling', fst(I, 1)],
      ['gC', 'CHW', f1(r.chwT) + ' °C', clamp(r.chwT / 18, 0, 1), r.chwT > 12 ? 2 : r.chwT > 9 ? 1 : 0, 'Chilled water supply', 'From the chiller plant.'],
      ['gL', 'Floor void', I.leak ? 'WATER' : 'Dry', I.leak ? 1 : 0, I.leak ? 2 : 0, 'Leak detection', 'Under the raised floor.']];
  }
  const points = (I) => { const r = I.r; return [['CRAC 1', fst(I, 0)], ['CRAC 1 supply', f1(r.Ts[0]) + ' °C'], ['CRAC 1 valve', pc(I.acts.v0.pos)], ['CRAC 2', fst(I, 1)], ['CRAC 2 supply', f1(r.Ts[1]) + ' °C'], ['CRAC 2 valve', pc(I.acts.v1.pos)], ['Supply setpoint', I.sat + ' °C'], ['Server inlet', f1(r.Tin) + ' °C'], ['Room return', f1(I.Tr) + ' °C'], ['IT load', f1(r.P) + ' kW'], ['Cooling', f1(r.Q) + ' kW'], ['CHW temperature', f1(r.chwT) + ' °C'], ['Leak detection', I.leak ? 'ALARM' : 'Normal']]; };
  function alarms(I) {
    const r = I.r, F = I.F, L = [
      ['out', !I.it, 0, 'U', 'IT OUTAGE: servers shut down on high temperature', ['rack'], 'The server racks.', ['Why was cooling lost: CRACs failed? No chilled water? Power?'], ['Restore cooling first, then let IT restart the servers once the inlet is below 27 °C.', 'Report it: an IT outage is a major incident.']],
      ['hot', r.Tin > 27, 30, r.Tin > 32 ? 'U' : 'H', 'Server inlet too hot: ' + f1(r.Tin) + ' °C', ['cold'], 'Cold aisle.', ['Are both CRACs running? Is chilled water available and cold? Are the CRAC valves opening?'], ['Restore cooling. Tell IT: they may need to shut down non-critical servers.', 'Temporary measures: open doors, portable cooling, under supervision.']],
      ['lk', !!I.leak, 0, 'U', 'Water detected under the raised floor', ['leak'], 'Leak detection cable.', ['Where is the water coming from: CRAC coil, condensate drain, pipework?'], ['Lift the floor tile and find the source. Isolate the water. Keep it away from power: call an electrician if it is near cables.']],
      ['chw', r.chwT > 12 || (r.flows[0] + r.flows[1] < 0.2 && F.some((f) => f.en)), 60, 'U', 'No usable chilled water at the CRACs', ['v0', 'v1'], 'CHW supply ' + f1(r.chwT) + ' °C.', ['Chiller plant running? CHW pumps?'], ['Restore the chiller plant. The server room will overheat in minutes.']],
      ['pwr', !r.power, 0, 'U', 'CRACs have no power', ['c0', 'c1'], 'CRAC supply.', ['Mains failure? Generator started? (The servers stay up on UPS, but the room heats up.)'], ['Check the CRACs restart on the generator.']],
    ];
    F.forEach((f, i) => { if (f.fail) L.push(['f' + i, true, 0, 'U', 'CRAC ' + (i + 1) + ' fan failed', ['c' + i], 'CRAC ' + (i + 1) + '.', ['Has the standby CRAC started?', 'Fan motor, belt, isolator, EC fan fault code?'], ['Reset once. If it fails again, raise an urgent job. You now have no spare.']]); if (I.mode[i] !== 'auto') L.push(['m' + i, true, 0, 'H', 'CRAC ' + (i + 1) + ' not in Auto', ['c' + i], 'CRAC ' + (i + 1) + '.', ['Why?'], ['Return to Auto.']]); if (I.filt[i]) L.push(['fl' + i, true, 120, 'H', 'CRAC ' + (i + 1) + ' filter blocked', ['c' + i], 'Airflow down to ' + f1(r.Qair[i]) + ' m³/s.', ['Filter due for change?'], ['Change the filter.']]); });
    for (const k in I.acts) { const a = I.acts[k]; if (a.man || a.dt > 30) L.push(['v' + k, true, 0, 'H', 'CRAC ' + (+k[1] + 1) + ' valve ' + (a.man ? 'in Manual' : 'not following command'), [k], 'Chilled-water valve.', ['Command ' + pc(a.cmd) + ', feedback ' + pc(a.pos) + '.'], ['Return to Auto or repair the actuator.']]); }
    return L;
  }
  function explain(I) {
    const r = I.r, W = [];
    if (!I.it) W.push('<b class="rd">The servers have shut down.</b> Their inlet air passed 35 °C, so they switched themselves off to save their hardware. Every service on them is down.');
    W.push('The servers make <b>' + f1(r.P) + ' kW</b> of heat. The CRACs remove <b>' + f1(r.Q) + ' kW</b>' + (r.Q < r.P - 3 ? ', <b>not enough</b>: the room is warming up.' : '.'));
    W.push('Server inlet <b>' + f1(r.Tin) + ' °C</b>, hot aisle ' + f1(I.Tr) + ' °C.' + (r.rec > 0.3 ? ' The CRACs are moving less air than the servers need, so <b>hot air is recirculating</b> over the racks.' : ''));
    [0, 1].forEach((i) => { if (I.F[i].en) W.push('CRAC ' + (i + 1) + ': ' + f1(r.Qair[i]) + ' m³/s, valve ' + pc(I.acts['v' + i].pos) + ', supply ' + f1(r.Ts[i]) + ' °C.'); });
    if (r.chwT > 10) W.push('The chilled water is <b>' + f1(r.chwT) + ' °C</b>: too warm for the coils to cool the air properly, even with the valves wide open.');
    if (I.drift) W.push('<b>The CRAC supply sensors read 4 °C low</b>, so the valves under-cool: the room runs warmer than it should, with no CRAC alarm.');
    if (I.lagOn) W.push('The server inlet went above 27 °C, so <b>the standby CRAC has been called to help</b>.');
    return W;
  }
  function controls(I, mode) {
    const site = mode === 'site';
    const box = (i) => ({ t: 'box', title: 'CRAC ' + (i + 1), status: () => fst(I, i), items: [{ t: 'seg', opts: [['auto', 'Auto'], ['hand', 'Hand'], ['off', 'Off']], get: () => I.mode[i], set: (v) => (I.mode[i] = v) }, { t: 'btn', label: 'Reset CRAC ' + (i + 1), on: () => { I.F[i].trip = 0; I.F[i].fail = ''; } }] });
    return [
      { label: 'Supplies', items: [{ t: 'range', label: 'IT load', min: 0, max: 120, step: 5, get: () => I.sup.itP, set: (v) => (I.sup.itP = v), fmt: (v) => v + ' kW' }, { t: 'btn', label: 'Restart servers (IT)', on: () => { if (I.r.Tin < 27) I.it = 1; }, dis: () => I.it || I.r.Tin >= 27 },
        ...(site ? [{ t: 'h', text: 'From the connected site' }, { t: 'ro', label: 'CHW from chillers', get: () => f1(I.r.chwT) + ' °C, ' + f1(I.r.flows[0] + I.r.flows[1]) + ' kg/s' }, { t: 'ro', label: 'Power', get: () => (I.r.power ? 'On' : 'OFF') }] : [{ t: 'h', text: 'Chilled water' }, { t: 'seg', opts: [[1, 'Available'], [0, 'Lost']], get: () => I.sup.chwOn, set: (v) => (I.sup.chwOn = +v) }, { t: 'range', label: 'CHW temperature', min: 4, max: 20, get: () => I.sup.chwT, set: (v) => (I.sup.chwT = v), fmt: (v) => v + ' °C' }])] },
      { label: 'CRACs', items: [{ t: 'seg', label: 'Duty CRAC', opts: [[0, 'CRAC 1'], [1, 'CRAC 2']], get: () => I.duty, set: (v) => (I.duty = +v) }, box(0), box(1), { t: 'range', label: 'Supply air setpoint', min: 14, max: 24, get: () => I.sat, set: (v) => (I.sat = v), fmt: (v) => v + ' °C' }, { t: 'hint', text: 'The standby CRAC starts by itself if the duty unit fails, or if the server inlet goes above 27 °C.' }] },
      { label: 'Valves', items: SIM.actControls(I, { v0: 'CRAC 1 CHW valve', v1: 'CRAC 2 CHW valve' }) },
      { label: 'Faults', items: [{ t: 'grid', items: [{ t: 'btn', bad: 1, label: 'CRAC 1 fan fail', act: () => I.F[0].trip, on: () => (I.F[0].trip = 1) }, { t: 'btn', bad: 1, label: 'CRAC 2 fan fail', act: () => I.F[1].trip, on: () => (I.F[1].trip = 1) }, { t: 'btn', bad: 1, label: 'CRAC 1 valve stuck', act: () => I.acts.v0.stuck, on: () => (I.acts.v0.stuck ^= 1) }, { t: 'btn', bad: 1, label: 'CRAC 1 filter blocked', act: () => I.filt[0], on: () => (I.filt[0] ^= 1) }, { t: 'btn', bad: 1, label: 'Supply sensors read 4 °C low', act: () => I.drift, on: () => (I.drift ^= 1) }, { t: 'btn', bad: 1, label: 'Water leak under floor', act: () => I.leak, on: () => (I.leak ^= 1) }] }, { t: 'btn', label: 'Clear all faults', on: () => { I.F.forEach((f) => (f.trip = 0)); I.filt = [0, 0]; I.drift = 0; I.leak = 0; I.acts.v0.stuck = 0; I.acts.v1.stuck = 0; } }] },
    ];
  }
  const learn = `<h3>How it works</h3><p>The servers turn electrical power into heat. A <b>CRAC</b> draws the hot air in, cools it over a chilled-water coil, and blows it under the <b>raised floor</b>. It comes up through grilles into the <b>cold aisle</b>, the servers pull it through, and it leaves hot into the <b>hot aisle</b>.</p><p>One CRAC can carry the load (N+1). The <b>standby</b> starts if the duty unit fails, or if the inlet temperature goes above 27 °C.</p><p>The servers protect themselves: at 35 °C inlet they shut down. That protects the hardware, but it is an IT outage.</p><h3>Experiments</h3><ol><li>CRAC 1 fan fail: the standby takes over.</li><li>Fail both fans: count the minutes until the servers shut down.</li><li>Chilled water at 18 °C (Supplies tab): the valves open fully but cannot hold the temperature.</li><li>IT load 120 kW: both CRACs are needed.</li><li>CRAC 1 filter blocked: less air, more recirculation.</li><li>Water leak: the cable alarms. Ten minutes later, it becomes an electrical hazard.</li></ol>`;
  const zones = { c0: 'r74,144,112,242', c1: 'r814,144,112,242', v0: 'r110,90,60,30', v1: 'r850,90,60,30', room: 'r60,80,880,380', rack: 'r294,194,422,192', cold: 'r200,100,100,100', leak: 'r110,430,780,30' };
  const trends = [{ lo: 10, hi: 45, fmt: (v) => v + ' °C', series: [['Server inlet', 'var(--red)', (I) => I.r.Tin], ['Room return', 'var(--amb)', (I) => I.Tr], ['Supply air', 'var(--cob)', (I) => I.r.Tsup], ['CHW', 'var(--cold)', (I) => I.r.chwT, 1]] }, { lo: 0, hi: 120, fmt: (v) => v, series: [['IT load kW', 'var(--ink)', (I) => I.r.P], ['Cooling kW', 'var(--cob)', (I) => I.r.Q], ['CRAC 1 valve %', 'var(--grn)', (I) => I.acts.v0.pos * 100], ['CRAC 2 valve %', '#8a5cf6', (I) => I.acts.v1.pos * 100]] }];
  SIM.UNITS.crac = { id: 'crac', name: 'Server room CRAC', group: 'Ventilation', blurb: 'Two chilled-water CRAC units (duty and standby) cooling a server room with hot and cold aisles. The servers shut down at 35 °C.', make, step, repair, clearHistory, view: { wide: 1, svg, draw, tips, gauges, points, alarms, explain, controls, learn, zones, trends } };
})();

