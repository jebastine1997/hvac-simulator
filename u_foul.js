/* Foul water pumping station: wet well, two submersible pumps (duty, assist, alternating), ultrasonic level sensor, backup float switches,
   non-return valves, rising main to the sewer. Rags, blockages, sensor faults and what happens when it overflows. */
(function () {
  const { clamp, sq, drive, bisect, logOnce, logMsg, f1, base } = SIM;
  const AREA = 4, DEPTH = 2, H0 = 18, KP = 0.08, HS = 6;
  function make() {
    const I = base({ lvl: 30, mode: ['auto', 'auto'], P: [drive(), drive()], duty: 0, amp: [0, 0], ovT: [0, 0], dryT: [0, 0], rag: [0, 0], dmg: [0, 0], backT: 0, spill: 0, Rm: 0.04,
      lsF: 0, hlF: 0, llF: 0, nrv: 0, main: 0, tripF: [0, 0], ev: 0, started: 0,
      sup: { inflow: 2.5 } });
    for (let i = 0; i < 3000; i++) step(I, 0.1, null);
    clearHistory(I); return I;
  }
  function clearHistory(I) { I.t = 0; I.log = []; I.flags = {}; I.since = {}; I.hist = []; }
  function step(I, dt, ext) {
    I.t += dt;
    const power = ext ? ext.power !== false : true;
    const Qin = (ext ? ext.inflow : I.sup.inflow) + (I.ev ? 6 : 0);
    const meas = SIM.sensorRead(I,"foul","level",I.lsF ? 30 : I.lvl);
    /* control on the level sensor, with float switches as back-up */
    const d = I.duty, sb = 1 - d, ok = (i) => !I.P[i].fail && I.mode[i] === 'auto';
    if (meas > 50 && !I.on1) { I.on1 = 1; }
    if (meas > 75) I.on2 = 1;
    if (meas < 20) { if (I.on1 || I.on2) { I.duty = sb; I.started++; } I.on1 = 0; I.on2 = 0; }
    const hiFloat = I.lvl > 85 && !I.hlF, loFloat = I.lvl < 8 && !I.llF;
    if (hiFloat) I.hfL = 1; if (I.lvl < 40 || I.hlF) I.hfL = 0; /* the back-up float relay latches until the level is well down */
    if (hiFloat) logOnce(I, 'hl', 'High-level float switch operated: wet well ' + Math.round(I.lvl) + ' %');
    const want = [0, 1].map((i) => {
      if (I.mode[i] === 'hand') return !I.P[i].fail && !loFloat;
      if (!ok(i)) return false;
      const isDuty = i === I.duty || !ok(I.duty), isAssist = !isDuty;
      return !loFloat && ((I.on1 && isDuty) || (I.on2 && isAssist) || I.hfL);
    });
    I.P.forEach((p, i) => { if (I.tripF[i] && !p.fail) p.fail = 'trip'; p.run = want[i] ? 1 : 0; p.en = p.run && power && !p.fail ? 1 : 0; p.spd += clamp(p.en - p.spd, -dt / 3, dt / 3); });
    /* hydraulics: pumps in parallel into one rising main */
    const H0i = [0, 1].map((i) => (H0 - (I.rag[i] ? 7 : 0) - (I.dmg[i] ? 6 : 0)) * I.P[i].spd * I.P[i].spd);
    const R = I.Rm * (I.main ? 4 : 1), lift = HS - (I.lvl / 100) * DEPTH;
    const qOf = (H) => H0i.map((h) => (h > H ? sq((h - H) / KP) : 0));
    const run = I.P.some((p) => p.spd > 0.05);
    const H = run ? bisect((H) => qOf(H).reduce((a, b) => a + b, 0) - sq(Math.max(H - lift, 0) / R), lift, H0 + 1, 40) : 0;
    let Q = run ? qOf(H) : [0, 0];
    /* a stuck-open non-return valve lets water run back down through the idle pump */
    let back = 0;
    if (I.nrv) { if (run && I.P.some((p) => p.spd < 0.05)) back = 0.45 * (Q[0] + Q[1]); if (!run) { I.backT += dt; if (I.backT < 240) back = 3; } else I.backT = 0; }
    const Qout = Q[0] + Q[1] - back;
    I.lvl = clamp(I.lvl + ((Qin - Qout) / 1000 / (AREA * DEPTH)) * 100 * dt, 0, 100);
    /* motors: current, overload, dry running */
    I.P.forEach((p, i) => {
      I.amp[i] = p.spd > 0.05 ? 8 + 0.55 * Q[i] + (I.rag[i] ? 7 : 0) : 0;
      if (I.amp[i] > 18) { I.ovT[i] += dt; if (I.ovT[i] > 60 && !p.fail) { p.fail = 'ol'; logMsg(I, 'Pump ' + (i + 1) + ' tripped on overload (' + f1(I.amp[i]) + ' A): rags round the impeller'); } } else I.ovT[i] = 0;
      if (p.spd > 0.5 && I.lvl < 4) { I.dryT[i] += dt; if (I.dryT[i] > 60 && !I.dmg[i]) { I.dmg[i] = 1; p.fail = 'dry'; logMsg(I, 'PUMP ' + (i + 1) + ' DAMAGED BY DRY RUNNING: mechanical seal failed'); } } else I.dryT[i] = 0;
    });
    if (I.lvl >= 99.5 && Qin > Qout) { I.spill += ((Qin - Qout) / 1000) * dt; logOnce(I, 'ov', 'WET WELL OVERFLOWING: raw sewage flooding the basement plant room'); }
    I.r = { power, Qin, Q, Qout, back, H, meas, hiFloat, loFloat };
  }
  function repair(I) { I.P.forEach((p) => { p.trip = 0; p.fail = ''; }); Object.assign(I, { rag: [0, 0], dmg: [0, 0], spill: 0, lsF: 0, hlF: 0, llF: 0, nrv: 0, main: 0, tripF: [0, 0], ev: 0, jobs: [], flags: {}, lvl: Math.min(I.lvl, 40) }); }
  const pst = (I, i) => { const p = I.P[i]; return p.fail === 'dry' ? 'DAMAGED (dry run)' : p.fail === 'ol' ? 'OVERLOAD TRIP' : p.fail ? 'TRIPPED' : !I.r.power && p.run ? 'NO POWER' : I.mode[i] === 'off' ? 'Off' : p.en ? 'Running ' + f1(I.r.Q[i]) + ' L/s' : i === I.duty ? 'Duty, waiting' : 'Assist/standby'; };
  const svg = () => `<svg viewBox="0 0 1000 560" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Foul water pumping station: incoming sewer, wet well with two submersible pumps, level sensor and float switches, non-return valves and the rising main">
 <path data-tip="in" d="M20 150 H200" stroke="#8b6b3e" stroke-width="12"/><text x="20" y="135" class="s">from the building</text><text id="qi" x="20" y="180" class="s" data-tip="in"></text>
 <g data-tip="well"><rect x="200" y="100" width="420" height="420" fill="var(--bg)" stroke="var(--ink)" stroke-width="3"/><rect id="sew" x="203" y="300" width="414" height="217" fill="#8b6b3e" opacity=".55"/><text x="410" y="540" text-anchor="middle" class="m s">wet well</text><text id="lt" x="410" y="130" text-anchor="middle" style="font-size:18px"></text></g>
 <g data-tip="ls"><rect x="440" y="44" width="40" height="22" fill="var(--zone)" stroke="var(--cob)" stroke-width="2"/><path d="M450 66 l-10 50 M470 66 l10 50" stroke="var(--cob)" stroke-dasharray="3 3"/><text x="490" y="56" class="s">ultrasonic level</text><text id="lst" x="490" y="74" class="s"></text></g>
 ${[[85, 'hf', 'high-level float'], [8, 'lf', 'low-level cut-out']].map(([p, k, n]) => `<g data-tip="${k}"><line x1="560" x2="610" y1="${517 - 4.14 * p}" y2="${517 - 4.14 * p}" stroke="var(--amb)" stroke-dasharray="5 4"/><circle id="${k}c" cx="585" cy="${517 - 4.14 * p}" r="9" fill="var(--amb)"/><text x="630" y="${521 - 4.14 * p}" class="s">${n} ${p} %</text></g>`).join('')}
 ${[[50, 'duty start'], [75, 'assist start'], [20, 'stop']].map(([p, n]) => `<text x="210" y="${521 - 4.14 * p}" class="m s">— ${n} ${p} %</text>`).join('')}
 ${[0, 1].map((i) => { const x = 300 + i * 160; return `<g data-tip="p${i}"><rect x="${x}" y="440" width="60" height="70" rx="10" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><circle cx="${x + 30}" cy="470" r="16" fill="var(--bg)" stroke="var(--ink)"/><g id="pi${i}" class="spin"><path d="M${x + 18} 470 h24 M${x + 30} 458 v24" stroke="var(--ink)" stroke-width="2.5"/></g><g id="rg${i}"></g><text x="${x + 30}" y="430" text-anchor="middle" class="s">pump ${i + 1}</text><text id="pt${i}" x="${x + 30}" y="${i ? 412 : 396}" text-anchor="middle" class="m s"></text>
   <path d="M${x + 30} 440 V${60 + i * 0}" stroke="var(--ink)" stroke-width="7" opacity=".25"/></g><g data-tip="nrv"><rect x="${x + 22}" y="${210}" width="16" height="16" fill="var(--bg)" stroke="var(--ink)" transform="rotate(45 ${x + 30} 218)"/></g>`; }).join('')}
 <g data-tip="main"><path d="M330 60 H780 V300 H980" stroke="var(--ink)" stroke-width="12" fill="none" opacity=".35"/><path id="mf" d="M330 60 H780 V300 H980" stroke="#8b6b3e" stroke-width="4" fill="none" class="flow"/><text x="800" y="290" class="s">rising main to the sewer</text><text id="mt" x="800" y="330" class="s"></text></g>
 <g id="flood"></g>
 <g class="hl" pointer-events="none"></g>
</svg>`;
  function draw(I, q) {
    const r = I.r, h = 4.14 * I.lvl;
    q('sew').setAttribute('y', 517 - h); q('sew').setAttribute('height', h);
    q('lt').textContent = Math.round(I.lvl) + ' % (real level)'; q('lt').style.fill = I.lvl > 85 ? 'var(--red)' : 'var(--ink)';
    q('lst').textContent = 'BMS reads ' + Math.round(r.meas) + ' %'; q('lst').style.fill = Math.abs(r.meas - I.lvl) > 5 ? 'var(--red)' : 'var(--ink)';
    q('qi').textContent = 'inflow ' + f1(r.Qin) + ' L/s';
    q('hfc').setAttribute('fill', r.hiFloat ? 'var(--red)' : 'var(--amb)'); q('lfc').setAttribute('fill', r.loFloat ? 'var(--red)' : 'var(--amb)');
    [0, 1].forEach((i) => { q('pi' + i).style.animationPlayState = I.P[i].spd > 0.05 ? 'running' : 'paused'; q('pt' + i).textContent = pst(I, i); q('pt' + i).style.fill = I.P[i].fail ? 'var(--red)' : 'var(--mut)'; q('rg' + i).innerHTML = I.rag[i] ? `<path d="M${300 + i * 160 + 10} 500 q10 -12 20 0 q10 12 20 0" stroke="#ddd" stroke-width="4" fill="none"/>` : ''; });
    q('mf').style.opacity = r.Qout > 0.5 ? 1 : 0; q('mt').textContent = f1(r.Qout) + ' L/s · ' + f1(r.H) + ' m head' + (r.back > 0.1 ? ' · BACKFLOW ' + f1(r.back) + ' L/s' : '');
    q('flood').innerHTML = I.spill > 0 ? '<rect x="0" y="520" width="1000" height="40" fill="#8b6b3e" opacity=".6"/><text x="500" y="548" text-anchor="middle" style="fill:#fff;font-weight:700">SEWAGE FLOODING: ' + f1(I.spill) + ' m³</text>' : '';
  }
  function tips(I) {
    const r = I.r, T = {
      in: ['Incoming foul drain', 'Toilets, sinks, lab drains and AHU condensate from the building. It rises during the working day.', () => f1(r.Qin) + ' L/s' + (I.ev ? ' (heavy use)' : '')],
      well: ['Wet well', 'A sump that fills from the building. The pumps empty it into the rising main. If it reaches the top, sewage floods the basement.', () => 'Real level ' + Math.round(I.lvl) + ' %' + (I.spill > 0 ? ' · ' + f1(I.spill) + ' m³ spilled' : '')],
      ls: ['Ultrasonic level sensor', 'Measures the level from above and tells the controller when to start and stop the pumps. If it fails, the floats are the only protection.', () => 'Reads ' + Math.round(r.meas) + ' %' + (I.lsF ? ' (STUCK)' : '')],
      hf: ['High-level float switch', 'Back-up: at 85 % it raises an alarm and starts both pumps directly, even if the level sensor has failed.', () => (I.hlF ? 'FAILED' : r.hiFloat ? 'OPERATED' : 'Normal')],
      lf: ['Low-level cut-out', 'Stops the pumps at 8 % so they never run dry. Dry running destroys the mechanical seal.', () => (I.llF ? 'FAILED' : r.loFloat ? 'OPERATED' : 'Normal')],
      nrv: ['Non-return valves', 'Stop the water in the rising main running back into the well. If one sticks open, water recirculates and the pumps run far longer.', () => (I.nrv ? 'STUCK OPEN' : 'Normal')],
      main: ['Rising main', 'A pressure pipe up to the gravity sewer. It can silt up or block, which raises the head and cuts the flow.', () => f1(r.Qout) + ' L/s at ' + f1(r.H) + ' m' + (I.main ? ' · PARTLY BLOCKED' : '')],
    };
    [0, 1].forEach((i) => { T['p' + i] = ['Submersible pump ' + (i + 1), 'Duty and assist pumps alternate each cycle to share wear. Rags (wet wipes!) wrap round the impeller: less flow, higher current, then an overload trip.', () => pst(I, i) + ' · ' + f1(I.amp[i]) + ' A · mode ' + I.mode[i].toUpperCase()]; });
    return T;
  }
  const gauges = (I) => [['gL', 'Wet well', Math.round(I.lvl) + ' %', I.lvl / 100, I.lvl > 85 ? 2 : I.lvl > 75 ? 1 : 0, 'Real wet well level', ''], ['gI', 'Inflow', f1(I.r.Qin) + ' L/s', I.r.Qin / 12, 0, 'Inflow', ''], ['gO', 'Pumped', f1(I.r.Qout) + ' L/s', I.r.Qout / 20, 0, 'Pumped out', 'About 10 L/s per clean pump.'], ['gA', 'Pump 1', f1(I.amp[0]) + ' A', I.amp[0] / 20, I.amp[0] > 18 ? 2 : 0, 'Pump 1 current', ''], ['gB', 'Pump 2', f1(I.amp[1]) + ' A', I.amp[1] / 20, I.amp[1] > 18 ? 2 : 0, 'Pump 2 current', '']];
  const points = (I) => [['Wet well level (sensor)', Math.round(I.r.meas) + ' %'], ['High-level float', I.r.hiFloat ? 'Operated' : 'Normal'], ['Low-level cut-out', I.r.loFloat ? 'Operated' : 'Normal'], ['Pump 1', pst(I, 0)], ['Pump 1 current', f1(I.amp[0]) + ' A'], ['Pump 2', pst(I, 1)], ['Pump 2 current', f1(I.amp[1]) + ' A'], ['Duty pump', 'Pump ' + (I.duty + 1)], ['Pump cycles', I.started]];
  function alarms(I) {
    const r = I.r, L = [
      ['ov', I.spill > 0, 0, 'U', 'Wet well overflowing: sewage flooding', ['well'], 'Basement plant room.', ['Are the pumps running? Blocked? Power?'], ['Get pumps running or a tanker in. Keep people out: biological hazard. Report it as an environmental incident.']],
      ['hl', r.hiFloat, 0, 'U', 'Wet well high level', ['well', 'hf'], 'Wet well ' + Math.round(I.lvl) + ' %.', ['Why are the pumps not keeping up: tripped, ragged, blocked main, sensor?'], ['Find the cause before it overflows.']],
      ['lsd', !!I.hfL && r.meas < 70, 0, 'U', 'High-level float operated but the level sensor disagrees', ['ls', 'hf'], 'Level sensor reads ' + Math.round(r.meas) + ' %, but the float is up.', ['Is the ultrasonic sensor dirty, stuck or failed?'], ['Replace or clean the sensor. Until then only the float protects the well.']],
      ['pwr', !r.power, 0, 'U', 'Foul pumps have no power', ['p0', 'p1'], 'Pump panel.', ['Mains failure? The pumps are on the generator.'], ['Check they restart.']],
      ['none', I.P.every((p, i) => p.fail || I.mode[i] === 'off'), 0, 'U', 'No foul pump available', ['p0', 'p1'], 'Both pumps.', ['Why?'], ['Get one back fast. Reduce water use in the building.']],
    ];
    I.P.forEach((p, i) => { if (p.fail) L.push(['p' + i, true, 0, 'U', 'Foul pump ' + (i + 1) + ': ' + pst(I, i).toLowerCase(), ['p' + i], 'Pump ' + (i + 1) + '.', ['Current before the trip? Rags?'], ['Make safe, lift and inspect.']]); if (p.spd > 0.5 && I.amp[i] > 15 && !p.fail) L.push(['ha' + i, true, 30, 'H', 'Foul pump ' + (i + 1) + ' high current', ['p' + i], f1(I.amp[i]) + ' A.', ['Rags round the impeller?'], ['De-rag it before it trips.']]); if (I.mode[i] !== 'auto') L.push(['m' + i, true, 0, 'H', 'Foul pump ' + (i + 1) + ' not in Auto', ['p' + i], 'Pump mode.', ['Why?'], ['Return to Auto.']]); });
    if (I.P.some((p) => p.spd > 0.5) && r.Qout < 4 && !I.nrv) L.push(['lf', true, 60, 'H', 'Foul pumps running but little flow', ['main', 'p0', 'p1'], f1(r.Qout) + ' L/s pumped.', ['Rags? Rising main blocked?'], ['Investigate.']]);
    if (I.started > 0 && I.t > 0 && r.back > 0.5) L.push(['bk', true, 60, 'H', 'Water running back down the rising main', ['nrv'], 'Non-return valves.', ['Does the level rise after the pumps stop?'], ['Repair the non-return valve.']]);
    return L;
  }
  function explain(I) {
    const r = I.r, W = [];
    W.push('Sewage comes in at <b>' + f1(r.Qin) + ' L/s</b>. The wet well is at <b>' + Math.round(I.lvl) + ' %</b>' + (Math.abs(r.meas - I.lvl) > 5 ? ', but the level sensor tells the BMS <b class="rd">' + Math.round(r.meas) + ' %</b>' : '') + '.');
    W.push(r.Qout > 0.5 ? 'The pumps send <b>' + f1(r.Qout) + ' L/s</b> up the rising main against ' + f1(r.H) + ' m of head.' : 'The pumps are waiting. The duty pump starts at 50 %, the assist at 75 %, both stop at 20 %.');
    if (I.rag.some(Boolean)) W.push('<b>Rags are wrapped round a pump impeller:</b> less flow and a much higher current. It will trip on overload.');
    if (I.lsF) W.push('<b class="rd">The level sensor is stuck.</b> The pumps never get a start signal. Only the high-level float at 85 % will start them' + (I.hlF ? ', and that has failed too, so the well will overflow.' : '.'));
    if (I.nrv) W.push('<b>A non-return valve is stuck open:</b> pumped sewage runs back down through the idle pump.');
    if (I.spill > 0) W.push('<b class="rd">It has overflowed: ' + f1(I.spill) + ' m³ of raw sewage in the basement.</b>');
    return W;
  }
  function controls(I, mode) {
    const site = mode === 'site', box = (i) => ({ t: 'box', title: 'Pump ' + (i + 1), status: () => pst(I, i), items: [{ t: 'seg', opts: [['auto', 'Auto'], ['hand', 'Hand'], ['off', 'Off']], get: () => I.mode[i], set: (v) => (I.mode[i] = v) }, { t: 'btn', label: 'Reset pump ' + (i + 1), on: () => { const p = I.P[i]; if (p.fail !== 'dry') { p.fail = ''; I.tripF[i] = 0; } } }] });
    return [
      { label: 'Supplies', items: [...(site ? [{ t: 'ro', label: 'Inflow from the building', get: () => f1(I.r.Qin) + ' L/s' }] : [{ t: 'range', label: 'Inflow', min: 0, max: 12, step: 0.5, get: () => I.sup.inflow, set: (v) => (I.sup.inflow = v), fmt: (v) => v + ' L/s' }]), { t: 'btn', label: 'Heavy use (event day, +6 L/s)', act: () => I.ev, on: () => (I.ev ^= 1) }] },
      { label: 'Pumps', items: [box(0), box(1), { t: 'hint', text: 'Pumps in Hand still stop at the low-level cut-out, unless it has failed.' }] },
      { label: 'Faults', items: [{ t: 'grid', items: [{ t: 'btn', bad: 1, label: 'Pump 1 ragged (wet wipes)', act: () => I.rag[0], on: () => (I.rag[0] ^= 1) }, { t: 'btn', bad: 1, label: 'Pump 2 trip', act: () => I.tripF[1], on: () => (I.tripF[1] = 1) }, { t: 'btn', bad: 1, label: 'Level sensor stuck at 30 %', act: () => I.lsF, on: () => (I.lsF ^= 1) }, { t: 'btn', bad: 1, label: 'High-level float failed', act: () => I.hlF, on: () => (I.hlF ^= 1) }, { t: 'btn', bad: 1, label: 'Low-level cut-out failed', act: () => I.llF, on: () => (I.llF ^= 1) }, { t: 'btn', bad: 1, label: 'Non-return valve stuck open', act: () => I.nrv, on: () => (I.nrv ^= 1) }, { t: 'btn', bad: 1, label: 'Rising main partly blocked', act: () => I.main, on: () => (I.main ^= 1) }] }] },
    ];
  }
  const learn = `<h3>How it works</h3><p>Sewage from the building flows by gravity into the <b>wet well</b>. An <b>ultrasonic level sensor</b> starts the <b>duty pump</b> at 50 % and the <b>assist pump</b> at 75 %, and stops both at 20 %. The pumps swap duty each cycle. They push the sewage up the <b>rising main</b> through <b>non-return valves</b>.</p><p>Back-up <b>float switches</b> protect it: the high-level float (85 %) starts both pumps and alarms; the low-level cut-out (8 %) stops them before they run dry.</p><p class="hint">Safety: a wet well is a confined space with hydrogen sulphide gas and biological hazards. Nobody enters without a permit, gas monitor, rescue plan and the right PPE.</p><h3>Experiments</h3><ol><li>Pump 1 ragged: watch the current climb and the overload trip.</li><li>Level sensor stuck at 30 %: nothing starts until the high-level float saves it.</li><li>Then fail the high-level float too: it overflows.</li><li>Pump in Hand with the low-level cut-out failed: it runs dry and the seal fails.</li><li>Non-return valve stuck open: the level climbs again as soon as the pumps stop.</li><li>Heavy use with the rising main blocked: the assist pump is needed every cycle.</li></ol>`;
  const zones = { in: 'r16,130,186,60', well: 'r196,96,428,428', ls: 'r436,38,180,62', hf: 'c585,165,16', lf: 'c585,484,16', nrv: 'r316,196,172,46', main: 'r326,48,660,296' };
  [0, 1].forEach((i) => { zones['p' + i] = 'r' + (296 + i * 160) + ',420,68,94'; });
  const trends = [{ lo: 0, hi: 100, fmt: (v) => v + ' %', series: [['Real level', '#8b6b3e', (I) => I.lvl], ['Sensor', 'var(--cob)', (I) => I.r.meas], ['High level 85 %', 'var(--red)', () => 85, 1]] }, { lo: 0, hi: 25, fmt: (v) => v, series: [['Inflow L/s', 'var(--amb)', (I) => I.r.Qin], ['Pumped L/s', 'var(--grn)', (I) => I.r.Qout], ['Pump 1 A', 'var(--red)', (I) => I.amp[0]]] }];
  SIM.UNITS.foul = { id: 'foul', name: 'Foul water pumping station', group: 'Water', blurb: 'Wet well with duty and assist submersible pumps, level sensor and back-up floats. Rags, blockages, sensor failures and overflowing sewage.', make, step, repair, clearHistory, view: { wide: 1, svg, draw, tips, gauges, points, alarms, explain, controls, learn, zones, trends } };
})();

