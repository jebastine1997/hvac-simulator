/* Ground source heat pump energy centre: borefield, ground loop pumps, hydraulic shunt, hybrid cooling towers, three water-to-water heat pumps
   that heat the LTHW, cool the CHW, or do both at once (heat recovery). Carnot-based COP, compressor pressure limits, freeze and flow protection. */
(function () {
  const { clamp, act, actStep, drive, logOnce, logMsg, f1, pc, base } = SIM;
  const CW = 4.19, CAP = 500, FH = 12, FC = 20, FS = 15, LOOPF = 60, CL = 125000, UAB = 60, CG = 1.5e7, UAT = 60;
  const JOB = { heat: 'Heating (ground → LTHW)', cool: 'Cooling (CHW → ground)', rec: 'Heat recovery (CHW → LTHW)' };
  const hp = () => ({ mode: 'auto', hm: 'rec', hu: 100, st: 'off', tmr: 0, u: 0, job: '', fail: '', trip: 0, dead: 0, Q: 0, Qe: 0, W: 0, cop: 0, Th: 0, Tc: 0, burnT: 0, hiT: 0, Tcond: 40, Tev: 5 });
  function make() {
    const I = base({ sys: 'auto', H: [hp(), hp(), hp()], lead: 0, GP: [drive(), drive()], gpm: ['auto', 'auto'], gduty: 0, TW: [drive(), drive()], acts: { tv: act(0, 0, 30) },
      Tl: 14, Tg: 13, psys: 2, pzOn: 0, twOn: 0, leak: 0, pzFail: 0, twF: 0, refLeak: 0, charge: 1, drift: 0, hpFail: 0, frzFail: 0, pwrAct: 0,
      sup: { Tout: 10, heat: 700, cool: 500, lthwRet: 42, chwRet: 12 } });
    for (let i = 0; i < 1200; i++) step(I, 0.1, null);
    clearHistory(I); return I;
  }
  function clearHistory(I) { I.t = 0; I.log = []; I.flags = {}; I.since = {}; I.hist = []; }
  const copOf = (Tc, Te) => clamp((0.5 * (Tc + 273.15)) / Math.max(5, Tc - Te), 1.5, 7);
  function step(I, dt, ext) {
    I.t += dt;
    const S = I.sup, power = ext ? ext.power !== false : true, on = I.sys !== 'off';
    const Tout = ext ? ext.Tout : S.Tout, Hd = ext ? ext.heat : S.heat, Cd = ext ? ext.cool : S.cool, Thr = ext ? ext.lthwRet : S.lthwRet, Tcr = ext ? ext.chwRet : S.chwRet;
    /* ground loop pumps: duty/standby */
    const okP = (i) => !I.GP[i].fail && I.gpm[i] === 'auto';
    let pw = -1; if (on) { if (okP(I.gduty)) pw = I.gduty; else if (okP(1 - I.gduty)) pw = 1 - I.gduty; }
    I.GP.forEach((p, i) => { if (p.trip && !p.fail) p.fail = 'trip'; p.run = (I.gpm[i] === 'hand' && !p.fail) || i === pw ? 1 : 0; p.en = p.run && power && I.psys > 1 ? 1 : 0; if (p.run && power && I.psys <= 1 && !p.fail) { p.fail = 'lp'; logMsg(I, 'Ground loop pump ' + (i + 1) + ' stopped: loop pressure too low (' + f1(I.psys) + ' bar), it would cavitate'); } p.spd += clamp(p.en - p.spd, -dt / 8, dt / 8); });
    const loopF = Math.min(LOOPF * 1.2, I.GP.reduce((a, p) => a + p.spd * LOOPF, 0));
    /* allocate the heat pumps: heat recovery first, then heating from the ground, then cooling to the ground */
    let hr = Hd, cr = Cd;
    const order = [0, 1, 2].map((k) => (I.lead + k) % 3);
    const TlM = I.drift ? I.Tl - 5 : I.Tl; /* what the controller believes */
    order.forEach((i) => {
      const h = I.H[i];
      if (h.trip && !h.fail) h.fail = 'trip';
      if (h.dead) h.fail = 'dead';
      let job = '', uw = 0;
      const ok = !h.fail && power;
      if (ok && h.mode === 'hand') { job = h.hm; uw = h.hu / 100; }
      else if (ok && h.mode === 'auto' && on) {
        const uHot = clamp(((57 - Thr) * CW * FH) / CAP, 0, 1); /* keep LTHW leaving at or below about 57 °C */
        const uCold = (Tin, F) => clamp(((Tin - 4) * CW * F) / (CAP * 0.72), 0, 1); /* keep the evaporator leaving above 4 °C */
        /* try each job in order of preference and take the first one with enough load to run (a compressor will not run below 15 %) */
        const opts = [];
        if (hr > 60 && cr > 60 && uHot > 0.15) opts.push(['rec', Math.min(uHot, uCold(Tcr, FC), cr / (CAP * 0.72), hr / CAP)]);
        if (hr > 60 && uHot > 0.15 && loopF > 10) opts.push(['heat', Math.min(uHot, uCold(TlM, FS), hr / CAP)]);
        if (cr > 60 && loopF > 10 && TlM < 45) opts.push(['cool', Math.min(uCold(Tcr, FC), cr / (CAP * 0.78))]);
        const o = opts.find((x) => x[1] >= 0.15);
        if (o) { job = o[0]; uw = o[1]; }
      }
      /* start sequence and protections */
      if (!job) { if (h.st === 'run') h.stopAt = I.t; h.st = h.fail ? 'off' : 'off'; h.u = Math.max(0, h.u - dt / 20); h.job = ''; }
      else {
        if (h.st === 'off') { h.st = 'start'; h.tmr = 0; }
        if (h.st === 'start') { h.tmr += dt; if (h.tmr > 30) h.st = 'run'; }
        h.job = job;
      }
      const run = h.st === 'run';
      h.u += clamp((run ? uw : 0) - h.u, -dt / 30, dt / 30);
      const needLoop = h.job === 'heat' || h.job === 'cool';
      if (run && needLoop && loopF < 10) { h.fail = 'flow'; h.st = 'off'; logMsg(I, 'Heat pump ' + (i + 1) + ' tripped: no ground loop flow'); }
      /* heat transfer */
      const Qc = h.u * CAP * (h.job === 'cool' ? 1 : 1) * clamp(I.charge * 1.2, 0, 1);
      let Th = 0, Tc = 0, Tcond, Tev;
      if (h.job === 'heat' || h.job === 'rec') Th = Thr + Qc / (CW * FH);
      if (h.job === 'cool') Th = I.Tl + Qc / (CW * FS);
      const srcIn = h.job === 'heat' ? I.Tl : Tcr, srcF = h.job === 'heat' ? FS : FC;
      Tcond = (h.job ? Th : I.Tl) + 3;
      let cop = h.job ? copOf(Tcond, srcIn - 6) : 0;
      let Qe = h.job ? Qc * (1 - 1 / cop) : 0;
      Tc = h.job ? srcIn - Qe / (CW * srcF) : srcIn;
      Tev = Tc - 3; cop = h.job ? copOf(Tcond, Tev) : 0; Qe = h.job ? Qc * (1 - 1 / cop) : 0; Tc = h.job ? srcIn - Qe / (CW * srcF) : srcIn;
      h.Tcond = lagT(h.Tcond, Tcond, dt); h.Tev = lagT(h.Tev, Tc - 3, dt); h.Th = Th; h.Tc = Tc; h.cop = cop; h.Q = run ? Qc : 0; h.Qe = run ? Qe : 0; h.W = run && cop ? Qc / cop : 0;
      if (run && h.Tcond > 62) { if (!I.hpFail) { h.fail = 'hp'; h.st = 'off'; logMsg(I, 'Heat pump ' + (i + 1) + ' high-pressure trip: condensing at ' + Math.round(h.Tcond) + ' °C'); } else { h.hiT += dt; if (h.hiT > 60 && !h.dead) { h.dead = 1; logMsg(I, 'HEAT PUMP ' + (i + 1) + ' COMPRESSOR DESTROYED: ran at ' + Math.round(h.Tcond) + ' °C condensing with its high-pressure cut-out failed'); } } } else h.hiT = 0;
      if (run && Tc < 2) { if (!I.frzFail) { h.fail = 'frz'; h.st = 'off'; logMsg(I, 'Heat pump ' + (i + 1) + ' freeze protection trip: evaporator leaving ' + f1(Tc) + ' °C'); } else { h.burnT += dt; if (h.burnT > 30 && !h.dead) { h.dead = 1; logMsg(I, 'HEAT PUMP ' + (i + 1) + ' EVAPORATOR FROZE AND BURST'); } } } else h.burnT = 0;
      if (run && I.charge < 0.5) { h.fail = 'lp'; h.st = 'off'; logMsg(I, 'Heat pump ' + (i + 1) + ' low-pressure trip: refrigerant lost'); }
      if (h.fail && h.st !== 'off') h.st = 'off';
      if (!run) { h.Q = 0; h.Qe = 0; h.W = 0; }
      if (h.job === 'rec') { hr -= h.Q; cr -= h.Qe; } else if (h.job === 'heat') hr -= h.Q; else if (h.job === 'cool') cr -= h.Qe;
    });
    if (I.refLeak) I.charge = Math.max(0, I.charge - dt * 0.0008);
    /* ground loop energy balance */
    const H = I.H, Qin = H.reduce((a, h) => a + (h.job === 'cool' ? h.Q : 0) - (h.job === 'heat' ? h.Qe : 0), 0);
    const Qg = loopF > 1 ? UAB * Math.min(1, loopF / LOOPF) * (I.Tl - I.Tg) : 0;
    /* hybrid cooling towers dump surplus heat when the loop gets warm */
    if (TlM > 28) I.twOn = 1; if (TlM < 24) I.twOn = 0;
    I.acts.tv.cmd = I.twOn && on ? 1 : 0; actStep(I.acts.tv, dt, I.pwrAct);
    I.TW.forEach((t, i) => { t.run = I.twOn && on ? 1 : 0; t.en = t.run && power && !I.twF ? 1 : 0; t.spd += clamp(t.en - t.spd, -dt / 10, dt / 10); });
    const Twb = Tout - (Tout > 15 ? 4 : 1);
    const Qt = loopF > 1 ? I.acts.tv.pos * I.TW.reduce((a, t) => a + (0.25 + 0.75 * t.spd) * UAT, 0) * Math.max(0, I.Tl - Twb) : 0;
    I.Tl += ((Qin - Qg - Qt + (loopF > 1 ? 8 : 0)) * dt) / CL;
    I.Tg += ((Qg - 8 * (I.Tg - 12)) * dt) / CG;
    /* sealed loop pressure */
    I.psys -= (I.leak ? 0.3 : 0) * 0.004 * dt;
    if (!I.pzFail && I.psys < 1.6) I.pzOn = 1; if (I.psys > 2 || I.pzFail) I.pzOn = 0;
    if (I.pzOn) I.psys += 0.5 * 0.004 * dt;
    I.psys = clamp(I.psys, 0, 3);
    if (I.Tl > 35) logOnce(I, 'lh', 'Ground loop above 35 °C: heat pumps losing efficiency, cooling capacity falling');
    if (I.Tg > 22) logOnce(I, 'gh', 'Ground around the boreholes above 22 °C: more heat is going in than coming out (thermal imbalance)');
    const Qh = H.reduce((a, h) => a + (h.job === 'heat' || h.job === 'rec' ? h.Q : 0), 0), Qcool = H.reduce((a, h) => a + (h.job === 'cool' || h.job === 'rec' ? h.Qe : 0), 0), Wt = H.reduce((a, h) => a + h.W, 0);
    I.r = { power, loopF, Qh, Qc: Qcool, W: Wt, cop: Wt > 1 ? (Qh + Qcool) / Wt : 0, Qg, Qt, Qin, Hd, Cd, Thr, Tcr, Tout, hrLeft: Math.max(0, hr), crLeft: Math.max(0, cr) };
  }
  const lagT = (x, t, dt) => x + (t - x) * Math.min(1, dt / 5);
  function repair(I) {
    I.H.forEach((h) => Object.assign(h, { trip: 0, fail: '', dead: 0, st: 'off', burnT: 0, hiT: 0 }));
    I.GP.forEach((p) => { p.trip = 0; p.fail = ''; });
    Object.assign(I, { psys: 2, leak: 0, pzFail: 0, twF: 0, refLeak: 0, charge: 1, drift: 0, hpFail: 0, frzFail: 0, pwrAct: 0, jobs: [], flags: {} });
    I.acts.tv.stuck = 0;
  }
  const hst = (I, i) => { const h = I.H[i]; return h.dead ? 'DESTROYED' : h.fail ? { trip: 'TRIPPED', hp: 'HIGH-PRESSURE TRIP', frz: 'FREEZE TRIP', flow: 'NO-FLOW TRIP', lp: 'LOW-PRESSURE TRIP' }[h.fail] || 'FAULT' : !I.r.power ? 'NO POWER' : h.mode === 'off' ? 'Off' : h.st === 'start' ? 'Starting' : h.st === 'run' ? (h.mode === 'hand' ? 'HAND · ' : '') + { heat: 'Heating', cool: 'Cooling', rec: 'Heat recovery' }[h.job] + ' ' + pc(h.u) : 'Standby'; };
  const pst = (I, i) => { const p = I.GP[i]; return p.fail ? (p.fail === 'lp' ? 'STOPPED: low pressure' : 'TRIPPED') : p.en ? 'Running' : I.gpm[i] === 'off' ? 'Off' : 'Standby'; };
  const svg = () => `<svg viewBox="0 0 1000 600" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Ground source heat pump plant: borefield and ground loop, loop pumps, hydraulic shunt, two hybrid cooling towers, three heat pumps, and the LTHW and CHW headers">
 <g data-tip="ground"><rect x="10" y="470" width="400" height="125" fill="#8a6a3a" opacity=".35"/><rect id="gheat" x="10" y="470" width="400" height="125" fill="#ff4d00" opacity="0"/><text x="420" y="500" class="s">The ground</text><text id="tg" x="420" y="522" class="s"></text></g>
 <g data-tip="bore">${[60, 110, 160, 210, 260, 310, 360].map((x) => `<path d="M${x - 6} 470 V580 M${x + 6} 470 V580 M${x - 6} 580 Q${x} 590 ${x + 6} 580" stroke="var(--ink)" stroke-width="2" fill="none"/>`).join('')}<text x="420" y="548" class="s">Borefield: about 174 boreholes</text><text x="420" y="568" class="m s">each about 200 m deep</text></g>
 <path id="lsup" data-tip="loop" d="M54 470 V440 H300 V380" stroke="var(--cold)" stroke-width="8" fill="none"/><path id="lret" data-tip="loop" d="M366 470 V420 H330 V380" stroke="var(--hot)" stroke-width="8" fill="none"/>
 <path id="lflow" data-tip="loop" d="M54 470 V440 H300 V380 M330 380 V420 H366 V470" stroke="#fff" stroke-width="2.5" fill="none" class="flow"/>
 ${[0, 1].map((i) => `<g data-tip="gp${i}"><circle cx="${140 + i * 80}" cy="440" r="20" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><g id="gpi${i}" class="spin"><path d="M${128 + i * 80} 440 h24 M${140 + i * 80} 428 v24" stroke="var(--ink)" stroke-width="3"/></g><text x="${140 + i * 80}" y="412" text-anchor="middle" class="m s">loop pump ${i + 1}</text></g>`).join('')}
 <g data-tip="shunt"><rect x="290" y="150" width="50" height="230" rx="8" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="315" y="142" text-anchor="middle" class="m s">hydraulic shunt</text><text id="tl" x="315" y="268" text-anchor="middle" style="font-size:13px"></text><text x="315" y="290" text-anchor="middle" class="m s">loop</text></g>
 ${[0, 1].map((i) => `<g data-tip="tw${i}"><path d="M${40 + i * 120} 150 L${60 + i * 120} 60 H${120 + i * 120} L${140 + i * 120} 150 Z" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><circle cx="${90 + i * 120}" cy="52" r="14" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><g id="twi${i}" class="spin"><path d="M${80 + i * 120} 52 h20 M${90 + i * 120} 42 v20" stroke="var(--ink)" stroke-width="2.5"/></g><text x="${90 + i * 120}" y="128" text-anchor="middle" class="s">tower ${i + 1}</text><text id="twt${i}" x="${90 + i * 120}" y="168" text-anchor="middle" class="m s"></text></g>`).join('')}
 <g data-tip="tv"><path id="tvp" d="M290 200 H200 V150" stroke="var(--hot)" stroke-width="6" fill="none"/><rect x="236" y="190" width="24" height="18" fill="var(--bg)" stroke="var(--ink)"/><path d="M236 190 L260 208 M236 208 L260 190" stroke="var(--ink)" stroke-width="2"/><text id="tvt" x="248" y="226" text-anchor="middle" class="s"></text></g>
 <g data-tip="pz"><rect x="20" y="300" width="90" height="46" rx="6" fill="var(--zone)" stroke="var(--ink)"/><text x="65" y="318" text-anchor="middle" class="m s">loop pressure</text><text id="pzt" x="65" y="336" text-anchor="middle" class="s"></text></g>
 ${[0, 1, 2].map((i) => { const y = 90 + i * 150; return `<g data-tip="hp${i}"><path id="hs${i}" d="M340 ${y + 40} H440" stroke="var(--mut)" stroke-width="6"/><rect id="hb${i}" x="440" y="${y}" width="200" height="90" rx="8" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="452" y="${y + 24}" style="font-weight:700">Heat pump ${i + 1}</text><text id="ht${i}" x="452" y="${y + 46}" class="s"></text><text id="hq${i}" x="452" y="${y + 66}" class="s"></text><text id="hc${i}" x="452" y="${y + 84}" class="m s"></text>
   <path id="hh${i}" d="M640 ${y + 30} H760" stroke="var(--hot)" stroke-width="6"/><path id="hcw${i}" d="M640 ${y + 62} H880" stroke="var(--cold)" stroke-width="6"/></g>`; }).join('')}
 <g data-tip="lthw"><rect x="755" y="70" width="14" height="420" fill="var(--hot)"/><text x="762" y="60" text-anchor="middle" class="s">LTHW</text><text id="lt" x="762" y="520" text-anchor="middle" class="s"></text><text x="762" y="540" text-anchor="middle" class="m s">to boilers' return</text></g>
 <g data-tip="chw"><rect x="875" y="70" width="14" height="420" fill="var(--cold)"/><text x="882" y="60" text-anchor="middle" class="s">CHW</text><text id="ct" x="882" y="520" text-anchor="middle" class="s"></text><text x="882" y="540" text-anchor="middle" class="m s">to chillers' return</text></g>
 <g class="hl" pointer-events="none"></g>
</svg>`;
  function draw(I, q) {
    const r = I.r, tc = (T) => (T > 30 ? 'var(--hot)' : T < 10 ? 'var(--cold)' : '#c89b00');
    q('tg').textContent = 'At the boreholes ' + f1(I.Tg) + ' °C (undisturbed 12 °C)'; q('gheat').setAttribute('opacity', clamp((I.Tg - 14) / 20, 0, 0.5).toFixed(2));
    q('tl').textContent = f1(I.Tl) + ' °C'; q('tl').style.fill = I.Tl > 35 || I.Tl < 4 ? 'var(--red)' : 'var(--ink)';
    q('lsup').setAttribute('stroke', tc(I.Tg)); q('lret').setAttribute('stroke', tc(I.Tl)); q('lflow').style.opacity = r.loopF > 5 ? 1 : 0;
    [0, 1].forEach((i) => { q('gpi' + i).style.animationPlayState = I.GP[i].spd > 0.05 ? 'running' : 'paused'; q('twi' + i).style.animationPlayState = I.TW[i].spd > 0.05 ? 'running' : 'paused'; q('twt' + i).textContent = I.twF ? 'FAN FAILED' : I.TW[i].en ? 'running' : 'off'; q('twt' + i).style.fill = I.twF ? 'var(--red)' : 'var(--mut)'; });
    q('tvt').textContent = pc(I.acts.tv.pos); q('tvp').style.opacity = I.acts.tv.pos > 0.05 ? 1 : 0.25;
    q('pzt').textContent = f1(I.psys) + ' bar'; q('pzt').style.fill = I.psys < 1.2 ? 'var(--red)' : 'var(--ink)';
    I.H.forEach((h, i) => {
      q('ht' + i).textContent = hst(I, i); q('ht' + i).style.fill = h.fail ? 'var(--red)' : 'var(--ink)';
      q('hq' + i).textContent = h.Q > 1 ? Math.round(h.Q) + ' kW out · ' + Math.round(h.W) + ' kW in' : '';
      q('hc' + i).textContent = h.Q > 1 ? 'COP ' + h.cop.toFixed(1) + ' · ' + Math.round(h.Tcond) + ' °C cond' : 'Mode ' + h.mode.toUpperCase();
      q('hb' + i).setAttribute('stroke', h.fail ? 'var(--red)' : 'var(--ink)');
      q('hs' + i).setAttribute('stroke', h.job === 'heat' || h.job === 'cool' ? tc(I.Tl) : 'var(--ln)');
      q('hh' + i).style.opacity = h.job === 'heat' || h.job === 'rec' ? 1 : 0.15; q('hcw' + i).style.opacity = h.job === 'cool' || h.job === 'rec' ? 1 : 0.15;
    });
    q('lt').textContent = Math.round(r.Qh) + ' kW heat'; q('ct').textContent = Math.round(r.Qc) + ' kW cooling';
  }
  function tips(I) {
    const r = I.r, T = {
      ground: ['The ground', 'The ground stores heat. Cooling puts heat into it, heating takes heat out. Over a year they should roughly balance, or the ground slowly warms (or cools) and the heat pumps lose efficiency. Here it is speeded up so you can see it.', () => f1(I.Tg) + ' °C around the boreholes'],
      bore: ['Borefield', 'About 174 boreholes, each about 200 m deep, with plastic U-pipes. Loop water flows down and back up, swapping heat with the rock.', () => Math.round(r.Qg) + ' kW ' + (r.Qg >= 0 ? 'into' : 'out of') + ' the ground'],
      loop: ['Ground loop', 'Water circulated through the boreholes, the shunt and the heat pumps.', () => f1(I.Tl) + ' °C · ' + f1(r.loopF) + ' kg/s'],
      shunt: ['Hydraulic shunt (low-loss header)', 'Separates the borefield circuit from the heat pump circuits, so each set of pumps works without fighting the other.', () => 'Loop ' + f1(I.Tl) + ' °C' + (I.drift ? ' (BMS reads ' + f1(I.Tl - 5) + ')' : '')],
      tv: ['Cooling tower valve', 'Opens to send loop water through the hybrid cooling towers when the loop gets warm (above 28 °C), so the ground is not overheated.', () => pc(I.acts.tv.pos) + (I.acts.tv.stuck ? ' · STUCK' : '')],
      pz: ['Loop pressure', 'The sealed loop is kept at about 2 bar by a pressurisation unit. Below 1 bar the loop pumps stop to avoid cavitation.', () => f1(I.psys) + ' bar' + (I.pzOn ? ' · topping up' : '')],
      lthw: ['LTHW connection', 'Heat pump heat goes into the heating water return, before the boilers. Heat pumps can only reach about 55 °C, so the boilers top up when it is colder.', () => Math.round(r.Qh) + ' kW · return ' + f1(r.Thr) + ' °C'],
      chw: ['CHW connection', 'Heat pumps cool the chilled water return, before the chillers.', () => Math.round(r.Qc) + ' kW · return ' + f1(r.Tcr) + ' °C'],
    };
    [0, 1].forEach((i) => { T['gp' + i] = ['Ground loop pump ' + (i + 1), 'Duty and standby pumps circulating the ground loop.', () => pst(I, i) + ' · mode ' + I.gpm[i].toUpperCase()]; T['tw' + i] = ['Hybrid cooling tower ' + (i + 1), 'Dry cooler with water spray on hot days. Dumps surplus heat to the air when the ground loop is warm.', () => (I.twF ? 'FAN FAILED' : I.TW[i].en ? 'Running' : 'Off') + ' · tower total ' + Math.round(r.Qt) + ' kW']; });
    [0, 1, 2].forEach((i) => { const h = I.H[i]; T['hp' + i] = ['Heat pump ' + (i + 1), 'Water-to-water heat pump. It can heat the LTHW from the ground, cool the CHW into the ground, or do both at once (heat recovery: the best COP).', () => hst(I, i) + (h.Q > 1 ? ' · ' + Math.round(h.Q) + ' kW, COP ' + h.cop.toFixed(1) : '') + ' · mode ' + h.mode.toUpperCase()]; });
    return T;
  }
  const gauges = (I) => { const r = I.r; return [
    ['gH', 'Heat to LTHW', Math.round(r.Qh) + ' kW', r.Qh / 1500, r.Hd > 100 && r.Qh < 1 ? 1 : 0, 'Heat delivered', 'Heat put into the heating water.'],
    ['gC', 'Cooling', Math.round(r.Qc) + ' kW', r.Qc / 1100, r.Cd > 100 && r.Qc < 1 ? 1 : 0, 'Cooling delivered', 'Heat taken from the chilled water.'],
    ['gP', 'Plant COP', r.cop ? r.cop.toFixed(1) : '–', r.cop / 7, r.cop && r.cop < 2.5 ? 1 : 0, 'Coefficient of performance', 'Useful heat plus cooling per kW of electricity. Heat recovery gives the best.'],
    ['gL', 'Ground loop', f1(I.Tl) + ' °C', clamp(I.Tl / 45, 0, 1), I.Tl > 35 || I.Tl < 4 ? 2 : I.Tl > 30 ? 1 : 0, 'Ground loop temperature', 'About 10 to 25 °C normally.'],
    ['gG', 'Ground', f1(I.Tg) + ' °C', clamp(I.Tg / 30, 0, 1), I.Tg > 22 || I.Tg < 6 ? 1 : 0, 'Ground temperature at the boreholes', 'Starts near 12 °C.'],
    ['gS', 'Loop pressure', f1(I.psys) + ' bar', I.psys / 3, I.psys < 1 ? 2 : I.psys < 1.5 ? 1 : 0, 'Loop pressure', 'About 2 bar.'],
  ]; };
  const points = (I) => { const r = I.r, P = [['Plant', I.sys === 'off' ? 'Off' : 'Enabled'], ['Heat demand', Math.round(r.Hd) + ' kW'], ['Cooling demand', Math.round(r.Cd) + ' kW'], ['Heat delivered', Math.round(r.Qh) + ' kW'], ['Cooling delivered', Math.round(r.Qc) + ' kW'], ['Electricity', Math.round(r.W) + ' kW'], ['Ground loop', f1(I.Tl) + ' °C'], ['Ground', f1(I.Tg) + ' °C'], ['Loop flow', f1(r.loopF) + ' kg/s'], ['Loop pressure', f1(I.psys) + ' bar'], ['Tower valve', pc(I.acts.tv.pos)], ['Towers', Math.round(r.Qt) + ' kW'], ['LTHW return in', f1(r.Thr) + ' °C'], ['CHW return in', f1(r.Tcr) + ' °C']]; I.H.forEach((h, i) => P.push(['Heat pump ' + (i + 1), hst(I, i)])); I.GP.forEach((p, i) => P.push(['Loop pump ' + (i + 1), pst(I, i)])); return P; };
  function alarms(I) {
    const r = I.r, L = [
      ['off', I.sys === 'off', 0, 'H', 'Heat pump plant switched off', ['hp0', 'hp1', 'hp2'], 'Plant enable.', ['Under a permit?'], ['Enable it again. The boilers and chillers now carry the whole site.']],
      ['pwr', !r.power, 0, 'U', 'Heat pump plant has no power', ['hp0'], 'Plant supply.', ['Mains failure? The heat pumps are not on the generator.'], ['They restart when power returns.']],
      ['nohp', I.sys !== 'off' && r.power && (r.Hd > 100 || r.Cd > 100) && I.H.every((h) => h.fail || h.mode === 'off'), 0, 'U', 'No heat pump available', ['hp0', 'hp1', 'hp2'], 'All three heat pumps.', ['Why is each unavailable?'], ['Get one running. Meanwhile boilers and chillers carry the load at higher cost and carbon.']],
      ['noflow', I.sys !== 'off' && r.power && r.loopF < 5, 20, 'U', 'No ground loop flow', ['gp0', 'gp1'], 'Ground loop pumps.', ['Pumps tripped or off? Loop pressure too low?'], ['Get a loop pump running.']],
      ['lhot', I.Tl > 32, 60, I.Tl > 38 ? 'U' : 'H', 'Ground loop too warm', ['shunt', 'tw0', 'tw1'], 'Ground loop.', ['Cooling towers running? Tower valve open? Too much cooling into the ground?'], ['Restore the towers. The heat pumps lose efficiency and will trip on high pressure.']],
      ['lcold', I.Tl < 4, 60, 'U', 'Ground loop too cold', ['shunt'], 'Ground loop.', ['Too much heating from the ground? Loop flow low?'], ['The heat pumps will trip on freeze protection. Let the boilers carry more of the heat.']],
      ['psl', I.psys < 1.5, 0, I.psys < 1 ? 'U' : 'H', 'Ground loop pressure low', ['pz'], 'Sealed ground loop.', ['Leak at a borehole header, valve or heat pump? Pressurisation unit running?'], ['Find the leak. Top up. Below 1 bar the loop pumps stop.']],
      ['gimb', I.Tg > 26 || I.Tg < 6, 0, 'H', 'Ground thermal imbalance', ['ground'], 'The ground around the boreholes is ' + f1(I.Tg) + ' °C.', ['Is the plant putting in much more heat than it takes out over time?'], ['Use the cooling towers more in summer, or the heat pumps for heating more in winter, to rebalance.']],
      ['tw', I.twOn && I.sys !== 'off' && (I.twF || I.acts.tv.pos < 0.5), 60, 'H', 'Cooling towers not rejecting heat', ['tw0', 'tw1', 'tv'], 'Hybrid cooling towers.', ['Fans failed? Tower valve stuck?'], ['Repair the towers before the loop overheats.']],
    ];
    I.H.forEach((h, i) => { if (h.fail) L.push(['h' + i + h.fail, true, 0, 'U', 'Heat pump ' + (i + 1) + ': ' + hst(I, i).toLowerCase(), ['hp' + i], 'Heat pump ' + (i + 1) + '.', ['Read the fault on the heat pump controller.'], ['Find the cause, then reset.']]); });
    I.GP.forEach((p, i) => { if (p.fail) L.push(['g' + i, true, 0, 'U', 'Ground loop pump ' + (i + 1) + ' ' + pst(I, i).toLowerCase(), ['gp' + i], 'Loop pump ' + (i + 1) + '.', ['Has the standby started?'], ['Reset once. Raise a job.']]); });
    if (I.H.some((h) => h.mode === 'hand') || I.gpm.includes('hand') || I.acts.tv.man) L.push(['man', true, 0, 'H', 'Manual override in the heat pump plant', ['hp0'], 'A heat pump, pump or valve not in Auto.', ['Why?'], ['Return to Auto. In Hand a heat pump ignores the water temperatures: only its safety devices protect it.']]);
    if (I.acts.tv.dt > 30) L.push(['distv', true, 0, 'H', 'Tower valve not following command', ['tv'], 'Tower valve.', ['24 V? Seized?'], ['Free the actuator.']]);
    return L;
  }
  function explain(I) {
    const r = I.r, W = [];
    if (!r.power) W.push('<b class="rd">No power: the heat pumps are off.</b>');
    W.push('The site asks for <b>' + Math.round(r.Hd) + ' kW of heat</b> and <b>' + Math.round(r.Cd) + ' kW of cooling</b>. The heat pumps give <b>' + Math.round(r.Qh) + ' kW</b> and <b>' + Math.round(r.Qc) + ' kW</b> for ' + Math.round(r.W) + ' kW of electricity' + (r.cop ? ' (plant COP ' + r.cop.toFixed(1) + ')' : '') + '.');
    const rec = I.H.filter((h) => h.job === 'rec' && h.Q > 1).length; if (rec) W.push('<b>' + rec + ' heat pump' + (rec > 1 ? 's are' : ' is') + ' in heat recovery:</b> the heat taken out of the chilled water goes straight into the heating water. Both are useful, which is why the COP is so good.');
    if (r.hrLeft > 60) W.push('<b>' + Math.round(r.hrLeft) + ' kW of heat is left for the boilers.</b>' + (r.Thr > 52 ? ' The heating return is ' + f1(r.Thr) + ' °C: too hot for the heat pumps, which can only reach about 55 to 57 °C.' : ''));
    if (r.crLeft > 60) W.push('<b>' + Math.round(r.crLeft) + ' kW of cooling is left for the chillers.</b>');
    W.push('The ground loop is at <b>' + f1(I.Tl) + ' °C</b>. ' + (r.Qg > 5 ? Math.round(r.Qg) + ' kW is going into the ground.' : r.Qg < -5 ? Math.round(-r.Qg) + ' kW is coming out of the ground.' : 'The ground is roughly in balance.') + (r.Qt > 5 ? ' The cooling towers dump ' + Math.round(r.Qt) + ' kW to the air.' : ''));
    if (I.Tg > 18) W.push('<b>The ground around the boreholes has warmed to ' + f1(I.Tg) + ' °C.</b> More heat has gone in than come out. Cooling gets less efficient and the loop runs warmer.');
    if (I.drift) W.push('<b>The loop sensor reads 5 °C low.</b> The towers start late, so the loop runs hotter than it should.');
    I.H.forEach((h, i) => { if (h.mode === 'hand') W.push('<b>Heat pump ' + (i + 1) + ' is in Hand</b> (' + JOB[h.hm] + ' at ' + h.hu + ' %). It ignores the limits the auto control keeps: watch the condensing and evaporator temperatures.'); });
    return W;
  }
  function controls(I, mode) {
    const site = mode === 'site', S = I.sup;
    const hbox = (i) => ({ t: 'box', title: 'Heat pump ' + (i + 1), status: () => hst(I, i), items: [{ t: 'seg', opts: [['auto', 'Auto'], ['hand', 'Hand'], ['off', 'Off']], get: () => I.H[i].mode, set: (v) => (I.H[i].mode = v) }, { t: 'seg', label: 'Hand mode', opts: [['heat', 'Heat'], ['cool', 'Cool'], ['rec', 'Recovery']], get: () => I.H[i].hm, set: (v) => (I.H[i].hm = v) }, { t: 'range', label: 'Hand output', min: 15, max: 100, get: () => I.H[i].hu, set: (v) => (I.H[i].hu = v), fmt: (v) => v + ' %', dis: () => I.H[i].mode !== 'hand' }, { t: 'btn', label: 'Reset heat pump ' + (i + 1), on: () => { const h = I.H[i]; if (!h.dead) { h.fail = ''; h.trip = 0; h.st = 'off'; } } }] });
    const pbox = (i) => ({ t: 'box', title: 'Loop pump ' + (i + 1), status: () => pst(I, i), items: [{ t: 'seg', opts: [['auto', 'Auto'], ['hand', 'Hand'], ['off', 'Off']], get: () => I.gpm[i], set: (v) => (I.gpm[i] = v) }, { t: 'btn', label: 'Reset pump ' + (i + 1), on: () => { I.GP[i].trip = 0; I.GP[i].fail = ''; } }] });
    return [
      { label: 'Supplies', items: site ? [{ t: 'h', text: 'From the connected site' }, { t: 'ro', label: 'Heat demand (boiler loads)', get: () => Math.round(I.r.Hd) + ' kW' }, { t: 'ro', label: 'Cooling demand (chiller loads)', get: () => Math.round(I.r.Cd) + ' kW' }, { t: 'ro', label: 'LTHW return', get: () => f1(I.r.Thr) + ' °C' }, { t: 'ro', label: 'CHW return', get: () => f1(I.r.Tcr) + ' °C' }, { t: 'ro', label: 'Outside', get: () => f1(I.r.Tout) + ' °C' }]
        : [{ t: 'range', label: 'Heat demand', min: 0, max: 1800, step: 50, get: () => S.heat, set: (v) => (S.heat = v), fmt: (v) => v + ' kW' }, { t: 'range', label: 'Cooling demand', min: 0, max: 1500, step: 50, get: () => S.cool, set: (v) => (S.cool = v), fmt: (v) => v + ' kW' }, { t: 'range', label: 'LTHW return temperature', min: 30, max: 70, get: () => S.lthwRet, set: (v) => (S.lthwRet = v), fmt: (v) => v + ' °C' }, { t: 'range', label: 'CHW return temperature', min: 8, max: 18, get: () => S.chwRet, set: (v) => (S.chwRet = v), fmt: (v) => v + ' °C' }, { t: 'range', label: 'Outside temperature', min: -10, max: 38, get: () => S.Tout, set: (v) => (S.Tout = v), fmt: (v) => v + ' °C' }, { t: 'hint', text: 'Try summer: cooling 1200 kW, heat 100 kW. Watch the ground loop warm and the towers start. Try winter: heat 1500 kW, cooling 0. Watch the loop cool.' }] },
      { label: 'Heat pumps', items: [{ t: 'seg', label: 'Plant', opts: [['auto', 'Enabled'], ['off', 'Off']], get: () => I.sys, set: (v) => (I.sys = v) }, { t: 'seg', label: 'Lead heat pump', opts: [[0, 'HP 1'], [1, 'HP 2'], [2, 'HP 3']], get: () => I.lead, set: (v) => (I.lead = +v) }, hbox(0), hbox(1), hbox(2)] },
      { label: 'Ground loop', items: [{ t: 'seg', label: 'Duty pump', opts: [[0, 'Pump 1'], [1, 'Pump 2']], get: () => I.gduty, set: (v) => (I.gduty = +v) }, pbox(0), pbox(1), ...SIM.actControls(I, { tv: 'Cooling tower valve' })] },
      { label: 'Faults', items: [{ t: 'grid', items: [
        ...[0, 1, 2].map((i) => ({ t: 'btn', bad: 1, label: 'Heat pump ' + (i + 1) + ' trip', act: () => I.H[i].trip, on: () => (I.H[i].trip = 1) })),
        ...[0, 1].map((i) => ({ t: 'btn', bad: 1, label: 'Loop pump ' + (i + 1) + ' trip', act: () => I.GP[i].trip, on: () => (I.GP[i].trip = 1) })),
        { t: 'btn', bad: 1, label: 'Cooling tower fans failed', act: () => I.twF, on: () => (I.twF ^= 1) }, { t: 'btn', bad: 1, label: 'Tower valve stuck', act: () => I.acts.tv.stuck, on: () => (I.acts.tv.stuck ^= 1) },
        { t: 'btn', bad: 1, label: 'Ground loop leak', act: () => I.leak, on: () => (I.leak ^= 1) }, { t: 'btn', bad: 1, label: 'Pressurisation unit failed', act: () => I.pzFail, on: () => (I.pzFail ^= 1) },
        { t: 'btn', bad: 1, label: 'Refrigerant leak', act: () => I.refLeak, on: () => (I.refLeak ^= 1) }, { t: 'btn', bad: 1, label: 'Loop sensor reads 5 °C low', act: () => I.drift, on: () => (I.drift ^= 1) },
        { t: 'btn', bad: 1, label: 'High-pressure cut-outs failed', act: () => I.hpFail, on: () => (I.hpFail ^= 1) }, { t: 'btn', bad: 1, label: 'Freeze protection failed', act: () => I.frzFail, on: () => (I.frzFail ^= 1) }] },
        { t: 'hint', text: 'Clearing a fault does not reset a tripped heat pump: use its Reset, or the resolve steps in the alarm.' }] },
    ];
  }
  const learn = `<h3>How it works</h3><p>A <b>ground source heat pump</b> moves heat instead of making it. It takes heat from something cool (the ground, or the chilled water) and lifts it to something warm (the heating water). For every 1 kW of electricity it moves about 3 to 5 kW of heat: that is its <b>COP</b>.</p><p>The <b>borefield</b> (about 174 boreholes, around 200 m deep) is a huge heat store. In summer the cooling puts heat into the ground; in winter the heating takes it back out. The <b>hybrid cooling towers</b> dump surplus heat to the air when the loop gets warm, to keep the ground in balance.</p><p>Each heat pump can do one of three jobs:</p><ul><li><b>Heating:</b> ground → heating water.</li><li><b>Cooling:</b> chilled water → ground.</li><li><b>Heat recovery:</b> chilled water → heating water. Both sides are useful, so this is the most efficient. Labs need cooling and heating at the same time, so it runs a lot.</li></ul><p>Heat pumps only reach about 55 °C. So they <b>pre-heat</b> the heating water return and the <b>boilers top up</b>; they pre-cool the chilled water and the <b>chillers top up</b>.</p><h3>Experiments</h3><ol><li>Summer: cooling 1200 kW, heat 100 kW. The ground loop warms, the towers start.</li><li>Then fail the tower fans: the loop overheats and the heat pumps trip on high pressure.</li><li>Winter: heat 1500 kW, cooling 0. The loop cools. Put a heat pump in Hand at 100 % heating: it trips on freeze protection.</li><li>LTHW return 60 °C: the heat pumps cannot help; the boilers do the work.</li><li>Ground loop leak with the pressurisation unit failed: the loop pumps stop at 1 bar, and every heating or cooling heat pump trips on no flow.</li></ol><p class="hint">Sizes and temperatures are typical teaching values, not your site's settings.</p>`;
  const zones = { ground: 'r10,470,580,125', bore: 'r40,470,340,120', loop: 'r40,370,340,110', shunt: 'r286,146,58,238', pz: 'r16,296,98,54', tv: 'r228,184,40,46', lthw: 'r750,64,24,430', chw: 'r870,64,24,430' };
  [0, 1].forEach((i) => { zones['gp' + i] = 'c' + (140 + i * 80) + ',440,26'; zones['tw' + i] = 'r' + (36 + i * 120) + ',36,108,140'; });
  [0, 1, 2].forEach((i) => { zones['hp' + i] = 'r436,' + (86 + i * 150) + ',208,98'; });
  const trends = [{ lo: 0, hi: 45, fmt: (v) => v + ' °C', series: [['Ground loop', 'var(--cob)', (I) => I.Tl], ['Ground', '#8a6a3a', (I) => I.Tg], ['Outside', 'var(--mut)', (I) => I.r.Tout]] }, { lo: 0, hi: 1600, fmt: (v) => v + ' kW', series: [['Heat', 'var(--hot)', (I) => I.r.Qh], ['Cooling', 'var(--cold)', (I) => I.r.Qc], ['Electricity', 'var(--amb)', (I) => I.r.W]] }];
  SIM.UNITS.gshp = { id: 'gshp', name: 'Ground source heat pumps', group: 'Water', blurb: 'The GSHP energy centre: borefield, ground loop, hybrid cooling towers and three heat pumps that heat, cool, or recover heat between the chilled and heating water.', make, step, repair, clearHistory, view: { wide: 1, svg, draw, tips, gauges, points, alarms, explain, controls, learn, zones, trends } };
})();
