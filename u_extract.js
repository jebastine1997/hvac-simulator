/* Chemical store extract: duty/standby extract fans with dampers, flammable gas detector with boost, solvent spill, blocked duct and make-up air, ignition risk. */
(function () {
  const { clamp, sq, act, actStep, cd, drive, logOnce, logMsg, f1, pc, base } = SIM;
  const A = 600, CF = 267, RG = 200, RDU = 433, RGU = 200, V = 60;
  function make() {
    const I = base({ mode: ['auto', 'auto'], duty: 0, F: [drive(), drive()], acts: { d0: act(1, 0, 15), d1: act(0, 0, 15) }, L: 0.5, boost: 0, spill: 0, guard: 0, grille: 0, detF: 0, pwrAct: 0, fire: 0,
      sup: { work: 1 } });
    for (let i = 0; i < 1500; i++) step(I, 0.1, null);
    clearHistory(I); return I;
  }
  function clearHistory(I) { I.t = 0; I.log = []; I.flags = {}; I.since = {}; I.hist = []; }
  function step(I, dt, ext) {
    I.t += dt;
    const F = I.F, D = I.acts, power = ext ? ext.power !== false : true, r0 = I.r;
    const det = I.detF ? 0 : I.L;
    if (det > 10) I.boost = 1; else if (det < 5) I.boost = 0;
    const d = I.duty, ok = (i) => !F[i].fail && I.mode[i] === 'auto';
    F.forEach((f, i) => {
      if (f.trip && !f.fail) f.fail = 'trip';
      f.run = (I.mode[i] === 'hand' && !f.fail) || (ok(i) && (i === d || !ok(d) || I.boost)) ? 1 : 0;
      D['d' + i].cmd = f.run;
      f.en = f.run && power && D['d' + i].pos > 0.9 ? 1 : 0;
      f.spd += clamp((f.en ? 1 : 0) - f.spd, -dt / 8, dt / 8);
      if (f.en && (r0.Qf ? r0.Qf[i] : 1) < 0.15) { f.proof += dt; if (f.proof > 20) f.fail = 'noflow'; } else f.proof = 0;
    });
    for (const k in D) actStep(D[k], dt, I.pwrAct);
    /* fans in parallel through the shared duct */
    const Rsys = RG * (I.grille ? 20 : 1) + RDU + RGU * (I.guard ? 40 : 1);
    const run = F.map((f, i) => f.spd * (cd(D['d' + i].pos, 1, 0.001) > 0.5 ? 1 : 0.1));
    const nE = run.reduce((a, b) => a + b, 0);
    const Q = nE > 0.02 ? sq((A * Math.max(...run) ** 2) / (CF / Math.max(nE, 1) ** 2 + Rsys)) * Math.min(1, nE) : 0;
    const Qf = run.map((x) => (nE > 0 ? (Q * x) / nE : 0));
    /* vapour in the store (% of LEL): source from open containers and any spill */
    const G = (I.sup.work ? 0.3 : 0.1) + (I.spill ? 20 : 0);
    I.L = clamp(I.L + ((G - Q * I.L) * dt) / V, 0, 200);
    if (I.L > 25) logOnce(I, 'l25', 'Flammable vapour in the chemical store above 25 % LEL');
    if (I.L >= 100 && !I.fire && Math.random() < 0.03 * dt) { I.fire = 1; logMsg(I, 'IGNITION in the chemical store: the vapour cloud reached 100 % LEL and found a spark (a light switch or phone)'); }
    I.r = { Q, Qf, power, G };
  }
  function repair(I) { I.evac = 0; I.jobs = []; I.F.forEach((f) => { f.trip = 0; f.fail = ''; }); Object.assign(I, { spill: 0, guard: 0, grille: 0, detF: 0, pwrAct: 0, fire: 0, L: 0.5, flags: {} }); for (const k in I.acts) I.acts[k].stuck = 0; }
  const fst = (I, i) => { const f = I.F[i]; return f.fail ? (f.fail === 'noflow' ? 'FAILED: no airflow' : 'TRIPPED') : !I.r.power && f.run ? 'NO POWER' : f.en ? 'Running' + (I.boost && i !== I.duty ? ' (boost)' : '') : f.run ? 'Starting' : I.mode[i] === 'off' ? 'Off' : 'Standby'; };
  const svg = () => `<svg viewBox="0 0 1000 560" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Chemical store with solvent cabinets, gas detector, make-up air grille in the door, extract duct to two roof fans with dampers and a bird guard">
 <g data-tip="store"><rect x="80" y="200" width="560" height="300" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><rect id="vap" x="82" y="202" width="556" height="296" fill="#ff9f1a" opacity="0"/><text x="96" y="226">Chemical store</text><text id="lt" x="96" y="252" class="s"></text></g>
 ${[120, 260, 400].map((x) => `<g data-tip="cab"><rect x="${x}" y="330" width="110" height="160" fill="#ffe08a" stroke="var(--ink)" stroke-width="2"/><text x="${x + 55}" y="356" text-anchor="middle" class="s">FLAMMABLE</text><rect x="${x + 10}" y="370" width="90" height="110" fill="none" stroke="var(--ink)"/></g>`).join('')}
 <g id="spillg" data-tip="spill"></g>
 <g data-tip="det"><circle cx="560" cy="260" r="12" fill="var(--cob)"/><text x="560" y="290" text-anchor="middle" class="m s">gas detector</text><text id="dt" x="560" y="308" text-anchor="middle" class="s"></text></g>
 <g data-tip="grille"><rect x="636" y="420" width="8" height="70" fill="var(--zone)" stroke="var(--ink)"/><path d="M700 455 H648" stroke="var(--air)" stroke-width="4" class="flow" id="mua"/><text x="660" y="508" class="m s">door grille (make-up air)</text></g>
 <g data-tip="duct"><path d="M500 200 V90 H930" stroke="var(--ink)" stroke-width="22" fill="none" opacity=".18"/><path id="df" d="M500 200 V90 H930" stroke="var(--air)" stroke-width="4" fill="none" class="flow"/><text id="qt" x="520" y="130" class="s"></text></g>
 ${[0, 1].map((i) => `<g data-tip="f${i}"><rect x="${760 + i * 0}" y="${50 + i * 90}" width="0" height="0"/><circle cx="${800 + i * 110}" cy="90" r="28" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><g id="fi${i}" class="spin"><path d="M${776 + i * 110} 90 h48 M${800 + i * 110} 66 v48" stroke="var(--ink)" stroke-width="3"/></g><text x="${800 + i * 110}" y="140" text-anchor="middle" class="s">fan ${i + 1}</text><text id="ft${i}" x="${800 + i * 110}" y="158" text-anchor="middle" class="m s"></text><rect id="dm${i}" data-tip="dm${i}" x="${784 + i * 110}" y="50" width="32" height="8" fill="var(--ink)"/></g>`).join('')}
 <g data-tip="guard"><path d="M960 90 h24" stroke="var(--ink)" stroke-width="3"/><path id="gd" d="M984 70 v40" stroke="var(--ink)" stroke-width="4" stroke-dasharray="3 3"/><text x="960" y="186" class="m s" text-anchor="middle">bird guard</text></g>
 <g id="fireg"></g>
 <g class="hl" pointer-events="none"></g>
</svg>`;
  function draw(I, q) {
    const r = I.r;
    q('vap').setAttribute('opacity', clamp(I.L / 150, 0, 0.6).toFixed(2));
    q('lt').textContent = 'Vapour ' + Math.round(I.L) + ' % LEL · extract ' + f1(r.Q) + ' m³/s'; q('lt').style.fill = I.L > 25 ? 'var(--red)' : 'var(--ink)';
    q('spillg').innerHTML = I.spill ? '<ellipse cx="320" cy="496" rx="120" ry="10" fill="#c9a227" opacity=".8"/><text x="320" y="530" text-anchor="middle" style="fill:var(--red)">SOLVENT SPILL</text>' : '';
    q('dt').textContent = I.detF ? 'FAILED' : Math.round(I.L) + ' % LEL'; q('dt').style.fill = I.detF ? 'var(--red)' : 'var(--ink)';
    q('mua').style.opacity = r.Q > 0.05 ? 1 : 0; q('df').style.opacity = r.Q > 0.05 ? 1 : 0; q('qt').textContent = f1(r.Q) + ' m³/s';
    [0, 1].forEach((i) => { q('fi' + i).style.animationPlayState = I.F[i].spd > 0.05 ? 'running' : 'paused'; q('ft' + i).textContent = fst(I, i); q('ft' + i).style.fill = I.F[i].fail ? 'var(--red)' : 'var(--mut)'; q('dm' + i).setAttribute('fill', I.acts['d' + i].pos > 0.9 ? 'var(--grn)' : 'var(--ink)'); });
    q('gd').setAttribute('stroke-dasharray', I.guard ? 'none' : '3 3'); q('gd').setAttribute('stroke', I.guard ? 'var(--red)' : 'var(--ink)');
    q('fireg').innerHTML = I.fire ? '<g class="flk"><path d="M200 500 Q220 380 300 300 Q330 400 380 340 Q420 260 460 220 Q500 380 560 500Z" fill="#ff5a1f" opacity=".85"/></g><text x="380" y="290" text-anchor="middle" style="fill:var(--red);font-size:22px">FIRE / EXPLOSION</text>' : '';
  }
  function tips(I) {
    const r = I.r, ft = (i) => ['Extract fan ' + (i + 1), 'Duty and standby roof fans pulling air out of the store. Both run (boost) when the gas detector sees more than 10 % LEL.', () => fst(I, i) + ' · ' + f1(r.Qf[i]) + ' m³/s'];
    return { f0: ft(0), f1: ft(1),
      dm0: ['Fan 1 damper', 'Opens before fan 1 runs, shuts when it stops.', () => pc(I.acts.d0.pos)], dm1: ['Fan 2 damper', 'Opens before fan 2 runs, shuts when it stops.', () => pc(I.acts.d1.pos)],
      store: ['Chemical store', 'Stores flammable solvents. Open containers and spills give off vapour. The extract keeps it far below the lower explosive limit (LEL), the lowest concentration that can burn.', () => Math.round(I.L) + ' % LEL · extract ' + f1(r.Q) + ' m³/s'],
      cab: ['Flammable cabinets', 'Fire-resistant cabinets for solvent containers.', () => (I.sup.work ? 'Containers being opened (working hours)' : 'Closed (night)')],
      spill: ['Spill', 'A large solvent spill releases vapour far faster than normal.', () => (I.spill ? 'SPILL' : 'None')],
      det: ['Flammable gas detector', 'Alarms at 10 % LEL and starts both fans (boost). At 25 % LEL it means evacuate and remove ignition sources. If it fails, nothing boosts the extract, and nobody is warned.', () => (I.detF ? 'FAILED' : Math.round(I.L) + ' % LEL')],
      grille: ['Make-up air grille', 'Air has to get in for air to be pulled out. If the door grille is blocked, the extract airflow collapses.', () => (I.grille ? 'BLOCKED' : 'Clear')],
      duct: ['Extract duct', 'Carries the vapour-laden air up to the roof fans.', () => f1(r.Q) + ' m³/s'],
      guard: ['Bird guard', 'A mesh over the discharge. Nests, leaves or ice can block it.', () => (I.guard ? 'BLOCKED' : 'Clear')] };
  }
  const gauges = (I) => [['gL', 'Store vapour', Math.round(I.L) + ' % LEL', I.L / 100, I.L > 25 ? 2 : I.L > 10 ? 1 : 0, 'Flammable vapour', 'Normally below 2 %. 10 % alarm and boost, 25 % evacuate, 100 % can ignite.'], ['gQ', 'Extract', f1(I.r.Q) + ' m³/s', I.r.Q / 0.9, I.r.Q < 0.3 ? 2 : I.r.Q < 0.5 ? 1 : 0, 'Extract airflow', 'About 0.7 m³/s with one fan, 0.8 m³/s on boost.'], ['g0', 'Fan 1', fst(I, 0), I.F[0].spd, I.F[0].fail ? 2 : 0, 'Fan 1', ''], ['g1', 'Fan 2', fst(I, 1), I.F[1].spd, I.F[1].fail ? 2 : 0, 'Fan 2', ''], ['gD', 'Detector', I.detF ? 'FAILED' : I.boost ? 'BOOST' : 'Normal', I.boost ? 1 : 0, I.detF ? 2 : I.boost ? 1 : 0, 'Gas detector', '']];
  const points = (I) => [['Fan 1', fst(I, 0)], ['Fan 2', fst(I, 1)], ['Extract airflow', f1(I.r.Q) + ' m³/s'], ['Store vapour', Math.round(I.L) + ' % LEL'], ['Detector', I.detF ? 'Failed' : 'Healthy'], ['Boost', I.boost ? 'Active' : 'Off'], ['Fan 1 damper', pc(I.acts.d0.pos)], ['Fan 2 damper', pc(I.acts.d1.pos)]];
  function alarms(I) {
    const r = I.r, L = [
      ['fire', !!I.fire, 0, 'U', 'FIRE / EXPLOSION in the chemical store', ['store'], 'The chemical store.', ['Is anyone hurt or trapped?'], ['Raise the fire alarm, evacuate, call the fire brigade (999 in the UK). Tell them it is a solvent store.']],
      ['l25', !I.detF && I.L > 25, 0, 'U', 'EVACUATE: flammable vapour above 25 % LEL', ['store', 'det'], 'The chemical store.', ['Spill? Container left open? Extract failed?'], ['Evacuate the area. Do not operate switches or phones near it. Keep the extract running. Spill response by trained people only.']],
      ['l10', !I.detF && I.L > 10 && I.L <= 25, 0, 'H', 'Flammable vapour above 10 % LEL: extract boosted', ['det'], 'The chemical store.', ['Spill or open container?'], ['Investigate with care. Both fans are running.']],
      ['low', r.Q < 0.4 && I.F.some((f) => f.en), 30, 'H', 'Extract airflow low', ['duct', 'guard', 'grille'], 'Extract system.', ['Bird guard blocked? Door grille blocked? Damper not open?'], ['Clear the blockage.']],
      ['none', !I.F.some((f) => f.en), 15, 'U', 'Chemical store has no extract', ['f0', 'f1'], 'Both extract fans.', ['Tripped? Off? Power?'], ['Restore the extract. Keep people out until it is running.']],
      ['detf', !!I.detF, 0, 'H', 'Gas detector fault', ['det'], 'The gas detector.', ['Detector head or power?'], ['Call the detector engineer. Until fixed, nobody enters alone, and a portable detector is used.']],
      ['pwr', !r.power, 0, 'U', 'Extract fans have no power', ['f0', 'f1'], 'Fan supply.', ['Mains? Generator?'], ['Check they restart.']],
    ];
    I.F.forEach((f, i) => { if (f.fail) L.push(['f' + i, true, 0, 'U', 'Extract fan ' + (i + 1) + ' ' + fst(I, i).toLowerCase(), ['f' + i], 'Fan ' + (i + 1) + '.', ['Has the standby started?'], ['Reset once. Raise a job.']]); });
    return L;
  }
  function explain(I) {
    const r = I.r, W = [];
    if (I.fire) W.push('<b class="rd">The vapour ignited.</b> The concentration reached 100 % of the lower explosive limit: the mixture of solvent vapour and air could burn, and something made a spark.');
    W.push('Solvent vapour in the store is <b>' + Math.round(I.L) + ' % LEL</b>. The extract is removing <b>' + f1(r.Q) + ' m³/s</b>.');
    if (I.spill) W.push('<b>A spill is giving off vapour fast.</b> ' + (r.Q > 0.6 ? 'The extract holds it at about ' + Math.round(r.G / r.Q) + ' % LEL: high, but not flammable.' : 'Without enough extract, the vapour keeps building towards 100 %.'));
    if (I.boost) W.push('The detector saw more than 10 % LEL, so <b>both fans are running (boost)</b>.');
    if (I.detF) W.push('<b>The gas detector has failed.</b> Nothing will boost the fans or warn anyone. The vapour level shown here is what a portable meter would read.');
    if (I.guard || I.grille) W.push('<b>The ' + (I.guard ? 'bird guard' : 'door grille') + ' is blocked</b>, so the fans move much less air.');
    return W;
  }
  function controls(I, mode) {
    const site = mode === 'site', box = (i) => ({ t: 'box', title: 'Fan ' + (i + 1), status: () => fst(I, i), items: [{ t: 'seg', opts: [['auto', 'Auto'], ['hand', 'Hand'], ['off', 'Off']], get: () => I.mode[i], set: (v) => (I.mode[i] = v) }, { t: 'btn', label: 'Reset fan ' + (i + 1), on: () => { I.F[i].trip = 0; I.F[i].fail = ''; I.F[i].proof = 0; } }] });
    return [
      { label: 'Store', items: [{ t: 'seg', label: 'Store use', opts: [[1, 'Working hours'], [0, 'Night']], get: () => I.sup.work, set: (v) => (I.sup.work = +v) }, { t: 'btn', bad: 1, label: 'Solvent spill', act: () => I.spill, on: () => (I.spill ^= 1) }, { t: 'btn', label: 'Spill cleaned up', on: () => (I.spill = 0) }, ...(site ? [{ t: 'ro', label: 'Power', get: () => (I.r.power ? 'On' : 'OFF') }] : [])] },
      { label: 'Fans', items: [{ t: 'seg', label: 'Duty fan', opts: [[0, 'Fan 1'], [1, 'Fan 2']], get: () => I.duty, set: (v) => (I.duty = +v) }, box(0), box(1)] },
      { label: 'Dampers', items: SIM.actControls(I, { d0: 'Fan 1 damper', d1: 'Fan 2 damper' }) },
      { label: 'Faults', items: [{ t: 'grid', items: [{ t: 'btn', bad: 1, label: 'Fan 1 trip', act: () => I.F[0].trip, on: () => (I.F[0].trip = 1) }, { t: 'btn', bad: 1, label: 'Fan 2 trip', act: () => I.F[1].trip, on: () => (I.F[1].trip = 1) }, { t: 'btn', bad: 1, label: 'Bird guard blocked', act: () => I.guard, on: () => (I.guard ^= 1) }, { t: 'btn', bad: 1, label: 'Door grille blocked', act: () => I.grille, on: () => (I.grille ^= 1) }, { t: 'btn', bad: 1, label: 'Gas detector failed', act: () => I.detF, on: () => (I.detF ^= 1) }, { t: 'btn', bad: 1, label: 'Fan 1 damper stuck', act: () => I.acts.d0.stuck, on: () => (I.acts.d0.stuck ^= 1) }] }, { t: 'btn', label: 'Clear all faults', on: () => { I.F.forEach((f) => (f.trip = 0)); Object.assign(I, { guard: 0, grille: 0, detF: 0 }); I.acts.d0.stuck = 0; I.acts.d1.stuck = 0; } }] },
    ];
  }
  const learn = `<h3>How it works</h3><p>Solvents give off flammable vapour. The <b>extract</b> pulls it out continuously, so it stays far below the <b>lower explosive limit (LEL)</b>. Air comes in through the <b>door grille</b>.</p><p>A <b>gas detector</b> watches the vapour. At 10 % LEL it runs both fans (boost) and alarms. At 25 % LEL the store must be evacuated, and no switches touched.</p><h3>Experiments</h3><ol><li>Solvent spill: the vapour climbs, the detector boosts both fans, and it settles around 25 % LEL.</li><li>Spill with both fans tripped: the vapour climbs towards 100 %.</li><li>Spill with the detector failed: no boost, no warning.</li><li>Bird guard blocked: the airflow collapses.</li></ol>`;
  const zones = { store: 'r80,200,560,300', det: 'c560,260,22', grille: 'r630,414,20,82', duct: 'r486,80,460,130', f0: 'c800,90,36', f1: 'c910,90,36', guard: 'r955,60,40,60', spill: 'r200,480,240,30' };
  const trends = [{ lo: 0, hi: 100, fmt: (v) => v + ' %', series: [['Vapour % LEL', 'var(--red)', (I) => I.L], ['Alarm 10 %', 'var(--amb)', () => 10, 1], ['Evacuate 25 %', 'var(--red)', () => 25, 1]] }, { lo: 0, hi: 1, fmt: (v) => v.toFixed(1), series: [['Extract m³/s', 'var(--cob)', (I) => I.r.Q]] }];
  SIM.UNITS.extract = { id: 'extract', name: 'Chemical store extract', group: 'Ventilation', blurb: 'Duty/standby extract fans for a flammable solvent store, with a gas detector that boosts the extract, and what happens with spills and blockages.', make, step, repair, clearHistory, view: { wide: 1, svg, draw, tips, gauges, points, alarms, explain, controls, learn, zones, trends } };
})();
