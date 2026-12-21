/* Office floor: office AHU (mixing box, cooling and heating coils, supply fan on duct static), two VAV zones with perimeter radiators,
   two perimeter offices on 4-pipe fan coil units (FCU), and a meeting room on a constant-volume (CAV) box with reheat.
   Every zone has a room temperature sensor that can drift, stick or fail. Occupants phone the helpdesk when the REAL temperature is wrong. */
(function () {
  const { clamp, sq, act, actStep, PI, piStep, drive, cd, eqpc, hx, logOnce, logMsg, f1, pc, base } = SIM;
  const CA = 1.2 * 1.006, CW = 4.19;
  const ZD = [
    { n: 'Open plan north', k: 'vav', C: 6000, UA: 0.8, g: 18, sol: 0.3, qmin: 0.4, qmax: 2.5, adj: 1 },
    { n: 'Open plan south', k: 'vav', C: 6000, UA: 0.8, g: 18, sol: 1, qmin: 0.4, qmax: 3.2, adj: 1 },
    { n: 'Office 3 (perimeter)', k: 'fcu', C: 2000, UA: 0.3, g: 5, sol: 0.35, adj: 1 },
    { n: 'Office 4 (perimeter)', k: 'fcu', C: 2000, UA: 0.3, g: 5, sol: 0.35, adj: 1 },
    { n: 'Meeting room', k: 'cav', C: 1500, UA: 0.15, g: 4, sol: 0, q: 0.7, adj: 0.4 },
  ];
  const KV = { ahuC: 1.0, ahuH: 0.12, rad: 0.05, fcC: 0.15, fcH: 0.03, rh: 0.02 };
  const KD = 2.5 / (cd(0.75, 1) * sq(250));
  function make() {
    const I = base({ mode: 'auto', sp: 21, sat: 16, ps: 250, fan: drive(), piP: PI(0.6), piC: PI(0), piH: PI(0), Ps: 250, filt: 0, L: 0.2, fanTrip: 0, pwrAct: 0,
      acts: { ac: act(0.3, 0, 40), ah: act(0, 1, 40), v0: act(0.4, 1, 30), v1: act(0.4, 1, 30), r0: act(0, 1, 40), r1: act(0, 1, 40), c2: act(0, 0, 40), h2: act(0, 1, 40), c3: act(0, 0, 40), h3: act(0, 1, 40), rh4: act(0, 1, 40) },
      Z: ZD.map(() => ({ T: 21, pi: PI(0), cd: 0, hd: 0, fs: 0, Q: 0, tray: 10, cmp: 0 })),
      flt: { s0: 0, s2: 0, s4: 0, vav0: 0, vav1fs: 0, fcu2fan: 0, fcu3cp: 0, cav: 0, rad1: 0 },
      sup: { Tout: 12, occ: 1, chwT: 6, lthwT: 70, chwOn: 1, lthwOn: 1 } });
    for (let i = 0; i < 6000; i++) step(I, 0.1, null);
    clearHistory(I); return I;
  }
  function clearHistory(I) { I.t = 0; I.log = []; I.flags = {}; I.since = {}; I.hist = []; }
  /* what each room sensor tells the BMS */
  const sensed = (I, i) => { const T = I.Z[i].T; if (i === 0 && I.flt.s0) return T + 3; if (i === 2 && I.flt.s2) return 15; if (i === 4 && I.flt.s4) return -40; return T; };
  function step(I, dt, ext) {
    I.t += dt;
    const S = I.sup, X = ext || { power: true, Tout: S.Tout, occ: S.occ, chw: { T: S.chwT, flow: null }, lthw: { T: S.lthwT, flow: null } };
    const power = X.power !== false, occ = X.occ, Tout = X.Tout, D = I.acts, Z = I.Z, F = I.flt;
    const chwT = X.chw.T, lthwT = X.lthw.T;
    /* --- each zone controller works on its SENSOR reading --- */
    Z.forEach((z, i) => {
      const s = SIM.sensorRead(I,"office","zone-"+i,sensed(I, i)), bad = s < -20 || s > 60;
      if (bad) { z.cd = 0; z.hd = 0; return; } /* out of range: controller goes to its fail-safe (heating and cooling off) */
      const e = s - I.sp;
      const u = piStep(z.pi, e, 0.25, 300, dt, -1, 1);
      z.cd = Math.max(0, u); z.hd = Math.max(0, -u);
    });
    /* --- valve and damper commands --- */
    const on = I.mode !== 'off' && power;
    D.r0.cmd = on ? Z[0].hd : 0; D.r1.cmd = on ? Z[1].hd : 0;
    D.c2.cmd = on ? Z[2].cd : 0; D.h2.cmd = on ? Z[2].hd : 0; D.c3.cmd = on ? Z[3].cd : 0; D.h3.cmd = on ? Z[3].hd : 0; D.rh4.cmd = on ? Z[4].hd : 0;
    if (F.rad1) D.r1.stuck = 1;
    if (F.vav0) D.v0.stuck = 1;
    /* --- VAV and CAV airflow from duct static --- */
    const Ps = I.Ps, qv = [0, 1].map((i) => KD * cd(D['v' + i].pos, 1) * sq(Math.max(Ps, 0)));
    [0, 1].forEach((i) => { const z = Z[i], d = ZD[i], qsp = d.qmin + z.cd * (d.qmax - d.qmin), meas = SIM.sensorRead(I,"office","vav-"+i,qv[i] * (i === 1 && F.vav1fs ? 0.3 : 1)); D['v' + i].cmd = on ? clamp(D['v' + i].cmd + dt * 0.02 * (qsp - meas), 0, 1) : 0; z.qsp = qsp; z.meas = meas; });
    const qcav = on && I.fan.spd > 0.05 ? (F.cav ? ZD[4].q * 1.6 * sq(Math.max(Ps, 0) / 250) : ZD[4].q * clamp(Ps / 80, 0, 1)) : 0;
    const Qt = qv[0] + qv[1] + qcav;
    /* --- office AHU --- */
    const f = I.fan; if (I.fanTrip && !f.fail) f.fail = 'trip';
    f.en = on && !f.fail ? 1 : 0;
    if (f.en) piStep(I.piP, I.ps - SIM.sensorRead(I,"office","static",Ps), 0.0008, 10, dt, 0.25, 1); else { I.piP.out = 0.6; }
    f.spd += clamp((f.en ? I.piP.out : 0) - f.spd, -dt / 15, dt / 15);
    if (I.filt) I.L += (9 - I.L) * Math.min(1, dt / 60);
    const PsT = Math.max(0, 900 * f.spd * f.spd - (12 + 4 * I.L) * Qt * Qt);
    I.Ps += (PsT - I.Ps) * Math.min(1, dt / 3);
    const Tret = Z.reduce((a, z) => a + z.T, 0) / Z.length, Tmix = 0.3 * Tout + 0.7 * Tret, Ca = CA * Math.max(Qt, 0.01);
    /* water flows: in the site the plant gives a total that is shared by valve size */
    const kvC = { ac: KV.ahuC * eqpc(D.ac.pos), c2: KV.fcC * eqpc(D.c2.pos), c3: KV.fcC * eqpc(D.c3.pos) };
    const kvH = { ah: KV.ahuH * eqpc(D.ah.pos), r0: KV.rad * eqpc(D.r0.pos), r1: KV.rad * eqpc(D.r1.pos), h2: KV.fcH * eqpc(D.h2.pos), h3: KV.fcH * eqpc(D.h3.pos), rh4: KV.rh * eqpc(D.rh4.pos) };
    const sumC = Object.values(kvC).reduce((a, b) => a + b, 0), sumH = Object.values(kvH).reduce((a, b) => a + b, 0);
    const fC = (k) => (X.chw.flow == null ? (S.chwOn ? kvC[k] * sq(60) : 0) : sumC > 1e-6 ? (X.chw.flow * kvC[k]) / sumC : 0);
    const fH = (k) => (X.lthw.flow == null ? (S.lthwOn ? kvH[k] * sq(60) : 0) : sumH > 1e-6 ? (X.lthw.flow * kvH[k]) / sumH : 0);
    const QaC = f.spd > 0.05 ? hx(25, Ca, CW * fC('ac'), Tmix, chwT) : 0;
    const QaH = f.spd > 0.05 ? hx(10, Ca, CW * fH('ah'), lthwT, Tmix) : 0;
    const Tsa = f.spd > 0.05 ? Tmix - QaC / Ca + QaH / Ca : Tret;
    if (on && f.spd > 0.05) { piStep(I.piC, SIM.sensorRead(I,"office","sat",Tsa) - I.sat, 0.04, 60, dt, 0, 1); piStep(I.piH, I.sat - 0.5 - SIM.sensorRead(I,"office","sat",Tsa), 0.04, 60, dt, 0, 1); D.ac.cmd = I.piC.out; D.ah.cmd = I.piH.out; } else { D.ac.cmd = 0; D.ah.cmd = 0; }
    for (const k in D) actStep(D[k], dt, I.pwrAct);
    /* --- zone heat balances --- */
    const sun = occ ? clamp((Tout - 2) * 0.6, 0, 12) : 0;
    let QC = QaC * 1.15, QH = QaH;
    Z.forEach((z, i) => {
      const d = ZD[i]; let Qc = 0, Qh = 0;
      if (d.k === 'vav') { Qc = CA * qv[i] * (z.T - Tsa); Qh = fH('r' + i) > 0 ? Math.min(15 * eqpc(D['r' + i].pos) * clamp((lthwT - z.T) / 40, 0, 1.5), CW * fH('r' + i) * Math.max(0, lthwT - z.T)) : 0; QH += Qh; }
      if (d.k === 'fcu') {
        const fanOK = !(i === 2 && F.fcu2fan) && on; z.fs = fanOK ? (z.cd > 0.05 || z.hd > 0.05 ? (Math.max(z.cd, z.hd) > 0.66 ? 3 : Math.max(z.cd, z.hd) > 0.33 ? 2 : 1) : 1) : 0;
        const Cf = CA * [0, 0.2, 0.4, 0.6][z.fs], k = 'c' + i, h = 'h' + i;
        const qc = Cf > 0 ? hx(1.5, Cf, CW * fC(k), z.T, chwT) : 0, qh = Cf > 0 ? hx(0.15, Cf, CW * fH(h), lthwT, z.T) : 0;
        Qc = qc; Qh = qh; QC += qc * 1.2; QH += qh;
        /* condensate: the drain pump lifts it away; if it fails the tray overflows into the ceiling */
        z.tray = clamp(z.tray + (qc * 0.6 - (i === 3 && F.fcu3cp ? 0 : 8)) * dt / 60, 0, 100);
        if (z.tray >= 99) logOnce(I, 'tray' + i, 'WATER LEAKING THROUGH THE CEILING in ' + d.n + ': FCU drip tray overflowing');
      }
      if (d.k === 'cav') { const rh = 8 * eqpc(D.rh4.pos) * clamp((lthwT - Tsa) / 40, 0, 1.5) * (fH('rh4') > 0 ? 1 : 0); const Ts4 = qcav > 0.01 ? Tsa + rh / (CA * qcav) : z.T; Qc = CA * qcav * (z.T - Ts4); QH += rh; z.q = qcav; }
      const gain = (occ ? d.g : d.g * 0.15) + sun * d.sol + d.UA * (Tout - z.T) + d.adj * (21.5 - z.T); /* last term: heat through walls to the rest of the building */
      z.T += ((gain - Qc + Qh) * dt) / d.C;
      z.Q = Qc - Qh;
      /* helpdesk: people only call when they are there and the REAL temperature is wrong */
      if (occ && (z.T > 25.5 || z.T < 18.5)) { z.cmp += dt; if (z.cmp > 600) logOnce(I, 'c' + i, 'Helpdesk call: "' + d.n + ' is ' + (z.T > 25.5 ? 'too hot' : 'too cold') + '" (' + f1(z.T) + ' °C)'); } else { z.cmp = 0; I.flags['c' + i] = 0; }
    });
    I.r = { power, Tsa, Tmix, Qt, Ps, qv, qcav, QC, QH, kvC: sumC, kvH: sumH, QaC, QaH, chwT, lthwT, Tout, occ, flowC: Object.keys(kvC).reduce((a, k) => a + fC(k), 0), flowH: Object.keys(kvH).reduce((a, k) => a + fH(k), 0) };
  }
  function repair(I) { const f = I.fan; f.trip = 0; f.fail = ''; Object.keys(I.flt).forEach((k) => (I.flt[k] = 0)); Object.assign(I, { filt: 0, L: 0.2, fanTrip: 0, pwrAct: 0, jobs: [], flags: {} }); for (const k in I.acts) I.acts[k].stuck = 0; I.Z.forEach((z) => { z.tray = 10; z.cmp = 0; }); }
  const zs = (I, i) => { const s = sensed(I, i); return s < -20 ? 'SENSOR FAULT' : f1(s) + ' °C'; };
  const svg = () => `<svg viewBox="0 0 1000 600" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Office floor: office AHU feeding a supply duct to two VAV boxes and a CAV box, two fan coil units in perimeter offices, radiators, and a room sensor in every zone">
 <g data-tip="ahu"><rect x="20" y="40" width="230" height="110" rx="8" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="32" y="64" style="font-weight:700">Office AHU</text><text id="at1" x="32" y="88" class="s"></text><text id="at2" x="32" y="108" class="s"></text><text id="at3" x="32" y="128" class="s"></text><circle cx="215" cy="100" r="22" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><g id="afan" class="spin"><path d="M199 100 h32 M215 84 v32" stroke="var(--ink)" stroke-width="3"/></g></g>
 <g data-tip="duct"><path d="M250 100 H960" stroke="var(--ink)" stroke-width="20" opacity=".15"/><path id="dflow" d="M250 100 H960" stroke="var(--air)" stroke-width="4" class="flow"/><text id="dps" x="600" y="80" class="s"></text></g>
 ${[0, 1].map((i) => { const x = 300 + i * 260; return `<g data-tip="vav${i}" data-go="vav${i}"><rect x="${x + 25}" y="106" width="165" height="96" fill="transparent"/><path d="M${x + 60} 110 V180" stroke="var(--ink)" stroke-width="12" opacity=".2"/><rect x="${x + 30}" y="160" width="60" height="34" rx="4" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><line id="vd${i}" x1="${x + 45}" y1="177" x2="${x + 75}" y2="177" stroke="var(--ink)" stroke-width="4"/><text x="${x + 100}" y="174" class="s">VAV ${i + 1}</text><text id="vt${i}" x="${x + 100}" y="192" class="m s"></text></g>`; }).join('')}
 <g data-tip="cav" data-go="cav4"><rect x="840" y="106" width="100" height="116" fill="transparent"/><path d="M880 110 V180" stroke="var(--ink)" stroke-width="12" opacity=".2"/><rect x="850" y="160" width="60" height="34" rx="4" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><text x="880" y="182" text-anchor="middle" class="s">CAV</text><text id="cvt" x="880" y="212" text-anchor="middle" class="m s"></text></g>
 ${[0, 1].map((i) => { const x = 260 + i * 260; return `<g data-tip="z${i}"><rect id="zr${i}" x="${x}" y="230" width="250" height="200" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><text x="${x + 10}" y="254" style="font-weight:700">${ZD[i].n}</text><text id="zt${i}" x="${x + 10}" y="300" style="font-size:24px"></text><text x="${x + 10}" y="320" class="m s">real temperature</text></g><g data-tip="rad${i}"><rect x="${x + 10}" y="400" width="120" height="20" fill="var(--zone)" stroke="var(--ink)"/>${[1, 2, 3, 4, 5, 6, 7].map((k) => `<line x1="${x + 10 + k * 15}" x2="${x + 10 + k * 15}" y1="400" y2="420" stroke="var(--mut)"/>`).join('')}<text x="${x + 140}" y="415" class="m s">radiator</text><text id="rt${i}" x="${x + 140}" y="398" class="m s"></text></g>`; }).join('')}
 <g data-tip="z4"><rect id="zr4" x="780" y="230" width="200" height="200" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><text x="790" y="254" style="font-weight:700">Meeting room</text><text id="zt4" x="790" y="300" style="font-size:24px"></text><text x="790" y="320" class="m s">real temperature</text></g>
 ${[2, 3].map((i, j) => { const x = j ? 520 : 20; return `<g data-tip="z${i}"><rect id="zq${i}" x="${x === 20 ? 20 : 520}" y="450" width="${x === 20 ? 480 : 460}" height="140" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><text x="${x + 10}" y="474" style="font-weight:700">${ZD[i].n}</text><text id="zt${i}" x="${x + 10}" y="520" style="font-size:24px"></text><text x="${x + 10}" y="540" class="m s">real temperature</text></g>
   <g data-tip="fcu${i}" data-go="fcu${i}"><rect x="${x + 230}" y="462" width="200" height="56" rx="6" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="${x + 242}" y="482" class="s" style="font-weight:700">FCU ${i - 1}</text><circle cx="${x + 408}" cy="490" r="16" fill="var(--bg)" stroke="var(--ink)"/><g id="ff${i}" class="spin"><path d="M${x + 396} 490 h24 M${x + 408} 478 v24" stroke="var(--ink)" stroke-width="2.5"/></g><text id="fct${i}" x="${x + 242}" y="502" class="m s"></text><rect id="tr${i}" x="${x + 240}" y="530" width="130" height="10" fill="var(--zone)" stroke="var(--ink)"/><rect id="trw${i}" x="${x + 241}" y="531" width="0" height="8" fill="var(--air)"/><text x="${x + 305}" y="556" text-anchor="middle" class="m s">drip tray</text><g id="drip${i}"></g></g>`; }).join('')}
 ${[0, 1, 2, 3, 4].map((i) => { const p = [[470, 360], [730, 360], [180, 570], [930, 570], [940, 360]][i]; return `<g data-tip="s${i}" data-go="sensors"><rect x="${p[0] - 14}" y="${p[1] - 14}" width="28" height="28" rx="5" fill="var(--bg)" stroke="var(--cob)" stroke-width="2.5"/><circle cx="${p[0]}" cy="${p[1]}" r="4" fill="var(--cob)"/><text id="st${i}" x="${p[0]}" y="${p[1] - 20}" text-anchor="middle" class="s" style="font-weight:700"></text></g>`; }).join('')}
 <g class="hl" pointer-events="none"></g>
</svg>`;
  function draw(I, q) {
    const r = I.r, Z = I.Z, tc = (T) => (T > 25 ? '#ffb199' : T < 19 ? '#a9d4ff' : 'var(--bg)');
    q('at1').textContent = I.fan.fail ? 'FAN TRIPPED' : 'Fan ' + pc(I.fan.spd) + ' · ' + f1(r.Qt) + ' m³/s'; q('at1').style.fill = I.fan.fail ? 'var(--red)' : 'var(--ink)';
    q('at2').textContent = 'Supply ' + f1(r.Tsa) + ' °C (sp ' + I.sat + ')'; q('at3').textContent = 'Cool ' + pc(I.acts.ac.pos) + ' · heat ' + pc(I.acts.ah.pos);
    q('afan').style.animationPlayState = I.fan.spd > 0.05 ? 'running' : 'paused'; q('dflow').style.opacity = r.Qt > 0.2 ? 1 : 0;
    q('dps').textContent = 'Duct static ' + Math.round(r.Ps) + ' Pa (sp ' + I.ps + ')';
    [0, 1].forEach((i) => { const a = I.acts['v' + i]; q('vd' + i).setAttribute('transform', 'rotate(' + Math.round(90 * (1 - a.pos)) + ' ' + (345 + i * 260) + ' 177)'); q('vt' + i).textContent = f1(r.qv[i]) + ' m³/s · ' + pc(a.pos); q('rt' + i).textContent = pc(I.acts['r' + i].pos); });
    q('cvt').textContent = f1(r.qcav) + ' m³/s · reheat ' + pc(I.acts.rh4.pos);
    Z.forEach((z, i) => { q('zt' + i).textContent = f1(z.T) + ' °C'; const s = zs(I, i); q('st' + i).textContent = 'BMS ' + s; q('st' + i).style.fill = Math.abs(sensed(I, i) - z.T) > 1 ? 'var(--red)' : 'var(--cob)'; (q('zr' + i) || q('zq' + i)).setAttribute('fill', tc(z.T)); });
    [2, 3].forEach((i) => { const z = Z[i]; q('ff' + i).style.animationPlayState = z.fs ? 'running' : 'paused'; q('fct' + i).textContent = (i === 2 && I.flt.fcu2fan ? 'FAN FAILED' : 'speed ' + z.fs) + ' · cool ' + pc(I.acts['c' + i].pos) + ' · heat ' + pc(I.acts['h' + i].pos); q('trw' + i).setAttribute('width', 1.28 * z.tray); q('trw' + i).setAttribute('fill', z.tray > 80 ? 'var(--red)' : 'var(--air)'); q('drip' + i).innerHTML = z.tray >= 99 ? `<path d="M${(i === 2 ? 20 : 520) + 300} 542 v20 M${(i === 2 ? 20 : 520) + 312} 542 v26" stroke="var(--air)" stroke-width="3" class="flow"/><text x="${(i === 2 ? 20 : 520) + 330}" y="575" style="fill:var(--red)" class="s">LEAK</text>` : ''; });
  }
  function tips(I) {
    const r = I.r, Z = I.Z, T = {
      ahu: ['Office AHU', 'Mixes 30 % fresh air with return air, cools or heats it to about 16 °C, and its fan holds the duct static pressure so every VAV and CAV box can get its air.', () => (I.fan.fail ? 'FAN TRIPPED' : 'Fan ' + pc(I.fan.spd)) + ' · mixed ' + f1(r.Tmix) + ' °C → supply ' + f1(r.Tsa) + ' °C · ' + Math.round(r.QaC) + ' kW cooling, ' + Math.round(r.QaH) + ' kW heating'],
      duct: ['Supply duct', 'The static pressure sensor near the end of the duct tells the AHU fan how hard to run.', () => Math.round(r.Ps) + ' Pa · ' + f1(r.Qt) + ' m³/s'],
      cav: ['CAV box (constant air volume)', 'A mechanical regulator keeps the airflow constant whatever the duct pressure. A reheat coil warms the air when the room is cold. If the regulator sticks open, far too much air goes in: draughts, a cold room and wasted reheat.', () => f1(r.qcav) + ' m³/s (design 0.7)' + (I.flt.cav ? ' · REGULATOR STUCK' : '')],
    };
    [0, 1].forEach((i) => { const z = Z[i]; T['vav' + i] = ['VAV box ' + (i + 1) + ' (variable air volume)', 'Its controller sets an airflow between minimum and maximum from the room temperature, then moves the damper until the flow sensor (a velocity probe) reads that airflow. Pressure-independent: it copes with duct pressure changes.', () => 'Airflow ' + f1(r.qv[i]) + ' m³/s, wanted ' + f1(z.qsp) + ', flow sensor reads ' + f1(z.meas) + ' · damper ' + pc(I.acts['v' + i].pos) + (I.acts['v' + i].stuck ? ' · STUCK' : '')]; T['rad' + i] = ['Perimeter radiator', 'Heats the perimeter of the open plan when the zone is cold. Its valve is driven by the zone controller.', () => 'Valve ' + pc(I.acts['r' + i].pos) + (I.acts['r' + i].stuck ? ' · STUCK' : '')]; });
    Z.forEach((z, i) => { T['z' + i] = [ZD[i].n, 'The room. Its temperature comes from people, lights, computers, sunshine and the walls, minus the cooling and plus the heating.', () => 'Real ' + f1(z.T) + ' °C · BMS sensor ' + zs(I, i) + ' · setpoint ' + I.sp + ' °C']; T['s' + i] = ['Room temperature sensor', 'A wall sensor wired to the controller. If it reads wrong, the controller does the wrong thing, and the BMS screen looks fine while people are uncomfortable.', () => 'Reads ' + zs(I, i) + ', real ' + f1(z.T) + ' °C']; });
    [2, 3].forEach((i) => { const z = Z[i]; T['fcu' + i] = ['Fan coil unit ' + (i - 1) + ' (4-pipe)', 'A fan blows room air over a chilled-water coil and a heating coil. The fan speed and the two valves follow the room temperature. Condensate from the cooling coil drips into a tray and a small pump lifts it away.', () => 'Fan speed ' + z.fs + ' · cooling valve ' + pc(I.acts['c' + i].pos) + ' · heating valve ' + pc(I.acts['h' + i].pos) + ' · tray ' + Math.round(z.tray) + ' %']; });
    return T;
  }
  const gauges = (I) => [['gS', 'Supply air', f1(I.r.Tsa) + ' °C', clamp((I.r.Tsa - 5) / 25, 0, 1), Math.abs(I.r.Tsa - I.sat) > 3 && I.fan.en ? 1 : 0, 'Supply air', ''], ['gP', 'Duct static', Math.round(I.r.Ps) + ' Pa', I.r.Ps / 400, I.r.Ps < 150 && I.fan.en ? 1 : 0, 'Duct static', ''], ...I.Z.map((z, i) => ['gz' + i, ZD[i].n.split(' (')[0], f1(z.T) + ' °C', clamp((z.T - 14) / 16, 0, 1), z.T > 26 || z.T < 18 ? 2 : z.T > 24.5 || z.T < 19.5 ? 1 : 0, ZD[i].n + ': real temperature', 'The gauge shows the REAL room temperature. Compare it with the BMS sensor value on the drawing.'])];
  const points = (I) => { const r = I.r, P = [['AHU fan', I.fan.fail ? 'Tripped' : pc(I.fan.spd)], ['Supply air temp', f1(r.Tsa) + ' °C'], ['Duct static', Math.round(r.Ps) + ' Pa'], ['Total airflow', f1(r.Qt) + ' m³/s'], ['AHU cooling valve', pc(I.acts.ac.pos)], ['AHU heating valve', pc(I.acts.ah.pos)]]; I.Z.forEach((z, i) => P.push([ZD[i].n + ' temp (sensor)', zs(I, i)])); P.push(['VAV 1 flow', f1(I.Z[0].meas) + ' m³/s (sp ' + f1(I.Z[0].qsp) + ')'], ['VAV 2 flow', f1(I.Z[1].meas) + ' m³/s (sp ' + f1(I.Z[1].qsp) + ')'], ['FCU 1 fan', 'Speed ' + I.Z[2].fs], ['FCU 2 fan', 'Speed ' + I.Z[3].fs]); return P; };
  function alarms(I) {
    const r = I.r, L = [
      ['off', I.mode === 'off', 0, 'H', 'Office plant switched off', ['ahu'], 'Office AHU and terminals.', ['Out of hours, or switched off by mistake?'], ['Return to Auto.']],
      ['pwr', !r.power, 0, 'H', 'Office plant has no power', ['ahu'], 'Office plant is on the non-essential board.', ['Mains failure?'], ['It restarts when mains returns.']],
      ['fan', !!I.fan.fail, 0, 'U', 'Office AHU fan tripped', ['ahu'], 'Office AHU.', ['VSD fault code? Motor? Isolator?'], ['Reset once. Every VAV and CAV zone is without air.']],
      ['sta', I.fan.en && r.Ps < 150, 120, 'H', 'Duct static pressure low', ['duct'], 'Supply duct.', ['Fan at 100 %? Filter blocked?'], ['VAV boxes cannot get their air.']],
      ['filt', I.L > 3, 60, 'H', 'Office AHU filter dirty', ['ahu'], 'Filter.', ['When was it last changed?'], ['Change the filter.']],
      ['sat', I.fan.en && Math.abs(r.Tsa - I.sat) > 3, 300, 'H', 'Office supply air temperature off setpoint', ['ahu'], 'Office AHU coils.', ['Chilled or heating water available?'], ['Check the plant supplies.']],
    ];
    I.Z.forEach((z, i) => {
      const s = sensed(I, i), n = ZD[i].n;
      if (s < -20 || s > 60) L.push(['sf' + i, true, 0, 'U', n + ': temperature sensor fault', ['s' + i], 'Room sensor reads ' + Math.round(s) + ' °C: out of range.', ['Wiring broken or shorted? Sensor knocked off the wall?'], ['Replace or rewire the sensor. Until then the zone has no temperature control.']]);
      else { L.push(['hi' + i, s > 26, 300, 'H', n + ' temperature high (BMS)', ['z' + i], 'Sensor reads ' + f1(s) + ' °C.', ['Is the cooling working: VAV damper, FCU fan and valve, supply air?'], ['Find the cause.']]); L.push(['lo' + i, s < 18, 300, 'H', n + ' temperature low (BMS)', ['z' + i], 'Sensor reads ' + f1(s) + ' °C.', ['Is the heating working?'], ['Find the cause.']]); }
      L.push(['cp' + i, !!I.flags['c' + i] && z.cmp > 600, 0, 'H', 'Helpdesk call: ' + n + ' ' + (z.T > 25.5 ? 'too hot' : 'too cold'), ['z' + i, 's' + i], 'Occupants say it is ' + (z.T > 25.5 ? 'too hot' : 'too cold') + '. The BMS shows ' + zs(I, i) + '.', ['Does the BMS reading match a handheld thermometer in the room?'], ['If they differ, the sensor is wrong. If they match, the plant is.']]);
    });
    [0, 1].forEach((i) => { const z = I.Z[i]; if (I.fan.en && Math.abs(z.meas - z.qsp) > 0.4) L.push(['vf' + i, true, 180, 'H', 'VAV ' + (i + 1) + ' airflow not reaching setpoint', ['vav' + i], 'Wanted ' + f1(z.qsp) + ' m³/s, reads ' + f1(z.meas) + '.', ['Damper actuator moving? Duct static OK?'], ['Check the actuator.']]); });
    [2, 3].forEach((i) => { const z = I.Z[i]; if (z.tray > 80) L.push(['tr' + i, true, 0, z.tray >= 99 ? 'U' : 'H', z.tray >= 99 ? 'Water leak from FCU ' + (i - 1) + ' into the ceiling' : 'FCU ' + (i - 1) + ' drip tray high', ['fcu' + i], ZD[i].n + '.', ['Condensate pump running? Drain blocked?'], ['Fix the pump. Protect the IT and furniture below.']]); });
    if (I.flt.fcu2fan && I.Z[2].cd + I.Z[2].hd > 0.2) L.push(['ff2', true, 60, 'H', 'FCU 1 fan not running', ['fcu2'], 'Fan coil unit 1.', ['Fan motor, fuse, capacitor?'], ['Repair the fan.']]);
    if (I.mode === 'hand' || Object.values(I.acts).some((a) => a.man)) L.push(['man', true, 0, 'H', 'Manual override in the office plant', ['ahu'], 'Something not in Auto.', ['Why?'], ['Return to Auto.']]);
    return L;
  }
  function explain(I) {
    const r = I.r, W = [];
    if (!r.power) W.push('<b class="rd">No power to the office plant.</b> It is on the non-essential board.');
    W.push('The office AHU mixes outside and return air to ' + f1(r.Tmix) + ' °C and supplies it at <b>' + f1(r.Tsa) + ' °C</b> (setpoint ' + I.sat + '). Its fan holds the duct at ' + Math.round(r.Ps) + ' Pa for ' + f1(r.Qt) + ' m³/s.');
    I.Z.forEach((z, i) => { const s = sensed(I, i), d = Math.abs(s - z.T); W.push('<b>' + ZD[i].n + '</b>: real ' + f1(z.T) + ' °C, the BMS reads ' + zs(I, i) + (d > 1 ? ' <b class="rd">(the sensor is wrong)</b>' : '') + '.'); });
    if (I.flt.s2) W.push('Office 3\'s sensor is stuck at 15 °C. The controller thinks the room is cold, so the FCU heats flat out. The BMS shows a cold room while people are too hot.');
    return W;
  }
  function controls(I, mode) {
    const site = mode === 'site', S = I.sup, F = I.flt, tg = (k, l) => ({ t: 'btn', bad: 1, label: l, act: () => F[k], on: () => (F[k] ^= 1) });
    return [
      { label: 'Supplies', items: site ? [{ t: 'h', text: 'From the connected site' }, { t: 'ro', label: 'Outside', get: () => f1(I.r.Tout) + ' °C' }, { t: 'ro', label: 'Chilled water', get: () => f1(I.r.chwT) + ' °C, ' + f1(I.r.flowC) + ' kg/s' }, { t: 'ro', label: 'Heating water', get: () => f1(I.r.lthwT) + ' °C, ' + f1(I.r.flowH) + ' kg/s' }, { t: 'ro', label: 'Occupancy', get: () => (I.r.occ ? 'Working hours' : 'Night') }]
        : [{ t: 'range', label: 'Outside temperature', min: -10, max: 35, get: () => S.Tout, set: (v) => (S.Tout = v), fmt: (v) => v + ' °C' }, { t: 'seg', label: 'Occupancy', opts: [[1, 'Working hours'], [0, 'Night']], get: () => S.occ, set: (v) => (S.occ = +v) }, { t: 'seg', label: 'Chilled water', opts: [[1, 'Available'], [0, 'Lost']], get: () => S.chwOn, set: (v) => (S.chwOn = +v) }, { t: 'seg', label: 'Heating water', opts: [[1, 'Available'], [0, 'Lost']], get: () => S.lthwOn, set: (v) => (S.lthwOn = +v) }] },
      { label: 'Plant', items: [{ t: 'seg', label: 'Office plant', opts: [['auto', 'Auto'], ['off', 'Off']], get: () => I.mode, set: (v) => (I.mode = v) }, { t: 'range', label: 'Room setpoint', min: 18, max: 25, step: 0.5, get: () => I.sp, set: (v) => (I.sp = v), fmt: (v) => v + ' °C' }, { t: 'range', label: 'Supply air setpoint', min: 12, max: 20, get: () => I.sat, set: (v) => (I.sat = v), fmt: (v) => v + ' °C' }, { t: 'range', label: 'Duct static setpoint', min: 100, max: 400, step: 10, get: () => I.ps, set: (v) => (I.ps = v), fmt: (v) => v + ' Pa' }, { t: 'btn', label: 'Reset AHU fan', on: () => { I.fan.trip = 0; I.fan.fail = ''; I.fanTrip = 0; } }] },
      { label: 'Valves', items: SIM.actControls(I, { ac: 'AHU cooling valve', ah: 'AHU heating valve', v0: 'VAV 1 damper', v1: 'VAV 2 damper', r0: 'Radiator 1 valve', r1: 'Radiator 2 valve', c2: 'FCU 1 cooling valve', h2: 'FCU 1 heating valve', c3: 'FCU 2 cooling valve', h3: 'FCU 2 heating valve', rh4: 'CAV reheat valve' }) },
      { label: 'Faults', items: [{ t: 'grid', items: [{ t: 'btn', bad: 1, label: 'AHU fan trip', act: () => I.fanTrip, on: () => (I.fanTrip = 1) }, { t: 'btn', bad: 1, label: 'AHU filter blocked', act: () => I.filt, on: () => (I.filt ^= 1) }, tg('s0', 'Zone 1 sensor reads 3 °C high'), tg('s2', 'Office 3 sensor stuck at 15 °C'), tg('s4', 'Meeting room sensor wire broken'), tg('vav0', 'VAV 1 damper stuck'), tg('vav1fs', 'VAV 2 flow sensor blocked'), tg('fcu2fan', 'FCU 1 fan failed'), tg('fcu3cp', 'FCU 2 condensate pump failed'), tg('cav', 'CAV regulator stuck'), tg('rad1', 'Radiator 2 valve stuck'), { t: 'btn', bad: 1, label: 'Actuator 24 V lost', act: () => I.pwrAct, on: () => (I.pwrAct ^= 1) }] }, { t: 'hint', text: 'Many office faults show up first as a helpdesk call, not a BMS alarm. Compare the BMS sensor value with the real temperature.' }] },
    ];
  }
  const learn = `<h3>How it works</h3><p>The <b>office AHU</b> supplies cool air (about 16 °C) into a duct. Its fan speeds up or slows down to hold the <b>duct static pressure</b>.</p><ul><li>A <b>VAV box</b> (variable air volume) lets in more or less air depending on how warm the room is. It measures its own airflow with a velocity probe and moves its damper to get the flow it wants. Heating comes from <b>perimeter radiators</b>.</li><li>A <b>CAV box</b> (constant air volume) always gives the same airflow. A <b>reheat coil</b> warms the air when the room is cold.</li><li>A <b>fan coil unit</b> (FCU) has its own fan, a chilled-water coil and a heating coil. Condensate from the cooling coil drips into a tray and a small pump lifts it away.</li><li>Every zone has a <b>room temperature sensor</b>. The controller only knows what the sensor tells it.</li></ul><p><b>Click any VAV box, fan coil unit, the CAV box or a room sensor on the drawing to open it in detail.</b></p><h3>Experiments</h3><ol><li>Zone 1 sensor reads 3 °C high: the BMS shows 21 °C, the real room drops to 18 °C, and the helpdesk gets a call.</li><li>Office 3 sensor stuck at 15 °C: the FCU heats flat out. The BMS shows a cold room; people say it is hot.</li><li>Meeting room sensor wire broken: an out-of-range alarm, and the room loses control.</li><li>VAV 2 flow sensor blocked: it reads too little air, so the damper opens much wider than needed: more air, more noise, wasted fan energy. Compare its BMS flow with the real flow in the hover details.</li><li>CAV regulator stuck: far too much air into the meeting room, so the reheat works hard to keep it warm.</li><li>FCU 2 condensate pump failed: on a warm day the tray overflows through the ceiling.</li><li>Office AHU fan trip: every VAV and CAV zone warms up; the FCU offices are fine.</li></ol>`;
  const zones = { ahu: 'r16,36,238,118', duct: 'r250,86,712,28', cav: 'r846,156,68,62', z0: 'r256,226,258,208', z1: 'r516,226,258,208', z4: 'r776,226,208,208', z2: 'r16,446,488,148', z3: 'r516,446,468,148' };
  [0, 1].forEach((i) => { zones['vav' + i] = 'r' + (326 + i * 260) + ',156,140,44'; zones['rad' + i] = 'r' + (266 + i * 260) + ',396,128,28'; });
  [2, 3].forEach((i) => { zones['fcu' + i] = 'r' + ((i === 2 ? 20 : 520) + 226) + ',458,208,104'; });
  [[470, 360], [730, 360], [180, 570], [930, 570], [940, 360]].forEach((p, i) => { zones['s' + i] = 'c' + p[0] + ',' + p[1] + ',22'; });
  const trends = [{ lo: 14, hi: 30, fmt: (v) => v + ' °C', series: I0series() }];
  function I0series() { return [0, 1, 2, 3, 4].map((i) => [ZD[i].n.split(' (')[0], ['var(--cob)', 'var(--red)', 'var(--grn)', 'var(--amb)', '#8a5cf6'][i], (I) => I.Z[i].T]).concat([['Setpoint', 'var(--mut)', (I) => I.sp, 1]]); }
  SIM.UNITS.office = { id: 'office', name: 'Office floor: sensors, VAV, CAV and FCUs', group: 'Ventilation', blurb: 'An office floor with its AHU, two VAV boxes with radiators, two fan coil units, a CAV meeting room, and a temperature sensor in every zone. Find faults the BMS does not see.', make, step, repair, clearHistory, sensed, ZD, view: { wide: 1, svg, draw, tips, gauges, points, alarms, explain, controls, learn, zones, trends } };
})();

