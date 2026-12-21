/* Water plant engine shared by the chiller plant (CHW) and the LTHW boiler plant.
   Two units with primary pumps, a common header with decoupler, secondary pumps on index dP control, and loads with control valves. */
(function () {
  const { clamp, sq, act, actStep, PI, piStep, lag, bisect, eqpc, drive, logOnce, logMsg, f1, pc, base } = SIM;
  const CW = 4.19;
  function cfg(kind) {
    return kind === 'cool' ? {
      kind, id: 'chiller', name: 'Chiller plant', unit: 'Chiller', cap: 500, mp: 20, dTd: 6, H0: 250, kp: 0.1, dpSP: 60, med: 'chilled water', abbr: 'CHW',
      loads: [{ id: 'ahu', name: 'Lab AHU cooling coil', dem: 90, Tair: 26 }, { id: 'crac', name: 'Server room CRAC', dem: 80, Tair: 28 }, { id: 'proc', name: 'Process cooling', dem: 60, Tair: 24 }, { id: 'bldg', name: 'Building fan coils', dem: 200, Tair: 25 }],
    } : {
      kind, id: 'boiler', name: 'LTHW boiler plant', unit: 'Boiler', cap: 400, mp: 4.8, dTd: 20, H0: 150, kp: 2.2, dpSP: 60, med: 'heating water', abbr: 'LTHW',
      loads: [{ id: 'ahu', name: 'Lab AHU preheat + reheat', dem: 60, Tair: 8 }, { id: 'rad', name: 'Perimeter heating', dem: 120, Tair: 18 }, { id: 'cal', name: 'Hot water calorifier', dem: 50, Tair: 40 }],
    };
  }
  function makeFor(kind) {
    return function make() {
      const C = cfg(kind), cool = kind === 'cool';
      const I = base({ kind, C, sys: 'auto', lead: 0, sp: cool ? 6 : 70, comp: 1, dpSP: C.dpSP, lagOn: 0, lagT: 0, lagOffT: 0,
        U: [0, 1].map(() => ({ mode: 'auto', st: 'off', tmr: 0, u: 0.3, Tl: cool ? 6 : 70, fail: '', ppTrip: 0, trip: 0, stopAt: -999, starts: [], pi: PI(0.3), flameF: 0, burnT: 0, dead: 0 })),
        P: [drive(), drive()], pm: ['auto', 'auto'], ph: [70, 70], pduty: 0, piP: PI(0.6),
        acts: Object.fromEntries(C.loads.map((l) => [l.id, act(0.5, 0, 30)])), lpi: Object.fromEntries(C.loads.map((l) => [l.id, PI(0.5)])),
        kv: Object.fromEntries(C.loads.map((l) => [l.id, ((l.dem * 1.6) / (CW * C.dTd)) / sq(60)])),
        Tsup: cool ? 6 : 70, Tret: cool ? 12 : 55, Tsp: Object.fromEntries(C.loads.map((l) => [l.id, l.Tair])),
        psys: 1.5, charge: 1, drift: 0, dpFail: 0, fsFail: 0, frzFail: 0, condF: 0, refLeak: 0, leakF: 0, pzFail: 0, hlFail: 0, gasOff: 0, pwrAct: 0,
        sup: { Tout: cool ? 22 : 5, dem: Object.fromEntries(C.loads.map((l) => [l.id, l.dem])) } });
      I.Tamb = I.sup.Tout;
      for (let i = 0; i < 3000; i++) step(I, 0.1, null);
      clearHistory(I);
      return I;
    };
  }
  function clearHistory(I) { I.t = 0; I.log = []; I.flags = {}; I.since = {}; I.hist = []; I.U.forEach((u) => (u.starts = [])); }
  const spOf = (I) => (I.kind === 'cool' ? I.sp : I.comp ? clamp(80 - (I.Tamb + 5) * 1.5, 50, 80) : I.sp);

  function step(I, dt, ext) {
    I.t += dt;
    const C = I.C, cool = I.kind === 'cool', sgn = cool ? 1 : -1, U = I.U, P = I.P, D = I.acts, r0 = I.r;
    I.Tamb = ext ? ext.Tout : lag(I.Tamb, I.sup.Tout, dt, 120);
    const power = ext ? ext.power !== false : true, ppow = ext && ext.pumpPower != null ? !!ext.pumpPower : power, on = I.sys !== 'off', sp = spOf(I);
    /* ---------- secondary pumps ---------- */
    const pd = I.pduty, okp = (i) => !P[i].fail && I.pm[i] === 'auto';
    let pw = -1; if (on) { if (okp(pd)) pw = pd; else if (okp(1 - pd)) pw = 1 - pd; }
    P.forEach((p, i) => { if (p.trip && !p.fail) p.fail = 'trip'; p.run = (I.pm[i] === 'hand' && !p.fail) || i === pw ? 1 : 0; p.en = p.run && ppow && !(I.psys < 0.5 && !cool) ? 1 : 0; });
    const dpm = SIM.sensorRead(I,cool?"chiller":"boiler","index-dp",I.dpFail ? 0 : r0.dPix ?? I.dpSP);
    if (P.some((p, i) => p.en && I.pm[i] === 'auto')) piStep(I.piP, I.dpSP - dpm, 0.004, 8, dt, 0.3, 1); else { I.piP.out = 0.6; I.piP.e = 0; }
    P.forEach((p, i) => { const ref = p.en ? (I.pm[i] === 'hand' ? I.ph[i] / 100 : I.piP.out) : 0; p.spd += clamp(ref - p.spd, -dt / 8, dt / 8); if (!p.en) p.spd = Math.max(0, p.spd - dt / 5); });
    /* ---------- loads: valves and their conductance ---------- */
    const L = C.loads.map((l) => {
      const e = ext && ext.loads && ext.loads[l.id];
      const kv = e ? e.kv : I.kv[l.id] * eqpc(D[l.id].pos);
      return { l, kv, ext: e };
    });
    /* ---------- hydraulics: header dP where pump flow = load flow ---------- */
    const pumpQ = (dp) => P.reduce((a, p) => a + (p.spd > 0.02 ? sq(Math.max(C.H0 * p.spd * p.spd - dp, 0) / C.kp) : 0), 0);
    const kvT = L.reduce((a, x) => a + x.kv, 0) + 0.002;
    const dP = P.some((p) => p.spd > 0.02) ? bisect((d) => pumpQ(d) - kvT * sq(Math.max(d, 0)), 0, C.H0 * 1.05, 40) : 0;
    const flows = L.map((x) => x.kv * sq(dP)), Fs = flows.reduce((a, b) => a + b, 0);
    const dPix = Math.max(0, dP - 0.5 * flows[0] * flows[0]);
    if (on) P.forEach((p, i) => { if (p.en && dP < 5 && p.spd > 0.4) { p.proof += dt; if (p.proof > 20) p.fail = 'noflow'; } else p.proof = 0; });
    const pumpKW = P.reduce((a, p) => a + (p.spd > 0.02 ? (Fs / Math.max(1, P.filter((q) => q.spd > 0.02).length)) * (C.H0 * p.spd * p.spd) / 1000 / 0.6 : 0), 0);
    /* ---------- heat absorbed or given by each load ---------- */
    const Qload = L.map((x, k) => {
      if (x.ext) return x.ext.Q;
      const l = x.l, dem = I.sup.dem[l.id], f = flows[k];
      const cap = cool ? f * CW * 0.35 * Math.max(0, I.Tsp[l.id] - I.Tsup) : f * CW * 0.45 * Math.max(0, I.Tsup - I.Tsp[l.id]);
      return Math.min(dem, cap);
    });
    /* solo: each load's valve controller and the space it serves */
    L.forEach((x, k) => { if (x.ext) return;
      const l = x.l, dem = I.sup.dem[l.id];
      D[l.id].cmd = dem > 0.5 ? piStep(I.lpi[l.id], (dem - Qload[k]) / Math.max(dem, 1), 0.3, 20, dt, 0, 1) : 0;
      const unmet = dem - Qload[k];
      I.Tsp[l.id] = lag(I.Tsp[l.id], cool ? Math.min(l.Tair + unmet / 8, l.Tair + 10) : Math.max(l.Tair - unmet / 8, l.Tair - 12), dt, 300);
    });
    for (const k in D) actStep(D[k], dt, I.pwrAct);
    const Qtot = Qload.reduce((a, b) => a + b, 0);
    /* ---------- staging ---------- */
    const lead = I.lead, lagI = 1 - lead, avail = (i) => U[i].mode === 'auto' && !U[i].fail && !U[i].dead;
    const err = sgn * (I.Tsup - sp);
    if (on && avail(lead) && U[lead].st === 'run' && U[lead].u > 0.95 && err > 1) { I.lagT += dt; if (I.lagT > 120) I.lagOn = 1; } else I.lagT = 0;
    if (I.lagOn && U.every((u) => u.st !== 'run' || u.u < 0.4)) { I.lagOffT += dt; if (I.lagOffT > 300) { I.lagOn = 0; I.lagOffT = 0; } } else I.lagOffT = 0;
    const want = [0, 1].map((i) => (U[i].mode === 'hand' && !U[i].fail && !U[i].dead) || (on && avail(i) && (i === lead || I.lagOn || !avail(lead))));
    /* ---------- primary circuit ---------- */
    const ppRun = U.map((u, i) => want[i] && !u.ppTrip && ppow);
    const Fp = ppRun.reduce((a, b, i) => a + (b ? C.mp : 0), 0);
    const Fd = Fp - Fs;
    /* return water mixes: loads return, plus decoupler supply-to-return if primary exceeds secondary */
    const Tin = Fp > 0 ? (Fd >= 0 ? (Fs * I.Tret + Fd * (r0.Tlm ?? sp)) / Fp : I.Tret) + ((cool ? 0.4 : 0.15) * ((cool ? Math.max(20, I.Tamb) : 15) - I.Tret)) / (CW * Fp) : I.Tret; /* pump heat and pipe gains (cooling) or losses (heating) */
    /* ---------- each unit ---------- */
    const Tlm_num = []; let Qprod = 0, gas = 0, elec = 0;
    U.forEach((u, i) => {
      const flow = ppRun[i] ? C.mp : 0;
      if (u.dead) { u.st = 'dead'; }
      if (!want[i] && u.st !== 'dead') { if (u.st === 'run') u.stopAt = I.t; u.st = 'off'; u.tmr = 0; }
      if (!power && !u.dead) { if (u.st === 'run' || u.st === 'cyc') u.stopAt = I.t; u.st = 'off'; u.tmr = 0; }
      if (want[i] && u.st === 'off' && power) { u.st = 'start'; u.tmr = 0; }
      if (u.st === 'start') {
        u.tmr += dt;
        if (!flow && !I.fsFail && u.tmr > 15) { u.fail = 'flow'; logMsg(I, C.unit + ' ' + (i + 1) + ' failed to start: no water flow (flow switch)'); u.st = 'off'; }
        const ready = cool ? I.t - u.stopAt > 180 && u.tmr > 15 : u.tmr > 30;
        if (ready && !u.fail) {
          if (!cool && (u.flameF || I.gasOff)) { u.fail = 'flame'; logMsg(I, 'Boiler ' + (i + 1) + ' lockout: flame failure' + (I.gasOff ? ' (no gas)' : '')); u.st = 'off'; }
          else if (!cool && I.psys < 0.8) { u.fail = 'lp'; u.st = 'off'; }
          else { u.st = 'run'; u.starts.push(I.t); u.pi.out = 0.3; }
        }
      }
      if (u.st === 'cyc') { if ((cool ? Tin > sp + 1 : Tin < sp - 2) && I.t - u.stopAt > (cool ? 180 : 600)) u.st = 'start', (u.tmr = 0); }
      if (u.st === 'run' && !cool && (u.flameF || I.gasOff)) { u.fail = 'flame'; u.st = 'off'; u.stopAt = I.t; logMsg(I, 'Boiler ' + (i + 1) + ' lockout: flame lost while firing' + (I.gasOff ? ' (gas supply failed)' : '')); }
      if (u.st === 'run' && !flow && !I.fsFail) { u.fail = 'flow'; u.st = 'off'; u.stopAt = I.t; logMsg(I, C.unit + ' ' + (i + 1) + ' tripped: lost water flow'); }
      let Q = 0;
      if (u.st === 'run' && power) {
        const Tm = SIM.sensorRead(I,cool?"chiller":"boiler","outlet-"+i,I.drift ? (cool ? 15 : 20) : u.Tl);
        u.u = u.mode === 'hand' ? clamp((u.hu ?? 100) / 100, 0.15, 1) : piStep(u.pi, sgn * (Tm - sp), 0.15, 60, dt, cool ? 0.15 : 0.2, 1);
        let capMax = I.C.cap;
        if (cool) capMax = clamp(I.C.cap * (1 - 0.015 * (I.Tamb - 25)), 0.4 * I.C.cap, 1.15 * I.C.cap) * I.charge;
        Q = u.u * capMax;
        if (flow > 0) u.Tl = lag(u.Tl, Tin - sgn * Q / (CW * flow), dt, 20);
        else u.Tl = lag(u.Tl, cool ? -15 : 140, dt, 60); /* running with no flow: the water inside freezes or boils */
        if (cool) {
          const Pc = 16 + I.Tamb * 0.7 + u.u * 10 * (I.condF ? 2.5 : 1);
          if (Pc > 52) { u.fail = 'hp'; u.st = 'off'; u.stopAt = I.t; logMsg(I, 'Chiller ' + (i + 1) + ' high-pressure trip (condenser ' + Math.round(Pc) + ' bar)'); }
          if (I.charge < 0.45 && u.st === 'run') { u.fail = 'lp'; u.st = 'off'; u.stopAt = I.t; logMsg(I, 'Chiller ' + (i + 1) + ' low-pressure trip: refrigerant charge lost'); }
          if (u.Tl < 2 && !I.frzFail && u.st === 'run') { u.fail = 'frz'; u.st = 'off'; u.stopAt = I.t; logMsg(I, 'Chiller ' + (i + 1) + ' freeze protection trip: leaving water ' + f1(u.Tl) + ' °C'); }
          if (u.Tl < -0.5) { u.burnT += dt; if (u.burnT > 30 && !u.dead) { u.dead = 1; u.fail = 'burst'; logMsg(I, 'CHILLER ' + (i + 1) + ' EVAPORATOR FROZE AND BURST: water and refrigerant mixed, chiller destroyed'); } } else u.burnT = 0;
          if (u.mode !== 'hand' && u.u <= 0.16 && u.Tl < sp - 1.5 && u.st === 'run') { u.st = 'cyc'; u.stopAt = I.t; }
          const cop = clamp(5.2 - 0.07 * (I.Tamb - 20) - (u.u < 0.3 ? 0.8 : 0), 1.8, 6); elec += Q / cop;
        } else {
          if (u.Tl > 95 && !I.hlFail && u.st === 'run') { u.fail = 'hl'; u.st = 'off'; logMsg(I, 'Boiler ' + (i + 1) + ' high-limit thermostat lockout at ' + Math.round(u.Tl) + ' °C'); }
          if (u.Tl > 105) logOnce(I, 'ket' + i, 'Boiler ' + (i + 1) + ' KETTLING: water flashing to steam inside the heat exchanger (banging noises)');
          if (u.Tl > 110) { logOnce(I, 'sv' + i, 'Boiler ' + (i + 1) + ' SAFETY VALVE LIFTED: scalding water and steam discharging in the plant room'); I.psys = Math.max(0.3, I.psys - 0.02 * dt); }
          if (u.Tl > 118) { u.burnT += dt; if (u.burnT > 20 && !u.dead) { u.dead = 1; u.fail = 'burst'; logMsg(I, 'BOILER ' + (i + 1) + ' HEAT EXCHANGER CRACKED from overheating: boiler destroyed'); } }
          if (I.psys < 0.8 && u.st === 'run') { u.fail = 'lp'; u.st = 'off'; logMsg(I, 'Boiler ' + (i + 1) + ' low water pressure lockout'); }
          if (u.mode !== 'hand' && u.u <= 0.21 && u.Tl > sp + 5 && u.st === 'run') { u.st = 'cyc'; u.stopAt = I.t; }
          const eff = I.Tret < 55 ? 0.95 : 0.87; gas += Q / eff;
        }
      } else if (flow > 0) u.Tl = lag(u.Tl, Tin, dt, 20);
      else u.Tl = lag(u.Tl, cool ? 18 : 25, dt, 600);
      if (u.trip && !u.fail) { u.fail = 'trip'; u.st = 'off'; u.stopAt = I.t; }
      if (u.fail && u.st !== 'dead') u.st = 'off';
      u.starts = u.starts.filter((s) => I.t - s < 3600);
      u.Q = Q; Qprod += Q;
      if (flow > 0) Tlm_num.push([flow, u.Tl]);
    });
    const Tlm = Fp > 0 ? Tlm_num.reduce((a, [f, T]) => a + f * T, 0) / Fp : I.Tsup;
    /* ---------- secondary temperatures ---------- */
    const unassisted = Fp > 0 ? (Fd >= 0 ? Tlm : (Fp * Tlm + -Fd * I.Tret) / Math.max(Fs, 0.01)) : I.Tret;
    const assist = ext && ext.assist && Fs>0.05 ? Math.min(ext.assist, Math.max(0,Qtot), Math.max(0,sgn*(unassisted-sp)*CW*Fs)) : 0;
    const TsupT=unassisted-sgn*assist/(CW*Math.max(Fs,.05));
    I.Tsup = lag(I.Tsup, Fs > 0.05 || Fp > 0 ? TsupT : I.Tsup, dt, 30);
    const TretT = Fs > 0.05 ? I.Tsup + (sgn * Qtot) / (CW * Fs) : cool ? I.Tret + (Qtot > 0 ? 0 : 0) : I.Tret;
    I.Tret = Fs > 0.05 ? lag(I.Tret, TretT, dt, 60) : lag(I.Tret, cool ? 22 : 30, dt, 900);
    if (Fs <= 0.05 && Fp <= 0) I.Tsup = lag(I.Tsup, cool ? 22 : 30, dt, 900);
    if (!cool) { I.Tsup = Math.max(I.Tsup, 1); I.Tret = Math.max(I.Tret, 1); } /* indoor pipework: the water does not go below freezing in the mains */
    /* ---------- system pressure (sealed LTHW system) ---------- */
    if (!cool) {
      const leak = (I.leakF ? 0.3 : 0) + (ext && ext.leak ? ext.leak : 0);
      I.psys -= leak * 0.004 * dt;
      if (!I.pzFail && I.psys < 1.3) I.pzOn = 1; if (I.psys > 1.6 || I.pzFail) I.pzOn = 0;
      if (I.pzOn) I.psys += 0.5 * 0.004 * dt;
      I.psys = clamp(I.psys, 0, 3);
    } else if (I.refLeak) I.charge = Math.max(0, I.charge - dt * 0.0012);
    if (U.some((u) => u.starts.length > 6)) logOnce(I, 'sc', C.unit + ' short-cycling: more than 6 starts in an hour');
    if (cool && I.Tsup > 12) logOnce(I, 'warm', 'Chilled water above 12 °C: cooling loads can no longer be met');
    if (!cool && I.Tsup < 40) logOnce(I, 'coldw', 'Heating water below 40 °C: heating loads can no longer be met');
    I.r = { assist, Tsup: I.Tsup, Tret: I.Tret, Tlm, Tin, flows, Fs, Fp, Fd, dP, dPix, Qload, Qtot, Qprod, sp, pumpKW, elec, gas, power, flowsById: Object.fromEntries(C.loads.map((l, k) => [l.id, flows[k]])) };
  }
  function repair(I) {
    I.U.forEach((u) => Object.assign(u, { fail: '', trip: 0, ppTrip: 0, dead: 0, burnT: 0, flameF: 0, st: 'off' }));
    I.P.forEach((p) => { p.trip = 0; p.fail = ''; p.proof = 0; });
    Object.assign(I, { psys: 1.5, charge: 1, drift: 0, dpFail: 0, fsFail: 0, frzFail: 0, condF: 0, refLeak: 0, leakF: 0, pzFail: 0, hlFail: 0, gasOff: 0, pwrAct: 0, flags: {} }); I.jobs = [];
    for (const k in I.acts) I.acts[k].stuck = 0;
  }

  /* ================= view ================= */
  const tcol = (T, cool) => (cool ? `hsl(${Math.round(clamp(215 - (T - 4) * 18, 0, 215))},80%,48%)` : `hsl(${Math.round(clamp((80 - T) * 4, 0, 215))},80%,48%)`);
  const ust = (I, u, i) => (u.dead ? 'DESTROYED' : u.fail ? { flow: 'FAILED: no flow', hp: 'TRIPPED: high pressure', lp: I.kind === 'cool' ? 'TRIPPED: low pressure' : 'LOCKOUT: low water pressure', frz: 'TRIPPED: freeze protection', trip: 'TRIPPED', flame: 'LOCKOUT: flame failure', hl: 'LOCKOUT: high limit' }[u.fail] || 'FAILED' : u.mode === 'off' ? 'Off' : u.st === 'run' ? 'Running ' + pc(u.u) : u.st === 'start' ? (I.kind === 'cool' ? 'Starting (anti-cycle timer)' : 'Starting: purge and ignition') : u.st === 'cyc' ? 'Cycled off (low load)' : i === I.lead ? 'Lead, off' : 'Lag, ready');
  const pst = (I, i) => { const p = I.P[i]; return p.fail ? (p.fail === 'trip' ? 'TRIPPED' : 'FAILED: no flow') : !I.r.power && p.run ? 'NO POWER' : p.en ? 'Running ' + pc(p.spd) : I.pm[i] === 'off' ? 'Off' : 'Standby'; };
  function svg(I) {
    const C = I.C, cool = I.kind === 'cool', n = C.loads.length, ly = (k) => 70 + k * (n === 4 ? 118 : 150);
    const unitSvg = (i) => { const y = 90 + i * 210; return `<g data-tip="u${i}"><rect x="40" y="${y}" width="190" height="120" rx="8" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="135" y="${y + 24}" text-anchor="middle">${C.unit} ${i + 1}</text>${cool ? [0, 1, 2].map((k) => `<circle cx="${80 + k * 55}" cy="${y + 60}" r="20" fill="none" stroke="var(--ink)" stroke-width="2"/><g class="cf${i} spin"><line x1="${80 + k * 55 - 16}" y1="${y + 60}" x2="${80 + k * 55 + 16}" y2="${y + 60}" stroke="var(--ink)" stroke-width="3"/><line x1="${80 + k * 55}" y1="${y + 44}" x2="${80 + k * 55}" y2="${y + 76}" stroke="var(--ink)" stroke-width="3"/></g>`).join('') : `<g id="fl${i}" class="flk"><path d="M115 ${y + 96} Q110 ${y + 70} 125 ${y + 50} Q128 ${y + 72} 138 ${y + 62} Q146 ${y + 40} 152 ${y + 34} Q160 ${y + 70} 158 ${y + 96}Z" fill="#ff7a1a"/></g>`}<text id="us${i}" x="135" y="${y + 106}" text-anchor="middle" class="s"></text><rect id="ux${i}" x="40" y="${y}" width="190" height="120" rx="8" fill="var(--red)" opacity="0"/></g>
      <g data-tip="pp${i}"><circle cx="270" cy="${y + 90}" r="14" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><path d="M262 ${y + 90} L276 ${y + 82} L276 ${y + 98}Z" fill="var(--ink)"/><text x="248" y="${y + 116}" text-anchor="end" class="m s">P${i + 1}</text></g>
      <text data-tip="u${i}" id="ut${i}" x="135" y="${y - 8}" text-anchor="middle" class="s"></text>`; };
    return `<svg viewBox="0 0 1000 560" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${C.name}: two ${C.unit.toLowerCase()}s with primary pumps, headers with a decoupler, two secondary pumps on index pressure control, and the loads with their control valves">
 <g data-tip="wx"><text x="40" y="34">Outside <tspan id="wxt"></tspan></text><text id="sptx" x="40" y="58" class="m s"></text></g>
 ${unitSvg(0)}${unitSvg(1)}
 <path id="phdr" data-tip="hdr" d="M230 120 H360 M230 330 H360 M360 110 V340" stroke="#999" stroke-width="8" fill="none"/>
 <path id="rhdr" data-tip="hdr" d="M290 180 V520 H360 M290 180 H230 M290 390 H230" stroke="#999" stroke-width="8" fill="none"/>
 <g data-tip="dec"><path id="decp" d="M360 340 V520" stroke="#bbb" stroke-width="8" fill="none"/><path id="deca" d="M360 400 l-9 16 h18Z" fill="var(--ink)"/><text x="372" y="440" class="s">decoupler</text><text id="dect" x="372" y="460" class="s"></text></g>
 ${[0, 1].map((i) => `<g data-tip="sp${i}"><circle cx="${430 + i * 70}" cy="${150 + i * 0}" r="18" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><g class="spin" id="spi${i}"><path d="M${420 + i * 70} 150 h20 M${430 + i * 70} 140 v20" stroke="var(--ink)" stroke-width="3"/></g><text x="${430 + i * 70}" y="194" text-anchor="middle" class="s">pump ${i + 1}</text><text id="spt${i}" x="${430 + i * 70}" y="212" text-anchor="middle" class="m s"></text></g>`).join('')}
 <path id="smain" data-tip="main" d="M360 150 H412 M448 150 H482 M518 150 H600 V${ly(n - 1) + 30}" stroke="#999" stroke-width="8" fill="none"/>
 <path id="rmain" data-tip="main" d="M640 ${ly(0) + 50} V520 H360" stroke="#999" stroke-width="8" fill="none"/>
 <text data-tip="main" id="fst" x="412" y="250" class="s"></text><text data-tip="main" id="rtt" x="420" y="510" class="s"></text>
 ${C.loads.map((l, k) => `<g data-tip="l${k}"><path d="M600 ${ly(k) + 30} H700 M760 ${ly(k) + 50} H640" stroke="#999" stroke-width="5" fill="none" class="lp${k}"/><rect x="660" y="${ly(k) + 20}" width="28" height="18" fill="var(--bg)" stroke="var(--ink)"/><path d="M660 ${ly(k) + 20} L688 ${ly(k) + 38} M660 ${ly(k) + 38} L688 ${ly(k) + 20}" stroke="var(--ink)" stroke-width="2"/><rect x="700" y="${ly(k)}" width="270" height="${n === 4 ? 96 : 110}" rx="6" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="712" y="${ly(k) + 24}">${l.name}</text><text id="lt${k}" x="712" y="${ly(k) + 48}" class="s"></text><text id="lu${k}" x="712" y="${ly(k) + 68}" class="s"></text><text id="lv${k}" x="674" y="${ly(k) + 14}" text-anchor="middle" class="s"></text></g>`).join('')}
 <g data-tip="dps"><circle cx="620" cy="${ly(0) + 40}" r="9" fill="var(--cob)"/><text x="620" y="${ly(0) - 2}" text-anchor="middle" class="m s">index dP</text><text id="dpt" x="560" y="${ly(0) + 60}" text-anchor="end" class="s"></text></g>
 ${cool ? '' : `<g data-tip="pz"><rect x="150" y="470" width="90" height="56" rx="6" fill="var(--zone)" stroke="var(--ink)"/><text x="195" y="492" text-anchor="middle" class="s">pressurisation</text><text id="pzt" x="195" y="514" text-anchor="middle" class="s"></text><path d="M240 500 H290" stroke="#999" stroke-width="4"/></g><g id="sv" data-tip="u0"></g>`}
 <g class="hl" pointer-events="none"></g>
</svg>`;
  }
  function draw(I, q) {
    const r = I.r, C = I.C, cool = I.kind === 'cool', tc = (T) => tcol(T, cool);
    q('wxt').textContent = f1(I.Tamb) + ' °C'; q('sptx').textContent = (cool ? 'CHW setpoint ' : 'Flow setpoint ') + f1(r.sp) + ' °C' + (!cool && I.comp ? ' (weather compensated)' : '');
    I.U.forEach((u, i) => {
      q('us' + i).textContent = ust(I, u, i); q('us' + i).style.fill = u.fail || u.dead ? 'var(--red)' : 'var(--ink)';
      q('ut' + i).textContent = 'leaving ' + f1(u.Tl) + ' °C';
      q('ux' + i).setAttribute('opacity', u.dead ? 0.35 : u.fail ? 0.15 : 0);
      if (cool) svgQ(q, '.cf' + i).forEach((g) => { g.style.animationPlayState = u.st === 'run' ? 'running' : 'paused'; g.style.animationDuration = (1.2 - u.u * 0.8).toFixed(2) + 's'; });
      else q('fl' + i).style.display = u.st === 'run' ? '' : 'none';
    });
    q('phdr').setAttribute('stroke', tc(r.Tlm)); q('rhdr').setAttribute('stroke', tc(r.Tin)); q('smain').setAttribute('stroke', tc(r.Tsup)); q('rmain').setAttribute('stroke', tc(r.Tret));
    q('decp').setAttribute('stroke', Math.abs(r.Fd) < 0.2 ? '#bbb' : r.Fd > 0 ? tc(r.Tlm) : tc(r.Tret));
    q('deca').setAttribute('transform', r.Fd >= 0 ? '' : 'rotate(180 360 408)'); q('deca').style.display = Math.abs(r.Fd) < 0.2 ? 'none' : '';
    q('dect').textContent = f1(Math.abs(r.Fd)) + ' kg/s ' + (r.Fd < -0.2 ? 'BACKWARDS' : r.Fd > 0.2 ? 'down' : ''); q('dect').style.fill = r.Fd < -0.2 ? 'var(--red)' : 'var(--ink)';
    [0, 1].forEach((i) => { const s = q('spi' + i); s.style.animationPlayState = I.P[i].spd > 0.02 ? 'running' : 'paused'; q('spt' + i).textContent = pst(I, i); q('spt' + i).style.fill = I.P[i].fail ? 'var(--red)' : 'var(--mut)'; });
    q('fst').textContent = 'Flow ' + f1(r.Tsup) + ' °C · ' + f1(r.Fs) + ' kg/s'; q('rtt').textContent = 'Return ' + f1(r.Tret) + ' °C';
    C.loads.forEach((l, k) => {
      const dem = r.Qload[k], ext = !!I.site;
      q('lv' + k).textContent = ext ? '' : pc(I.acts[l.id].pos);
      q('lt' + k).textContent = f1(r.flows[k]) + ' kg/s · ' + f1(r.Qload[k]) + ' kW';
      if (!ext) { const d = I.sup.dem[l.id], ok = d < 1 || r.Qload[k] >= d * 0.95; q('lu' + k).textContent = (ok ? 'Satisfied' : 'SHORT ' + f1(d - r.Qload[k]) + ' kW') + ' · space ' + f1(I.Tsp[l.id]) + ' °C'; q('lu' + k).style.fill = ok ? 'var(--grn)' : 'var(--red)'; }
      else q('lu' + k).textContent = '';
      svgQ(q, '.lp' + k).forEach((p) => p.setAttribute('stroke', r.flows[k] > 0.05 ? tc(r.Tsup) : '#bbb'));
    });
    q('dpt').textContent = Math.round(I.dpFail ? 0 : r.dPix) + ' kPa (SP ' + I.dpSP + ')' + (I.dpFail ? ' · SENSOR FAILED' : '');
    if (!cool) { q('pzt').textContent = f1(I.psys) + ' bar' + (I.pzFail ? ' · FAILED' : I.pzOn ? ' · topping up' : ''); q('pzt').style.fill = I.psys < 1 ? 'var(--red)' : 'var(--ink)';
      q('sv').innerHTML = I.U.some((u) => u.Tl > 110) ? '<g><circle cx="200" cy="70" r="14" fill="#ccc"/><circle cx="220" cy="56" r="18" fill="#ddd"/><text x="250" y="60" style="fill:var(--red)" class="s">SAFETY VALVE LIFTING</text></g>' : ''; }
  }
  const svgQ = (q, sel) => [...q('smain').ownerSVGElement.querySelectorAll(sel)];
  function tips(I) {
    const r = I.r, C = I.C, cool = I.kind === 'cool', T = {};
    [0, 1].forEach((i) => {
      const u = I.U[i];
      T['u' + i] = [C.unit + ' ' + (i + 1), cool ? 'An air-cooled chiller: compressors move heat from the water to the outside air through condenser fans. Hot weather cuts its capacity and raises condenser pressure. It must not run without water flow, or the water inside can freeze.' : 'A gas-fired condensing boiler. It modulates its burner to hold the flow temperature. A flame failure locks it out, and a high-limit thermostat locks it out above 95 °C. It condenses (and is more efficient) when the return water is below about 55 °C.', () => ust(I, u, i) + ' · output ' + f1(u.Q || 0) + ' kW · leaving ' + f1(u.Tl) + ' °C · starts this hour ' + u.starts.length];
      T['pp' + i] = ['Primary pump ' + (i + 1), 'A constant-speed pump that pushes water through ' + C.unit.toLowerCase() + ' ' + (i + 1) + '. Its flow switch must prove flow before the ' + C.unit.toLowerCase() + ' is allowed to start.', () => (I.U[i].ppTrip ? 'TRIPPED' : r.Fp > 0 && I.U[i].st !== 'off' ? 'Running ' + C.mp + ' kg/s' : 'Off')];
      T['sp' + i] = ['Secondary pump ' + (i + 1), 'A variable-speed pump that sends water out to the loads. Its speed holds the differential pressure at the index (furthest) circuit, so every valve has enough pressure to get its flow.', () => pst(I, i)];
    });
    T.hdr = ['Primary headers', 'The ' + C.unit.toLowerCase() + 's feed a common flow header and take water from a common return header.', () => 'Mixed leaving ' + f1(r.Tlm) + ' °C · return to units ' + f1(r.Tin) + ' °C'];
    T.dec = ['Decoupler (common pipe)', 'Joins the primary and secondary circuits so their flows can differ. Normally extra primary water flows down it, from supply to return. If the secondary pumps pull more than the primary pumps give, it flows BACKWARDS: return water mixes into the supply and the supply temperature drifts off setpoint.', () => f1(r.Fd) + ' kg/s (' + (r.Fd < 0 ? 'backwards' : 'normal') + ')'];
    T.main = ['Flow and return mains', 'Water out to the loads and back. The temperature difference shows how hard the loads are working.', () => 'Flow ' + f1(r.Tsup) + ' °C · return ' + f1(r.Tret) + ' °C · ' + f1(r.Fs) + ' kg/s · load ' + f1(r.Qtot) + ' kW'];
    T.dps = ['Index dP sensor', 'Measures the differential pressure across the index (hardest-to-reach) circuit. The secondary pumps speed up or slow down to hold it at the setpoint. If it fails and reads 0, the pumps race to full speed.', () => Math.round(r.dPix) + ' kPa' + (I.dpFail ? ' (sensor reads 0)' : '')];
    T.wx = ['Outside temperature', cool ? 'Air-cooled chillers reject heat to the outside air: the hotter it is, the less they can cool, and the higher their condenser pressure.' : 'With weather compensation, the boiler flow temperature rises as it gets colder outside.', () => f1(I.Tamb) + ' °C · setpoint ' + f1(r.sp) + ' °C'];
    T.pz = ['Pressurisation unit and system pressure', 'The heating system is sealed and kept at about 1.5 bar. A pressurisation unit tops up lost water. If a leak beats it, pressure falls, and below 0.8 bar the boilers lock out to protect themselves.', () => f1(I.psys) + ' bar' + (I.pzFail ? ' · unit FAILED' : '')];
    C.loads.forEach((l, k) => { T['l' + k] = [l.name, 'A load on the ' + C.med + ' circuit. Its control valve opens to get the flow it needs. In the connected site, this is the real unit.', () => f1(r.flows[k]) + ' kg/s · ' + f1(r.Qload[k]) + ' kW' + (I.site ? '' : ' · demand ' + I.sup.dem[l.id] + ' kW · valve ' + pc(I.acts[l.id].pos))]; });
    return T;
  }
  function gauges(I) {
    const r = I.r, cool = I.kind === 'cool', C = I.C, lv = (x, w, d) => (x >= d ? 2 : x >= w ? 1 : 0);
    const unmet = I.site ? 0 : C.loads.reduce((a, l, k) => a + Math.max(0, I.sup.dem[l.id] - r.Qload[k]), 0);
    const G = [
      ['gT', cool ? 'CHW flow' : 'LTHW flow', f1(r.Tsup) + ' °C', cool ? clamp((r.Tsup - 4) / 12, 0, 1) : clamp(r.Tsup / 90, 0, 1), cool ? lv(r.Tsup, 9, 12) : r.Tsup > 95 ? 2 : r.Tsup < 40 ? 2 : r.Tsup < r.sp - 10 ? 1 : 0, 'Flow temperature to the loads', 'Setpoint ' + f1(r.sp) + ' °C.'],
      ['gR', 'Return', f1(r.Tret) + ' °C', cool ? clamp((r.Tret - 4) / 16, 0, 1) : clamp(r.Tret / 90, 0, 1), 0, 'Return temperature', 'Water coming back from the loads.'],
      ['gU0', C.unit + ' 1', I.U[0].dead ? 'DEAD' : I.U[0].fail ? 'FAULT' : pc(I.U[0].st === 'run' ? I.U[0].u : 0), I.U[0].st === 'run' ? I.U[0].u : 0, I.U[0].fail || I.U[0].dead ? 2 : 0, C.unit + ' 1 load', 'How hard it is working.'],
      ['gU1', C.unit + ' 2', I.U[1].dead ? 'DEAD' : I.U[1].fail ? 'FAULT' : pc(I.U[1].st === 'run' ? I.U[1].u : 0), I.U[1].st === 'run' ? I.U[1].u : 0, I.U[1].fail || I.U[1].dead ? 2 : 0, C.unit + ' 2 load', 'How hard it is working.'],
      ['gD', 'Index dP', Math.round(r.dPix) + ' kPa', r.dPix / 120, r.dPix < I.dpSP * 0.5 ? 2 : r.dPix < I.dpSP * 0.8 ? 1 : 0, 'Index differential pressure', 'Setpoint ' + I.dpSP + ' kPa.'],
      ['gF', 'Decoupler', f1(r.Fd) + ' kg/s', clamp(Math.abs(r.Fd) / 20, 0, 1), r.Fd < -2 ? 2 : r.Fd < -0.2 ? 1 : 0, 'Decoupler flow', 'Positive is normal. Negative means return water is mixing into the supply.'],
    ];
    if (!I.site) G.push(['gUn', 'Unmet load', f1(unmet) + ' kW', unmet / 200, unmet > 50 ? 2 : unmet > 5 ? 1 : 0, 'Load the plant cannot meet', 'Sum of every load short of what it asked for.']);
    if (!cool) G.push(['gP', 'System', f1(I.psys) + ' bar', I.psys / 2.5, I.psys < 0.8 ? 2 : I.psys < 1.1 ? 1 : 0, 'System pressure', 'Normally about 1.5 bar. Below 0.8 bar, the boilers lock out.']);
    else G.push(['gE', 'Electricity', f1(r.elec + r.pumpKW) + ' kW', (r.elec + r.pumpKW) / 400, 0, 'Plant electrical power', 'Chillers plus pumps.']);
    return G;
  }
  function points(I) {
    const r = I.r, C = I.C, P = [['Plant', I.sys === 'off' ? 'Off' : 'Enabled'], ['Lead', C.unit + ' ' + (I.lead + 1)], ['Setpoint', f1(r.sp) + ' °C'], ['Flow temperature', f1(r.Tsup) + ' °C'], ['Return temperature', f1(r.Tret) + ' °C'], [C.unit + ' 1', ust(I, I.U[0], 0)], [C.unit + ' 1 leaving', f1(I.U[0].Tl) + ' °C'], [C.unit + ' 2', ust(I, I.U[1], 1)], [C.unit + ' 2 leaving', f1(I.U[1].Tl) + ' °C'], ['Primary flow', f1(r.Fp) + ' kg/s'], ['Secondary flow', f1(r.Fs) + ' kg/s'], ['Decoupler', f1(r.Fd) + ' kg/s'], ['Pump 1', pst(I, 0)], ['Pump 2', pst(I, 1)], ['Index dP', Math.round(r.dPix) + ' kPa'], ['dP setpoint', I.dpSP + ' kPa'], ['Total load', f1(r.Qtot) + ' kW'], ['Plant output', f1(r.Qprod) + ' kW']];
    if (I.kind === 'cool') P.push(['Chiller power', f1(r.elec) + ' kW'], ['Refrigerant charge', pc(I.charge)]); else P.push(['Gas input', f1(r.gas) + ' kW'], ['System pressure', f1(I.psys) + ' bar']);
    C.loads.forEach((l, k) => P.push([l.name, f1(r.flows[k]) + ' kg/s, ' + f1(r.Qload[k]) + ' kW']));
    return P;
  }
  function alarms(I) {
    const r = I.r, C = I.C, cool = I.kind === 'cool', L = [];
    L.push(['off', I.sys === 'off', 0, 'H', C.name + ' switched off', ['u0', 'u1'], 'Plant enable.', ['Was it switched off under a permit?'], ['If not, enable it. The loads have no ' + C.med + '.']]);
    L.push(['pwr', !r.power, 0, 'U', C.name + ' has no power', ['u0', 'u1'], 'Plant electrical supply.', [cool ? 'Mains failure? Chillers are usually not on the generator.' : 'Mains failure? Is the boiler plant on the generator?'], ['It restarts when power returns: ' + (cool ? 'chillers wait for their anti-cycle timers.' : 'check it does.')]]);
    I.U.forEach((u, i) => {
      const n = i + 1, z = ['u' + i];
      const txt = { flow: ['No water flow', ['Is primary pump ' + n + ' running? Valves open? Flow switch healthy?'], ['Restore flow, then reset.']], hp: ['High-pressure trip', ['Very hot weather? Condenser fans running? Coils dirty?'], ['Check the condenser fans and coils. Reset once it cools. Expect repeats in a heatwave.']], lp: cool ? ['Low-pressure trip: refrigerant lost', ['Oil stains or hissing (leak)? Ice on pipework?'], ['Call the refrigeration engineer. F-gas rules apply: leaks must be found and fixed.']] : ['Low water pressure lockout', ['System pressure? Any leaks? Is the pressurisation unit working?'], ['Find the leak and restore the pressure, then reset.']], frz: ['Freeze protection trip', ['Leaving water below 2 °C. Is the setpoint too low? Sensor reading high? Low flow?'], ['Find the cause before resetting: an evaporator that freezes can burst.']], trip: ['General trip', ['Read the fault on the ' + C.unit.toLowerCase() + ' panel.'], ['Reset once, if the cause is clear. Otherwise call the service engineer.']], flame: ['Flame failure lockout', ['Is gas available? Gas valve open? Ignition fault?'], ['Reset once. If it locks out again, call the gas engineer (Gas Safe).']], hl: ['High-limit lockout (overheat)', ['Why did it overheat: low flow, a sensor reading wrong, a stuck valve?'], ['Let it cool. Fix the cause before resetting.']], burst: ['DESTROYED', ['Isolate it electrically and hydraulically. Is anyone hurt? Any refrigerant or water released?'], ['It must be repaired or replaced. Run on the other unit.']] }[u.fail];
      if (txt) L.push(['f' + i + u.fail, true, 0, 'U', C.unit + ' ' + n + ': ' + txt[0], z, C.unit + ' ' + n + '.', txt[1], txt[2]]);
      if (u.starts.length > 6) L.push(['sc' + i, true, 0, 'H', C.unit + ' ' + n + ' short-cycling', z, u.starts.length + ' starts in the last hour.', ['Load much smaller than the ' + C.unit.toLowerCase() + ' minimum? Setpoint band too tight?'], ['Frequent starts wear compressors and burners. Raise the alarm with your supervisor.']]);
    });
    if (I.U.every((u) => u.fail || u.dead || u.mode === 'off') && I.sys !== 'off') L.push(['nou', true, 0, 'U', 'No ' + C.unit.toLowerCase() + ' available', ['u0', 'u1'], 'Both ' + C.unit.toLowerCase() + 's.', ['Why is each one unavailable?'], ['Get one running. ' + (cool ? 'Critical cooling (server room, process) is at risk.' : 'In winter, the AHUs will frost trip and the building will cool down.')]]);
    I.P.forEach((p, i) => { if (p.fail) L.push(['p' + i, true, 0, 'U', 'Secondary pump ' + (i + 1) + (p.fail === 'trip' ? ' tripped' : ' failed: no flow'), ['sp' + i], 'Secondary pump ' + (i + 1) + '.', ['Has the standby pump taken over? Motor, isolator, VSD fault code?'], ['Reset once if the cause is clear. Otherwise raise a job.']]); });
    if (r.Fs < 0.5 && I.sys !== 'off') L.push(['nof', true, 20, 'U', 'No ' + C.med + ' flowing to the loads', ['sp0', 'sp1'], 'Secondary circuit.', ['Are both secondary pumps failed or off? Valves all shut?'], ['Get a pump running.']]);
    if (cool) {
      L.push(['hot', r.Tsup > 9, 120, r.Tsup > 12 ? 'U' : 'H', 'Chilled water too warm: ' + f1(r.Tsup) + ' °C', ['main'], 'CHW flow to the loads.', ['Are the chillers running and loaded? Hot weather derating? Decoupler flowing backwards?'], ['Bring on more cooling. Warn the server room and process cooling users.']]);
      L.push(['cold', r.Tsup < 3 && r.Fs > 1, 30, 'H', 'Chilled water unusually cold: ' + f1(r.Tsup) + ' °C', ['main'], 'CHW flow.', ['Setpoint too low? Leaving temperature sensor reading high?'], ['Freeze risk: check the sensors and setpoint.']]);
      if (I.charge < 0.8) L.push(['ref', true, 0, 'H', 'Refrigerant charge low: capacity falling', ['u0', 'u1'], 'Chiller refrigerant circuit.', ['Leak detector alarms? Oil stains?'], ['Call the refrigeration engineer before it trips on low pressure.']]);
    } else {
      L.push(['coldw', r.Tsup < r.sp - 10, 180, r.Tsup < 40 ? 'U' : 'H', 'Heating water too cool: ' + f1(r.Tsup) + ' °C', ['main'], 'LTHW flow to the loads.', ['Are the boilers firing? Lockouts? Gas supply?'], ['Restore the boilers. In winter, watch the AHU frost stats.']]);
      L.push(['psl', I.psys < 1.1, 0, I.psys < 0.8 ? 'U' : 'H', 'System pressure low: ' + f1(I.psys) + ' bar', ['pz'], 'Sealed heating system.', ['Any leaks: radiators, coils, valves, the AHU coil? Is the pressurisation unit running?'], ['Find and isolate the leak. Restore the pressure, then reset the boilers.']]);
      if (I.U.some((u) => u.Tl > 105)) L.push(['ket', true, 0, 'U', 'Boiler overheating: kettling and steam', ['u0', 'u1'], 'Boiler heat exchanger. Water is boiling inside.', ['Is the high-limit thermostat failed? Flow lost? Sensor reading low?'], ['Isolate the gas now and keep people away: risk of scalding.', 'Call the gas engineer.']]);
    }
    if (r.Fd < -1) L.push(['dec', true, 60, 'H', 'Decoupler flowing backwards', ['dec'], 'Secondary flow ' + f1(r.Fs) + ' kg/s is more than the primary ' + f1(r.Fp) + ' kg/s.', ['Is the lag ' + C.unit.toLowerCase() + ' needed? Valves wide open? Low ΔT from the loads?'], ['Bring on another ' + C.unit.toLowerCase() + ' or reduce the secondary flow.']]);
    if (r.dPix < I.dpSP * 0.6 && r.Fs > 0.5) L.push(['dp', true, 60, 'H', 'Index pressure low', ['dps'], 'Index dP ' + Math.round(r.dPix) + ' kPa.', ['Pumps at full speed? A pump failed?'], ['The furthest load may be starved of flow.']]);
    if (I.dpFail) L.push(['dpf', r.Fs > 0.5 && I.P.some((p) => p.spd > 0.95), 60, 'H', 'Index dP reading not believable', ['dps'], 'The dP sensor reads 0 kPa with the pumps at full speed.', ['Sensor tubes blocked or off? Sensor powered?'], ['Raise a job. Meanwhile, run the pump in Hand at a sensible speed.']]);
    if (!I.site) { const un = C.loads.filter((l, k) => I.sup.dem[l.id] > 1 && r.Qload[k] < I.sup.dem[l.id] * 0.85); if (un.length) L.push(['un', true, 120, 'H', 'Loads not satisfied: ' + un.map((l) => l.name).join(', '), C.loads.map((l, k) => (un.includes(l) ? 'l' + k : '')).filter(Boolean), 'These loads are short of ' + C.med + '.', ['Flow temperature right? Pumps running? Valves fully open?'], ['Restore the plant capacity.']]); }
    for (const k in I.acts) { const a = I.acts[k]; if (a.man || a.dt > 30) L.push(['v' + k, true, 0, 'H', (a.man ? 'Valve in Manual: ' : 'Valve not following command: ') + C.loads.find((l) => l.id === k).name, ['l' + C.loads.findIndex((l) => l.id === k)], 'Load control valve.', ['Command ' + pc(a.cmd) + ', feedback ' + pc(a.pos) + '.'], ['Return to Auto or repair the actuator.']]); }
    if (I.pm.includes('hand') || I.U.some((u) => u.mode !== 'auto')) L.push(['man', true, 0, 'H', 'Manual override in the plant', ['sp0'], 'A pump in Hand, or a ' + C.unit.toLowerCase() + ' switched off.', ['Who set it, and why?'], ['Return to Auto when safe. In Hand a ' + C.unit.toLowerCase() + ' ignores the plant setpoint: only its safety devices protect it.']]);
    return L;
  }
  function explain(I) {
    const r = I.r, C = I.C, cool = I.kind === 'cool', W = [], U = I.U;
    const run = U.map((u, i) => (u.st === 'run' ? i : -1)).filter((i) => i >= 0);
    U.forEach((u, i) => { if (u.dead) W.push('<b class="rd">' + C.unit + ' ' + (i + 1) + ' is destroyed.</b> ' + (cool ? 'Its evaporator froze: water expands when it freezes and splits the tubes. That happens when a chiller runs with too little flow, or too cold, with its protection failed.' : 'It overheated far past its limits with the high-limit thermostat failed.')); else if (u.fail) W.push(C.unit + ' ' + (i + 1) + ' is <b>' + ust(I, u, i).toLowerCase() + '</b>.'); });
    if (!r.power) W.push('<b>No power to the plant.</b>');
    U.forEach((u, i) => { if (u.mode === 'hand') W.push('<b>' + C.unit + ' ' + (i + 1) + ' is in Hand</b> at ' + (u.hu ?? 100) + ' %: it runs whatever the plant needs. ' + (cool ? 'If the load is small the water gets colder and colder until the freeze protection trips it.' : 'If the load is small the water gets hotter and hotter until the high-limit thermostat locks it out.')); });
    if (r.assist > 1) W.push('The ground source heat pumps are covering <b>' + f1(r.assist) + ' kW</b> of this load, so the ' + C.unit.toLowerCase() + 's only top up.');
    W.push('The loads need <b>' + f1(r.Qtot) + ' kW</b>. ' + (run.length ? run.map((i) => C.unit + ' ' + (i + 1) + ' at <b>' + pc(U[i].u) + '</b>').join(', ') + ' produce ' + f1(r.Qprod) + ' kW.' : '<b>No ' + C.unit.toLowerCase() + ' is running.</b>'));
    W.push('Water leaves the plant at <b>' + f1(r.Tsup) + ' °C</b> (setpoint ' + f1(r.sp) + ' °C) and comes back at ' + f1(r.Tret) + ' °C.');
    if (cool && I.Tamb > 30 && run.length) W.push('It is ' + f1(I.Tamb) + ' °C outside, so each chiller can only give about ' + Math.round(clamp(500 * (1 - 0.015 * (I.Tamb - 25)), 200, 575) * I.charge) + ' kW instead of 500 kW, and its condenser pressure is high.');
    if (r.Fd < -0.5) W.push('<b>The decoupler is flowing backwards</b> (' + f1(-r.Fd) + ' kg/s): the loads pull more water than the running ' + C.unit.toLowerCase() + 's pump, so warm return water mixes into the supply.');
    else if (r.Fp > 0) W.push('Primary flow ' + f1(r.Fp) + ' kg/s, secondary flow ' + f1(r.Fs) + ' kg/s. The extra ' + f1(r.Fd) + ' kg/s goes down the decoupler.');
    W.push('The secondary pumps hold the index pressure at ' + Math.round(r.dPix) + ' kPa (setpoint ' + I.dpSP + ').' + (I.dpFail ? ' <b>The dP sensor has failed and reads 0, so the pumps race to full speed.</b>' : ''));
    if (I.drift) W.push(cool ? '<b>The leaving water sensor has failed and reads 15 °C.</b> The controller thinks the water is warm, so it drives the chillers flat out. The real water gets colder and colder until freeze protection trips.' : '<b>The flow sensor has failed and reads 20 °C.</b> The controller thinks the water is cold, so it fires the boilers flat out. The real water keeps getting hotter until the high-limit thermostat locks the boiler out.');
    if (!cool && I.psys < 1.2) W.push('System pressure is <b>' + f1(I.psys) + ' bar</b> and falling' + (I.pzFail ? ' (pressurisation unit failed)' : '') + '. Below 0.8 bar the boilers lock out.');
    if (cool && I.charge < 0.95) W.push('Refrigerant charge is down to <b>' + pc(I.charge) + '</b>: capacity is falling. Below 45 % the chillers trip on low pressure.');
    return W;
  }
  function controls(I, mode) {
    const C = I.C, cool = I.kind === 'cool', site = mode === 'site';
    const sup = site ? [{ t: 'h', text: 'From the connected site' }, { t: 'ro', label: 'Outside', get: () => f1(I.Tamb) + ' °C' }, ...C.loads.map((l, k) => ({ t: 'ro', label: l.name, get: () => f1(I.r.Qload[k]) + ' kW, ' + f1(I.r.flows[k]) + ' kg/s' })), { t: 'ro', label: 'Power', get: () => (I.r.power ? 'On' : 'OFF') }] :
      [{ t: 'h', text: 'Weather' }, { t: 'range', label: 'Outside temperature', min: -10, max: 42, get: () => I.sup.Tout, set: (v) => (I.sup.Tout = v), fmt: (v) => v + ' °C' }, { t: 'h', text: 'Load demands' }, ...C.loads.map((l) => ({ t: 'range', label: l.name, min: 0, max: Math.round(l.dem * 3), step: 5, get: () => I.sup.dem[l.id], set: (v) => (I.sup.dem[l.id] = v), fmt: (v) => v + ' kW' })), { t: 'hint', text: 'Each load has its own valve controller that opens to get the heat transfer it asks for.' }];
    const ubox = (i) => ({ t: 'box', title: C.unit + ' ' + (i + 1), status: () => ust(I, I.U[i], i), items: [{ t: 'seg', opts: [['auto', 'Auto'], ['hand', 'Hand'], ['off', 'Off']], get: () => I.U[i].mode, set: (v) => (I.U[i].mode = v) }, { t: 'range', label: 'Hand output', min: 15, max: 100, get: () => I.U[i].hu ?? 100, set: (v) => (I.U[i].hu = v), fmt: (v) => v + ' %', dis: () => I.U[i].mode !== 'hand' }, { t: 'btn', label: 'Reset ' + C.unit.toLowerCase() + ' ' + (i + 1), on: () => { const u = I.U[i]; if (!u.dead) { u.fail = ''; u.trip = 0; u.st = 'off'; } } }] });
    const pbox = (i) => ({ t: 'box', title: 'Secondary pump ' + (i + 1), status: () => pst(I, i), items: [{ t: 'seg', opts: [['auto', 'Auto'], ['hand', 'Hand'], ['off', 'Off']], get: () => I.pm[i], set: (v) => (I.pm[i] = v) }, { t: 'range', label: 'Hand speed', min: 0, max: 100, get: () => I.ph[i], set: (v) => (I.ph[i] = v), fmt: (v) => v + ' %', dis: () => I.pm[i] !== 'hand' }, { t: 'btn', label: 'Reset pump ' + (i + 1), on: () => { const p = I.P[i]; p.trip = 0; p.fail = ''; p.proof = 0; } }] });
    const faults = [{ t: 'btn', bad: 1, label: C.unit + ' 1 trip', act: () => I.U[0].trip, on: () => (I.U[0].trip = 1) }, { t: 'btn', bad: 1, label: C.unit + ' 2 trip', act: () => I.U[1].trip, on: () => (I.U[1].trip = 1) },
      { t: 'btn', bad: 1, label: 'Primary pump 1 trip', act: () => I.U[0].ppTrip, on: () => (I.U[0].ppTrip ^= 1) }, { t: 'btn', bad: 1, label: 'Primary pump 2 trip', act: () => I.U[1].ppTrip, on: () => (I.U[1].ppTrip ^= 1) },
      { t: 'btn', bad: 1, label: 'Secondary pump 1 trip', act: () => I.P[0].trip, on: () => (I.P[0].trip = 1) }, { t: 'btn', bad: 1, label: 'Secondary pump 2 trip', act: () => I.P[1].trip, on: () => (I.P[1].trip = 1) },
      { t: 'btn', bad: 1, label: 'Index dP sensor failed (0)', act: () => I.dpFail, on: () => (I.dpFail ^= 1) }, { t: 'btn', bad: 1, label: 'Flow switches failed', act: () => I.fsFail, on: () => (I.fsFail ^= 1) },
      { t: 'btn', bad: 1, label: cool ? 'Leaving sensor failed (reads 15 °C)' : 'Flow sensor failed (reads 20 °C)', act: () => I.drift, on: () => (I.drift ^= 1) }];
    if (cool) faults.push({ t: 'btn', bad: 1, label: 'Condenser fans failed', act: () => I.condF, on: () => (I.condF ^= 1) }, { t: 'btn', bad: 1, label: 'Refrigerant leak', act: () => I.refLeak, on: () => (I.refLeak ^= 1) }, { t: 'btn', bad: 1, label: 'Freeze protection failed', act: () => I.frzFail, on: () => (I.frzFail ^= 1) });
    else faults.push({ t: 'btn', bad: 1, label: 'Boiler 1 flame failure', act: () => I.U[0].flameF, on: () => (I.U[0].flameF ^= 1) }, { t: 'btn', bad: 1, label: 'Boiler 2 flame failure', act: () => I.U[1].flameF, on: () => (I.U[1].flameF ^= 1) }, { t: 'btn', bad: 1, label: 'Gas supply off', act: () => I.gasOff, on: () => (I.gasOff ^= 1) }, { t: 'btn', bad: 1, label: 'Water leak in the system', act: () => I.leakF, on: () => (I.leakF ^= 1) }, { t: 'btn', bad: 1, label: 'Pressurisation unit failed', act: () => I.pzFail, on: () => (I.pzFail ^= 1) }, { t: 'btn', bad: 1, label: 'High-limit stat failed', act: () => I.hlFail, on: () => (I.hlFail ^= 1) });
    return [
      { label: 'Supplies', items: sup },
      { label: 'Plant', items: [{ t: 'seg', label: 'Plant', opts: [['auto', 'Enabled'], ['off', 'Off']], get: () => I.sys, set: (v) => (I.sys = v) }, { t: 'seg', label: 'Lead ' + C.unit.toLowerCase(), opts: [[0, C.unit + ' 1'], [1, C.unit + ' 2']], get: () => I.lead, set: (v) => (I.lead = +v) }, ubox(0), ubox(1),
        cool ? { t: 'range', label: 'CHW setpoint', min: 3, max: 12, step: 0.5, get: () => I.sp, set: (v) => (I.sp = v), fmt: (v) => v + ' °C' } : { t: 'seg', label: 'Flow temperature', opts: [[1, 'Weather compensated'], [0, 'Fixed setpoint']], get: () => I.comp, set: (v) => (I.comp = +v) },
        ...(cool ? [] : [{ t: 'range', label: 'Fixed setpoint', min: 50, max: 85, get: () => I.sp, set: (v) => (I.sp = v), fmt: (v) => v + ' °C', dis: () => I.comp }]),
        { t: 'h', text: 'Secondary pumps' }, { t: 'seg', label: 'Duty pump', opts: [[0, 'Pump 1'], [1, 'Pump 2']], get: () => I.pduty, set: (v) => (I.pduty = +v) }, pbox(0), pbox(1), { t: 'range', label: 'Index dP setpoint', min: 20, max: 120, step: 5, get: () => I.dpSP, set: (v) => (I.dpSP = v), fmt: (v) => v + ' kPa' }] },
      ...(site ? [] : [{ label: 'Valves', items: SIM.actControls(I, Object.fromEntries(C.loads.map((l) => [l.id, l.name + ' valve']))) }]),
      { label: 'Faults', items: [{ t: 'grid', items: faults }, { t: 'btn', label: 'Clear all faults', on: () => { I.U.forEach((u) => { u.trip = 0; u.ppTrip = 0; u.flameF = 0; }); I.P.forEach((p) => (p.trip = 0)); Object.assign(I, { drift: 0, dpFail: 0, fsFail: 0, frzFail: 0, condF: 0, refLeak: 0, leakF: 0, pzFail: 0, hlFail: 0, gasOff: 0 }); for (const k in I.acts) I.acts[k].stuck = 0; } }, { t: 'hint', text: 'Clearing a fault does not reset a locked-out ' + C.unit.toLowerCase() + ': use its Reset button on the Plant tab, as on site.' }] },
    ];
  }
  const learnC = `<h3>How it works</h3><p>Two <b>air-cooled chillers</b> cool water to the setpoint (6 °C). Each has a <b>primary pump</b> that pushes a fixed flow through it. They feed a common header. <b>Secondary pumps</b> send water to the loads, at a speed that holds the pressure at the <b>index</b> (furthest) circuit.</p><p>The <b>decoupler</b> lets primary and secondary flows differ. If the loads pull more water than the running chillers pump, it flows backwards and warm return water mixes into the supply. That is when the lag chiller should start.</p><p><b>Staging:</b> the lag chiller starts when the lead has been flat out for 2 minutes and the water is still warm. It stops after 5 minutes of light load. <b>Anti-cycle timers</b> stop a chiller restarting within 3 minutes, to protect the compressor.</p><p><b>Safety:</b> flow switches stop a chiller with no water flow. Freeze protection trips below 2 °C. High-pressure trips happen in very hot weather or with failed condenser fans.</p><h3>Experiments</h3><ol><li>Raise the building load to 500 kW: watch the lag chiller stage on.</li><li>Outside 40 °C: capacity drops, condenser pressure climbs. Add "Condenser fans failed": high-pressure trips.</li><li>Trip chiller 1 at full load: watch the decoupler reverse and the water warm up.</li><li>Refrigerant leak: capacity fades over minutes until a low-pressure trip.</li><li>Leaving sensor failed (reads 15 °C): the chillers run flat out and over-cool the water until freeze protection trips. Then fail freeze protection too and repeat.</li><li>Index dP sensor failed: the pumps race to 100 % and waste energy.</li><li>Cut all loads to 0: watch the chillers short-cycle.</li></ol>`;
  const learnH = `<h3>How it works</h3><p>Two <b>gas condensing boilers</b> heat water. With <b>weather compensation</b>, the flow temperature is 80 °C at −5 °C outside, falling to 50 °C at 15 °C. Each boiler has a <b>primary pump</b>. <b>Secondary pumps</b> hold the index pressure for the loads.</p><p>The system is <b>sealed</b> at about 1.5 bar. A <b>pressurisation unit</b> tops up small losses. A big leak (like a burst AHU coil) beats it, and below 0.8 bar the boilers lock out.</p><p><b>Safety:</b> a flame failure locks the boiler out. A high-limit thermostat locks it out at 95 °C. If that fails, water starts to boil (kettling) and the safety valve lifts, discharging scalding water.</p><h3>Experiments</h3><ol><li>Outside −10 °C with perimeter heating at 300 kW: the lag boiler fires.</li><li>Boiler 1 flame failure: it locks out, and the lag boiler takes over.</li><li>Water leak with the pressurisation unit working, then with it failed: pressure falls until lockout.</li><li>Flow sensor failed (reads 20 °C): the boilers fire flat out until the high limit trips. Then fail the high-limit stat too: the water boils and the safety valve lifts.</li><li>Gas supply off: both boilers lock out.</li><li>Cut all loads to 0: watch the boilers cycle on and off.</li></ol>`;
  const zones = { u0: 'r34,84,202,132', u1: 'r34,294,202,132', pp0: 'c270,180,20', pp1: 'c270,390,20', sp0: 'c430,150,26', sp1: 'c500,150,26', dec: 'r348,340,24,180', main: 'r400,140,210,30', dps: 'c620,110,18', pz: 'r146,466,98,64', l0: 'r696,66,278,104', l1: 'r696,184,278,104', l2: 'r696,302,278,104', l3: 'r696,420,278,104' };
  const trendsFor = (cool) => [
    { lo: cool ? 0 : 20, hi: cool ? 20 : 100, fmt: (v) => v + ' °C', series: [['Flow', 'var(--cob)', (I) => I.r.Tsup], ['Return', 'var(--red)', (I) => I.r.Tret], ['Setpoint', 'var(--mut)', (I) => I.r.sp, 1], [(cool ? 'Chiller' : 'Boiler') + ' 1 leaving', '#8a5cf6', (I) => I.U[0].Tl, 1]] },
    { lo: -50, hi: 120, fmt: (v) => v, series: [['Unit 1 load %', 'var(--cob)', (I) => (I.U[0].st === 'run' ? I.U[0].u * 100 : 0)], ['Unit 2 load %', '#8a5cf6', (I) => (I.U[1].st === 'run' ? I.U[1].u * 100 : 0)], ['Pump speed %', 'var(--amb)', (I) => Math.max(I.P[0].spd, I.P[1].spd) * 100], ['Decoupler kg/s ×5', 'var(--red)', (I) => I.r.Fd * 5], ['Index dP kPa', 'var(--grn)', (I) => I.r.dPix]] },
  ];
  const mk = (kind) => { const C = cfg(kind); return { id: C.id, name: C.name, group: 'Water', blurb: kind === 'cool' ? 'Two air-cooled chillers with primary pumps, decoupler, secondary pumps on index pressure control, and the chilled water loads.' : 'Two gas condensing boilers with weather compensation, primary pumps, secondary pumps, sealed-system pressurisation, and the heating loads.', make: makeFor(kind), step, repair, clearHistory, view: { wide: 1, svg, draw, tips, gauges, points, alarms, explain, controls, learn: kind === 'cool' ? learnC : learnH, zones: kind === 'cool' ? zones : Object.assign({}, zones, { l0: 'r696,66,278,118', l1: 'r696,216,278,118', l2: 'r696,366,278,118', l3: '' }), trends: trendsFor(kind === 'cool') } }; };
  SIM.UNITS.chiller = mk('cool');
  SIM.UNITS.boiler = mk('heat');
})();

