/* Smoke control and fire C&E: corridor fire with a growing smoke layer (plume physics), smoke extract fan and damper, protected lobby pressurisation with relief damper, evacuation, AHU shutdown. */
(function () {
  const { clamp, sq, act, actStep, drive, logOnce, logMsg, f1, pc, base } = SIM;
  const AREA = 120, H = 3, QEX = 6, QP = 3, CL = 0.15, DOOR = 1.8;
  const GROW = { slow: 0.003, medium: 0.012, fast: 0.047 };
  function make() {
    const I = base({ fire: 0, ft: 0, growth: 'medium', Vs: 0, alarm: 0, detT: 0, people: 20, out: 0, evacT: 0, caught: 0, stair: 0, smkM: 'auto', prM: 'auto',
      SF: drive(), PF: drive(), acts: { sd: act(0, 0, 15), rd: act(0, 0, 1.5) }, detF: 0, ceF: 0, doorOpen: 0, pwrAct: 0, sfF: 0, pfF: 0, sdF: 0, rdF: 0,
      sup: { ahu: 1 } });
    for (let i = 0; i < 100; i++) step(I, 0.1, null);
    clearHistory(I); return I;
  }
  function clearHistory(I) { I.t = 0; I.log = []; I.flags = {}; I.since = {}; I.hist = []; }
  function step(I, dt, ext) {
    I.t += dt;
    const power = ext ? ext.power !== false : true;
    I.extFire = !!(ext && ext.fireAlarm);
    if (ext && ext.fireAlarm && !I.alarm) { I.alarm = 1; I.alarmSrc = ext.src || 'elsewhere'; logMsg(I, 'Fire alarm activated by ' + I.alarmSrc); }
    /* the fire grows as t-squared, up to 1.5 MW */
    if (I.fire) I.ft += dt;
    const HRR = I.fire ? Math.min(GROW[I.growth] * I.ft * I.ft, 1500) : 0, Qc = 0.7 * HRR;
    const d = I.Vs / AREA, z = clamp(H - d, 0.1, H);
    const m = HRR > 1 ? 0.071 * Math.cbrt(Qc) * Math.pow(z, 5 / 3) + 0.0018 * Qc : 0;
    const Vplume = m / 0.85;
    /* detection: smoke reaches the ceiling detector */
    if (I.fire && !I.alarm) {
      if (!I.detF && d > 0.2) { I.detT += dt; if (I.detT > 10) { I.alarm = 1; logMsg(I, 'Fire alarm: smoke detector activated in the corridor'); } }
      if (I.detF && I.ft > 150) { I.alarm = 1; logMsg(I, 'Fire alarm: manual call point pressed by an occupant (the detector failed, so it was late)'); }
    }
    /* cause and effect */
    const ceAHUstop = I.alarm && !I.ceF;
    const ahuRun = ext ? ext.ahuRun : I.sup.ahu && !ceAHUstop;
    const wantSmk = I.smkM === 'hand' || (I.smkM === 'auto' && I.alarm), wantPr = I.prM === 'hand' || (I.prM === 'auto' && I.alarm);
    I.acts.sd.cmd = wantSmk ? 1 : 0;
    const SF = I.SF, PF = I.PF;
    SF.en = wantSmk && !I.sfF && power && I.acts.sd.pos > 0.9 ? 1 : 0; SF.spd += clamp(SF.en - SF.spd, -dt / 10, dt / 10);
    PF.en = wantPr && !I.pfF && power ? 1 : 0; PF.spd += clamp(PF.en - PF.spd, -dt / 8, dt / 8);
    /* lobby pressurisation: the relief damper vents air above 50 Pa */
    const door = I.doorOpen || (I.alarm && I.out < I.people && I.out > 0);
    /* fan curve Q = QP·n·sqrt(1 − dP/(300 n²)) against the leakage/door/relief path */
    const n = PF.spd, Cp = door ? DOOR * 0.6 / Math.sqrt(0.6) : CL + I.acts.rd.pos * 0.5;
    const dP = n > 0.01 ? SIM.bisect((x) => QP * n * Math.sqrt(Math.max(0, 1 - x / (300 * n * n))) - Cp * Math.sqrt(x), 0, 300 * n * n, 40) : 0;
    const Qp = Cp * Math.sqrt(dP), vDoor = door ? Qp / DOOR : 0;
    /* barometric relief: opens just enough to hold about 50 Pa */
    const Cn = n > 0.01 ? (QP * n * Math.sqrt(Math.max(0, 1 - 50 / (300 * n * n)))) / Math.sqrt(50) : 0;
    I.acts.rd.cmd = door ? 0 : clamp((Cn - CL) / 0.5, 0, 1);
    if (I.rdF) I.acts.rd.cmd = 0;
    for (const k in I.acts) actStep(I.acts[k], dt, I.pwrAct);
    const force = 30 + 0.5 * dP * DOOR;
    /* smoke layer volume balance */
    const Qx = SF.spd * QEX * (I.sdF ? 0.05 : 1);
    /* a thin layer lets the extract pull clear air from below (plugholing), so it removes less smoke */
    const Qxs = Qx * clamp(d / 0.4, 0, 1);
    const mix = ahuRun ? 1.5 * clamp(d / 0.2, 0, 1) : 0; /* supply air blowing into the corridor stirs smoke down */
    I.Vs = clamp(I.Vs + (Vplume + mix - Qxs) * dt - (I.fire ? 0 : 0.5 * dt), 0, AREA * H * 0.97);
    /* evacuation */
    if (I.alarm && I.out < I.people) { I.evacT += dt; if (I.evacT > 30) I.out = Math.min(I.people, I.out + 0.4 * dt); }
    if (I.out < I.people - 0.5 && z < 1.8) { if (!I.caught) { I.caught = 1; logMsg(I, 'People caught in smoke while escaping: the smoke layer came down to ' + f1(z) + ' m before everyone was out'); } }
    if (z < 2) logOnce(I, 'z2', 'Smoke layer below 2 m in the corridor: escape route compromised');
    /* stair contamination when the door is open without enough airflow through it */
    if (door && d > 0.3 && vDoor < 0.75) I.stair = clamp(I.stair + dt * 0.6 * (1 - vDoor / 0.75), 0, 100); else I.stair = Math.max(0, I.stair - dt * 0.2);
    if (I.stair > 20) logOnce(I, 'st', 'Smoke getting into the protected stair: the escape stair is no longer safe');
    I.fT = force > 100 ? (I.fT || 0) + dt : 0;
    if (I.fT > 5) logOnce(I, 'df', 'Stair door too hard to open (' + Math.round(force) + ' N): people may be unable to escape');
    I.r = { HRR, z, d, Vplume, Qx, Qp, dP, vDoor, force, door, ahuRun, ceAHUstop, power };
  }
  function repair(I) { Object.assign(I, { jobs: [], extFire: 0, fire: 0, ft: 0, Vs: 0, alarm: 0, detT: 0, out: 0, evacT: 0, caught: 0, stair: 0, detF: 0, ceF: 0, doorOpen: 0, pwrAct: 0, sfF: 0, pfF: 0, sdF: 0, rdF: 0, flags: {} }); for (const k in I.acts) I.acts[k].stuck = 0; }
  const svg = () => `<svg viewBox="0 0 1070 560" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Corridor with a fire, smoke layer, ceiling smoke detector, smoke extract grille and fan, AHU supply diffuser, people escaping into a pressurised lobby and stair">
 <g data-tip="cor"><rect x="60" y="140" width="600" height="300" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><text x="650" y="462" text-anchor="end" class="m s">corridor (3 m high)</text></g>
 <rect id="layer" data-tip="layer" x="62" y="142" width="596" height="0" fill="#555" opacity=".7"/>
 <line id="zline" x1="62" x2="658" y1="440" y2="440" stroke="var(--red)" stroke-dasharray="6 4"/><text id="zt" x="70" y="0" class="s" style="fill:var(--red)"></text>
 <g data-tip="fire"><g id="fl" class="flk"></g><text id="hrr" x="205" y="470" text-anchor="middle" class="s" style="fill:var(--red)"></text></g>
 <g data-tip="det"><circle cx="300" cy="148" r="8" fill="var(--cob)"/><text x="300" y="132" text-anchor="middle" class="m s">detector</text></g>
 <g data-tip="sx"><rect x="520" y="134" width="60" height="10" fill="var(--zone)" stroke="var(--ink)"/><path d="M550 134 V70 H760" stroke="var(--ink)" stroke-width="16" fill="none" opacity=".18"/><path id="sxf" d="M550 134 V70 H760" stroke="#777" stroke-width="4" fill="none" class="flow"/><rect id="sdm" x="536" y="96" width="28" height="8" fill="var(--ink)"/><text x="590" y="110" class="m s">smoke damper</text></g>
 <g data-tip="sf"><circle cx="790" cy="70" r="26" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><g id="sfi" class="spin"><path d="M768 70 h44 M790 48 v44" stroke="var(--ink)" stroke-width="3"/></g><text x="790" y="118" text-anchor="middle" class="s">smoke extract fan</text><text id="sft" x="790" y="134" text-anchor="middle" class="m s"></text></g>
 <g data-tip="ahu"><rect x="360" y="134" width="60" height="10" fill="var(--zone)" stroke="var(--ink)"/><path id="ahuf" d="M390 146 v30 M380 146 l-10 24 M400 146 l10 24" stroke="var(--air)" stroke-width="3" class="flow"/><text x="390" y="126" text-anchor="middle" class="m s">AHU supply</text></g>
 <g data-tip="lobby"><rect x="660" y="240" width="130" height="200" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="725" y="262" text-anchor="middle" class="s">protected lobby</text><text id="dpt" x="725" y="282" text-anchor="middle" class="s"></text><rect id="door" x="656" y="330" width="8" height="110" fill="var(--ink)"/><text id="dft" x="725" y="302" text-anchor="middle" class="s"></text></g>
 <g data-tip="stair"><rect x="790" y="180" width="170" height="260" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/>${[0, 1, 2, 3, 4, 5].map((k) => `<path d="M${800 + k * 26} ${430 - k * 40} h26 v-40" stroke="var(--mut)" fill="none" stroke-width="2"/>`).join('')}<rect id="stairs" x="792" y="182" width="166" height="256" fill="#555" opacity="0"/><text x="875" y="470" text-anchor="middle" class="s">escape stair</text><text id="stt" x="875" y="490" text-anchor="middle" class="s"></text></g>
 <g data-tip="pf"><circle cx="900" cy="150" r="20" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><g id="pfi" class="spin"><path d="M884 150 h32 M900 134 v32" stroke="var(--ink)" stroke-width="3"/></g><text x="930" y="134" class="m s">pressurisation fan</text><text id="pft" x="930" y="152" class="s"></text></g>
 <g data-tip="rd"><rect x="740" y="232" width="30" height="8" id="rdr" fill="var(--ink)"/><text x="755" y="226" text-anchor="middle" class="m s">relief</text></g>
 <g id="ppl" data-tip="people"></g>
 <text id="alm" x="360" y="40" text-anchor="middle" style="font-size:20px"></text><text id="out" x="360" y="64" text-anchor="middle" class="s"></text>
 <g class="hl" pointer-events="none"></g>
</svg>`;
  function draw(I, q) {
    const r = I.r, px = 100;
    q('layer').setAttribute('height', clamp(r.d * px, 0, 296));
    q('zline').setAttribute('y1', 140 + 300 - 200); q('zline').setAttribute('y2', 140 + 300 - 200);
    q('zt').setAttribute('y', 234); q('zt').textContent = '2 m: head height';
    const s = clamp(r.HRR / 1500, 0, 1);
    q('fl').innerHTML = I.fire ? `<path d="M${160} 440 Q${170 - 10 * s} ${440 - 120 * s} ${200} ${440 - 180 * s - 20} Q${215} ${440 - 100 * s} ${230} ${440 - 150 * s - 10} Q${245 + 10 * s} ${440 - 80 * s} ${250} 440Z" fill="#ff5a1f"/>` : '';
    q('hrr').textContent = I.fire ? 'fire ' + Math.round(r.HRR) + ' kW' : '';
    q('sxf').style.opacity = r.Qx > 0.1 ? 1 : 0; q('sdm').setAttribute('fill', I.acts.sd.pos > 0.9 ? 'var(--grn)' : 'var(--ink)');
    q('sfi').style.animationPlayState = I.SF.spd > 0.05 ? 'running' : 'paused'; q('sft').textContent = I.sfF ? 'FAILED' : I.SF.en ? f1(r.Qx) + ' m³/s' : 'off'; q('sft').style.fill = I.sfF ? 'var(--red)' : 'var(--mut)';
    q('ahuf').style.opacity = r.ahuRun ? 1 : 0;
    q('dpt').textContent = Math.round(r.dP) + ' Pa' + (r.door ? ' · door open ' + f1(r.vDoor) + ' m/s' : '');
    q('dft').textContent = 'door force ' + Math.round(r.force) + ' N'; q('dft').style.fill = r.force > 100 ? 'var(--red)' : 'var(--ink)';
    q('door').setAttribute('height', r.door ? 20 : 110);
    q('stairs').setAttribute('opacity', clamp(I.stair / 100, 0, 0.7)); q('stt').textContent = I.stair > 1 ? 'smoke ' + Math.round(I.stair) + ' %' : 'clear';
    q('pfi').style.animationPlayState = I.PF.spd > 0.05 ? 'running' : 'paused'; q('pft').textContent = I.pfF ? 'FAILED' : I.PF.en ? f1(r.Qp) + ' m³/s' : 'off';
    q('rdr').setAttribute('fill', I.acts.rd.pos > 0.2 ? 'var(--grn)' : 'var(--ink)');
    const left = Math.round(I.people - I.out), c = I.caught ? 'var(--red)' : 'var(--ink)';
    q('ppl').innerHTML = '<rect x="380" y="360" width="280" height="80" fill="transparent"/>' + [...Array(Math.min(left, 8))].map((_, k) => { const x = 420 + k * 28 + (I.alarm ? (I.t * 8) % 20 : 0); return `<g stroke="${c}" stroke-width="2.5" fill="none"><circle cx="${x}" cy="384" r="6" fill="${c}"/><line x1="${x}" y1="390" x2="${x}" y2="414"/><line x1="${x}" y1="414" x2="${x - 6}" y2="432"/><line x1="${x}" y1="414" x2="${x + 6}" y2="432"/></g>`; }).join('');
    q('alm').textContent = I.alarm ? 'FIRE ALARM ACTIVE' : I.fire ? 'Fire burning, not yet detected' : 'Normal'; q('alm').style.fill = I.alarm || I.fire ? 'var(--red)' : 'var(--grn)';
    q('out').textContent = I.alarm ? Math.round(I.out) + ' of ' + I.people + ' people out' + (r.ceAHUstop ? ' · AHU stopped by C&E' : ' · AHU STILL RUNNING') : '';
  }
  function tips(I) {
    const r = I.r;
    return {
      cor: ['Corridor (escape route)', 'People escape along it to the protected stair. It must stay clear of smoke below head height (2 m) until everyone is out.', () => 'Clear height ' + f1(r.z) + ' m'],
      layer: ['Smoke layer', 'Hot smoke rises and spreads under the ceiling as a layer. The fire plume pumps more smoke in, and the extract takes it out. If more goes in than out, the layer comes down.', () => f1(r.d) + ' m deep · plume ' + f1(r.Vplume) + ' m³/s in · extract ' + f1(r.Qx) + ' m³/s out'],
      fire: ['Fire', 'Grows with the square of time, up to 1.5 MW. Bigger fires make much more smoke.', () => (I.fire ? Math.round(r.HRR) + ' kW, ' + Math.round(I.ft) + ' s since ignition' : 'No fire')],
      det: ['Smoke detector', 'Triggers the fire alarm when smoke reaches the ceiling. The fire alarm then drives the cause and effect: AHU off, smoke extract on, pressurisation on.', () => (I.detF ? 'FAILED' : 'Healthy')],
      sx: ['Smoke extract grille and damper', 'The damper opens on fire alarm so the smoke fan can pull smoke out at ceiling level.', () => 'Damper ' + pc(I.acts.sd.pos) + (I.sdF ? ' · STUCK SHUT' : '')],
      sf: ['Smoke extract fan', 'A fire-rated fan (it works at high temperatures) on a fire-rated power supply.', () => (I.sfF ? 'FAILED' : I.SF.en ? 'Running ' + f1(r.Qx) + ' m³/s' : 'Off') + ' · mode ' + I.smkM.toUpperCase()],
      ahu: ['AHU supply diffuser', 'On fire alarm, the cause and effect stops the AHU, so it does not blow air into the fire and stir smoke down. If that signal is lost, the AHU keeps running.', () => (r.ahuRun ? 'Supplying air' : 'Stopped') + (I.ceF ? ' · C&E SIGNAL LOST' : '')],
      lobby: ['Protected lobby', 'Kept at a higher pressure than the corridor (about 50 Pa), so smoke cannot get in. When the door opens, air must blow out through it at 0.75 m/s or more.', () => Math.round(r.dP) + ' Pa · door ' + (r.door ? 'open, ' + f1(r.vDoor) + ' m/s' : 'closed') + ' · force ' + Math.round(r.force) + ' N'],
      stair: ['Escape stair', 'Must stay smoke-free for people to escape and for firefighters to come in.', () => (I.stair > 1 ? 'Smoke ' + Math.round(I.stair) + ' %' : 'Clear')],
      pf: ['Pressurisation fan', 'Blows fresh air into the stair and lobby on fire alarm.', () => (I.pfF ? 'FAILED' : I.PF.en ? 'Running ' + f1(r.Qp) + ' m³/s' : 'Off')],
      rd: ['Relief damper', 'Vents excess air when the doors are closed, so the pressure does not get so high that people cannot open the door (100 N limit).', () => pc(I.acts.rd.pos) + (I.rdF ? ' · STUCK SHUT' : '')],
      people: ['Occupants', '20 people. About 30 s after the alarm they start moving, then about one every 2.5 s goes through the door.', () => Math.round(I.out) + ' of ' + I.people + ' out' + (I.caught ? ' · SOME CAUGHT IN SMOKE' : '')],
    };
  }
  const gauges = (I) => { const r = I.r; return [['gZ', 'Clear height', f1(r.z) + ' m', r.z / 3, r.z < 2 ? 2 : r.z < 2.5 ? 1 : 0, 'Height clear of smoke', 'Below 2 m, people are walking in smoke.'], ['gH', 'Fire', Math.round(r.HRR) + ' kW', r.HRR / 1500, r.HRR > 0 ? 2 : 0, 'Heat release rate', 'How big the fire is.'], ['gX', 'Smoke extract', f1(r.Qx) + ' m³/s', r.Qx / QEX, I.alarm && r.Qx < 1 ? 2 : 0, 'Smoke extract', 'Design 6 m³/s.'], ['gP', 'Lobby', Math.round(r.dP) + ' Pa', r.dP / 100, I.alarm && r.dP < 10 && !r.door ? 2 : r.dP > 80 ? 1 : 0, 'Lobby pressure', 'About 50 Pa with the doors closed.'], ['gF', 'Door force', Math.round(r.force) + ' N', r.force / 150, r.force > 100 ? 2 : 0, 'Door opening force', 'Must be below 100 N.'], ['gS', 'Stair smoke', Math.round(I.stair) + ' %', I.stair / 100, I.stair > 20 ? 2 : I.stair > 1 ? 1 : 0, 'Smoke in the stair', 'Should be zero.'], ['gO', 'People out', Math.round(I.out) + ' / ' + I.people, I.out / I.people, I.caught ? 2 : I.alarm && I.out < I.people ? 1 : 0, 'Evacuation', '']]; };
  const points = (I) => { const r = I.r; return [['Fire alarm', I.alarm ? 'ACTIVE' : 'Normal'], ['Smoke fan', I.SF.en ? 'Running' : 'Off'], ['Smoke damper', pc(I.acts.sd.pos)], ['Smoke extract', f1(r.Qx) + ' m³/s'], ['Pressurisation fan', I.PF.en ? 'Running' : 'Off'], ['Lobby pressure', Math.round(r.dP) + ' Pa'], ['Relief damper', pc(I.acts.rd.pos)], ['Door force', Math.round(r.force) + ' N'], ['AHU', r.ahuRun ? 'Running' : 'Stopped'], ['Clear height', f1(r.z) + ' m'], ['Fire size', Math.round(r.HRR) + ' kW'], ['People out', Math.round(I.out) + ' / ' + I.people]]; };
  function alarms(I) {
    const r = I.r;
    return [
      ['fa', !!I.alarm, 0, 'U', 'FIRE ALARM' + (I.alarmSrc ? ' (' + I.alarmSrc + ')' : ''), ['cor'], 'Fire alarm panel.', ['Where is the fire? Is the cause and effect working: AHU stopped, smoke extract and pressurisation running?'], ['Follow the site fire procedure. Meet the fire brigade with the plant information.']],
      ['fire', I.fire && !I.alarm, 30, 'U', 'Smoke in the corridor but NO fire alarm', ['det', 'cor'], 'The corridor.', ['Is the detector working?'], ['Operate the nearest manual call point.']],
      ['z', r.z < 2 && I.fire, 0, 'U', 'Escape route smoke-logged: clear height ' + f1(r.z) + ' m', ['layer'], 'The corridor.', ['Smoke extract running? Damper open? AHU stopped?'], ['People must not use this route. The fire brigade must be told.']],
      ['caught', !!I.caught, 0, 'U', 'People caught in smoke', ['people'], 'The corridor.', [''], ['Tell the fire brigade immediately: people may be trapped.']],
      ['sx', I.alarm && r.Qx < 1 && r.d > 0.05, 15, 'U', 'Smoke extract not working', ['sx', 'sf'], 'Smoke extract system.', ['Fan failed? Damper stuck shut? Power to the fire supply?'], ['Tell the fire brigade. The fan needs a specialist repair.']],
      ['pr', I.alarm && I.PF.spd < 0.3, 15, 'U', 'Stair pressurisation not working', ['pf', 'lobby'], 'Lobby and stair.', ['Fan failed? Power?'], ['The stair can fill with smoke. Tell the fire brigade.']],
      ['st', I.stair > 5, 0, 'U', 'Smoke in the protected stair', ['stair'], 'The escape stair.', ['Pressurisation running? Door wedged open?'], ['Tell the fire brigade: the escape route is compromised.']],
      ['df', r.force > 100, 5, 'U', 'Stair door too hard to open: ' + Math.round(r.force) + ' N', ['lobby', 'rd'], 'Lobby door.', ['Relief damper stuck shut?'], ['People may be unable to open the door. Fix the relief damper.']],
      ['ce', I.alarm && r.ahuRun, 10, 'U', 'AHU still running during the fire alarm', ['ahu'], 'Fire alarm to AHU cause and effect.', ['Is the interface relay healthy? Is the AHU in Hand?'], ['Stop the AHU manually. Report the C&E failure.']],
      ['dt', !!I.detF, 0, 'H', 'Smoke detector fault', ['det'], 'Corridor detector.', ['Detector head or loop wiring?'], ['Call the fire alarm engineer. Put a fire watch in place.']],
      ['dr', !!I.doorOpen, 0, 'H', 'Stair door wedged open', ['lobby'], 'Lobby door.', ['Who wedged it?'], ['Close it. Fire doors must never be wedged open.']],
      ['man', I.smkM !== 'auto' || I.prM !== 'auto', 0, 'H', 'Smoke control fan not in Auto', ['sf', 'pf'], 'Fire fans.', ['Why?'], ['Return to Auto. Fire systems must always be in Auto.']],
    ];
  }
  function explain(I) {
    const r = I.r, W = [];
    if (!I.fire && !I.alarm) W.push('All quiet. Press <b>Start a fire</b> on the Fire tab to see the cause and effect work.');
    if (I.fire) W.push('A fire of <b>' + Math.round(r.HRR) + ' kW</b> is burning (' + Math.round(I.ft) + ' s). Its plume pumps <b>' + f1(r.Vplume) + ' m³/s</b> of smoke into the layer under the ceiling.');
    if (I.fire && !I.alarm) W.push('<b>Nobody knows yet.</b> ' + (I.detF ? 'The detector has failed, so the alarm waits until someone sees it and presses a call point.' : 'The smoke layer has not reached the detector for long enough.'));
    if (I.alarm) W.push('<b>Fire alarm active.</b> Cause and effect: AHU ' + (r.ahuRun ? '<b class="rd">still running (signal lost)</b>' : 'stopped') + ', smoke extract ' + (r.Qx > 1 ? 'removing ' + f1(r.Qx) + ' m³/s' : '<b class="rd">not working</b>') + ', stair pressurisation ' + (I.PF.spd > 0.5 ? 'on' : '<b class="rd">off</b>') + '.');
    if (I.fire) W.push('The smoke layer is <b>' + f1(r.d) + ' m</b> deep, leaving <b>' + f1(r.z) + ' m</b> of clear air.' + (r.Vplume + (r.ahuRun ? 1.5 : 0) > r.Qx ? ' More smoke is going in than out, so <b>it is coming down</b>.' : ' The extract is keeping up.'));
    if (I.alarm) W.push(Math.round(I.out) + ' of ' + I.people + ' people are out.' + (I.caught ? ' <b class="rd">Some were caught in the smoke.</b>' : ''));
    if (r.force > 100) W.push('<b>The lobby is over-pressurised</b> (' + Math.round(r.dP) + ' Pa) because the relief damper is stuck shut: the door needs ' + Math.round(r.force) + ' N to open, which many people cannot manage.');
    if (I.stair > 1) W.push('<b>Smoke is getting into the escape stair</b>, because air is not blowing out through the open door fast enough.');
    return W;
  }
  function controls(I, mode) {
    const site = mode === 'site';
    return [
      { label: 'Fire', items: [{ t: 'seg', label: 'Fire growth', opts: [['slow', 'Slow'], ['medium', 'Medium'], ['fast', 'Fast']], get: () => I.growth, set: (v) => (I.growth = v) }, { t: 'btn', bad: 1, label: 'Start a fire in the corridor', act: () => I.fire, on: () => { if (!I.fire) { I.fire = 1; I.ft = 0; logMsg(I, 'Fire started in the corridor (' + I.growth + ' growth)'); } } }, { t: 'btn', label: 'Manual call point', on: () => { if (!I.alarm) { I.alarm = 1; logMsg(I, 'Fire alarm: manual call point'); } } }, { t: 'btn', label: 'Fire out: reset the alarm', on: () => { I.fire = 0; I.ft = 0; I.alarm = 0; I.alarmSrc = ''; I.detT = 0; I.out = 0; I.evacT = 0; I.caught = 0; } }, ...(site ? [{ t: 'ro', label: 'AHU (from the site)', get: () => (I.r.ahuRun ? 'Running' : 'Stopped') }, { t: 'ro', label: 'Fire supply power', get: () => (I.r.power ? 'On' : 'OFF') }] : [{ t: 'seg', label: 'AHU before the alarm', opts: [[1, 'Running'], [0, 'Off']], get: () => I.sup.ahu, set: (v) => (I.sup.ahu = +v) }])] },
      { label: 'Fans', items: [{ t: 'box', title: 'Smoke extract fan', status: () => (I.SF.en ? 'Running' : 'Off'), items: [{ t: 'seg', opts: [['auto', 'Auto'], ['hand', 'Hand'], ['off', 'Off']], get: () => I.smkM, set: (v) => (I.smkM = v) }] }, { t: 'box', title: 'Pressurisation fan', status: () => (I.PF.en ? 'Running' : 'Off'), items: [{ t: 'seg', opts: [['auto', 'Auto'], ['hand', 'Hand'], ['off', 'Off']], get: () => I.prM, set: (v) => (I.prM = v) }] }, { t: 'hint', text: 'Fire fans are always left in Auto. Firefighters may take manual control from the firefighters\' panel.' }] },
      { label: 'Faults', items: [{ t: 'grid', items: [{ t: 'btn', bad: 1, label: 'Smoke fan failed', act: () => I.sfF, on: () => (I.sfF ^= 1) }, { t: 'btn', bad: 1, label: 'Smoke damper stuck shut', act: () => I.sdF, on: () => (I.sdF ^= 1) }, { t: 'btn', bad: 1, label: 'Pressurisation fan failed', act: () => I.pfF, on: () => (I.pfF ^= 1) }, { t: 'btn', bad: 1, label: 'Relief damper stuck shut', act: () => I.rdF, on: () => (I.rdF ^= 1) }, { t: 'btn', bad: 1, label: 'Smoke detector failed', act: () => I.detF, on: () => (I.detF ^= 1) }, { t: 'btn', bad: 1, label: 'C&E signal to AHU lost', act: () => I.ceF, on: () => (I.ceF ^= 1) }, { t: 'btn', bad: 1, label: 'Stair door wedged open', act: () => I.doorOpen, on: () => (I.doorOpen ^= 1) }] }, { t: 'btn', label: 'Clear all faults', on: () => Object.assign(I, { sfF: 0, sdF: 0, pfF: 0, rdF: 0, detF: 0, ceF: 0, doorOpen: 0 }) }] },
    ];
  }
  const learn = `<h3>How it works</h3><p>Hot smoke rises and forms a <b>layer</b> under the ceiling. The fire plume keeps feeding it: the bigger the fire and the taller the clear space, the more smoke. If the <b>smoke extract</b> removes as much as the plume adds, the layer stays high and people can escape underneath it.</p><p>The <b>fire alarm cause and effect</b> sets everything going together: it stops the AHU, opens the smoke damper, starts the smoke fan and pressurises the stair.</p><p>The <b>protected lobby and stair</b> are kept at about 50 Pa above the corridor, so smoke cannot get in. When the door opens, air must blow out through it. A <b>relief damper</b> stops the pressure getting so high that people cannot open the door.</p><h3>Experiments</h3><ol><li>Start a medium fire: watch detection, cause and effect, evacuation and the layer holding at a safe height.</li><li>Fast fire with the smoke fan failed: the layer drops below 2 m before everyone is out.</li><li>Detector failed: the alarm comes much later, from a call point.</li><li>C&E signal to AHU lost: the AHU keeps blowing and the smoke comes down faster.</li><li>Pressurisation fan failed and stair door wedged open: smoke gets into the stair.</li><li>Relief damper stuck shut: the lobby pressure gets so high that the door needs more than 100 N to open.</li></ol>`;
  const zones = { cor: 'r60,140,600,300', layer: 'r60,140,600,100', fire: 'r150,300,110,150', det: 'c300,148,18', sx: 'r516,90,80,60', sf: 'c790,70,34', ahu: 'r356,120,70,60', lobby: 'r656,236,138,208', stair: 'r786,176,178,268', pf: 'c900,150,28', rd: 'r734,224,42,22', people: 'r380,360,280,80' };
  const trends = [{ lo: 0, hi: 3, fmt: (v) => v.toFixed(1) + ' m', series: [['Clear height', 'var(--cob)', (I) => I.r.z], ['Head height 2 m', 'var(--red)', () => 2, 1]] }, { lo: 0, hi: 100, fmt: (v) => v, series: [['Fire kW ÷15', 'var(--hot)', (I) => I.r.HRR / 15], ['Lobby Pa', '#8a5cf6', (I) => I.r.dP], ['People out ×5', 'var(--grn)', (I) => I.out * 5], ['Stair smoke %', 'var(--red)', (I) => I.stair]] }];
  SIM.UNITS.smoke = { id: 'smoke', name: 'Smoke control and fire C&E', group: 'Safety', blurb: 'Corridor smoke extract and protected lobby pressurisation, driven by the fire alarm cause and effect. Watch the smoke layer, the evacuation and the stair.', make, step, repair, clearHistory, view: { wide: 1, svg, draw, tips, gauges, points, alarms, explain, controls, learn, zones, trends } };
})();
