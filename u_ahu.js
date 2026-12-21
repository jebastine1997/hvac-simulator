/* Lab supply AHU (100 % fresh air): fresh-air damper, filter, LTHW heating coil + frost stat, CHW cooling coil + condensate pump, steam humidifier, supply fan with duct static control, and the lab room it serves. */
(function () {
  const { clamp, sq, act, actStep, PI, piStep, lag, cd, eqpc, hx, wFromRH, RHfromW, drive, logOnce, logMsg, f1, pc, base } = SIM;
  const A = 1600, CF = 44.4, RF = 16.7, RC = 20, RD = 11.1, CT = 0.202, KVH = 0.16, KVR = 0.1, KVC = 0.6, CROOM = 3700, VROOM = 600;
  const DN = { fa: 'Fresh-air damper', hv: 'Preheat valve (LTHW)', cv: 'Cooling valve (CHW)', rv: 'Reheat valve (LTHW)', hum: 'Humidifier steam valve' };

  function make() {
    const I = base({ mode: 'auto', fh: 70, sat: 18, ps: 300, rhHi: 60, rhLo: 35,
      fan: drive(), mot: { T: 40 }, acts: { fa: act(1, 0, 30), hv: act(0.2, 1, 40), cv: act(0, 0, 40), rv: act(0.2, 0, 40), hum: act(0, 0, 30) }, piH: PI(0.2), Tamb: 10, preSP: 10,
      piT: PI(0), piP: PI(0.8), piRH: PI(0), piDH: PI(0), L: 0.2, frost: 0, frostT: 0, ice: 0, burst: 0, Tcw: 40, tray: 20, cpOn: 0, overT: 0,
      room: { T: 21, w: 0.008 }, belt: 0, filt: 0, frostFail: 0, cpumpF: 0, drift: 0, smoke: 0, pwrAct: 0,
      sup: { Tout: 10, RHout: 75, lthwT: 75, lthwOn: 1, chwT: 6, chwOn: 1, steamOn: 1, qsp: 2.7, occ: 1, fire: 0 } });
    for (let i = 0; i < 3000; i++) step(I, 0.1, null);
    clearHistory(I);
    return I;
  }
  function clearHistory(I) { I.t = 0; I.log = []; I.flags = {}; I.since = {}; I.hist = []; }

  function step(I, dt, ext) {
    I.t += dt;
    const S = I.sup, fan = I.fan, D = I.acts, r0 = I.r;
    I.Tamb = lag(I.Tamb, S.Tout, dt, 120);
    const X = ext || { Tout: I.Tamb, RHout: S.RHout, power: true, occ: S.occ, fire: S.fire, qsp: S.qsp, steamOK: !!S.steamOn,
      lthw: { T: S.lthwT, flow: S.lthwOn ? KVH * eqpc(D.hv.pos) * sq(60) : 0, flowR: S.lthwOn ? KVR * eqpc(D.rv.pos) * sq(60) : 0 }, chw: { T: S.chwT, flow: S.chwOn ? KVC * eqpc(D.cv.pos) * sq(60) : 0 } };
    if (ext) { Object.assign(S, { Tout: X.Tout, RHout: X.RHout, occ: X.occ, fire: X.fire, qsp: X.qsp }); I.Tamb = X.Tout; }
    const power = X.power !== false, stopCE = !!X.fire || !!I.smoke;
    /* run logic: frost stat and fire C&E are hardwired, so they stop the fan even in Hand */
    if (fan.trip && !fan.fail) fan.fail = 'trip';
    fan.run = I.mode !== 'off' && !fan.fail && !I.frost && !stopCE ? 1 : 0;
    fan.en = fan.run && !fan.trip && D.fa.pos > 0.9 && power ? 1 : 0;
    if (fan.run && !fan.en && power && !fan.trip) { fan.wait += dt; if (fan.wait > 45) fan.fail = 'damper'; } else fan.wait = 0;
    if (fan.en) {
      const ref = I.mode === 'hand' ? I.fh / 100 : piStep(I.piP, I.ps - SIM.sensorRead(I,"ahu","static",r0.ps ?? 0), 0.0006, 6, dt, 0.2, 1);
      fan.spd += clamp(ref - fan.spd, -dt / 15, dt / 15);
    } else { fan.spd = Math.max(0, fan.spd - dt / 10); I.piP.out = 0.6; I.piP.e = 0; }
    /* airflow */
    if (I.filt) I.L = lag(I.L, 9, dt, 60); else I.L += dt * 2e-6;
    const n = I.belt ? 0 : fan.spd, Rup = RF * (1 + I.L) + RC + 1 / cd(D.fa.pos, 1.4) ** 2, Rtot = CF + Rup + RD;
    const Qmax = n > 0 ? sq((A * n * n) / (Rtot + 1 / (CT * CT))) : 0;
    let Q = Math.min(X.qsp, Qmax);
    const Qnat = !fan.en && D.fa.pos > 0.3 && X.Tout < 5 ? 0.15 * D.fa.pos : 0; /* cold air falling through an open damper with the fan off */
    if (!fan.en) Q = Qnat;
    const ps = Math.max(0, A * n * n - Rtot * Q * Q), dpF = RF * (1 + I.L) * Q * Q;
    const fanKW = fan.spd > 0.02 ? (I.belt ? 0.4 * fan.spd : (Q * Math.max(0, A * n * n - CF * Q * Q)) / 0.65 / 1000) : 0;
    if (fan.en && Q < 0.3) { fan.proof += dt; if (fan.proof > 20) fan.fail = 'noflow'; } else fan.proof = 0;
    /* air path */
    const T0 = X.Tout, w0 = wFromRH(T0, X.RHout), Ca = 1.2 * 1.006 * Q;
    const flowH = I.burst ? 0 : X.lthw.flow, TH = X.lthw.T;
    const QH = Q > 0.02 && !I.burst ? hx(5, Ca, 4.19 * flowH, TH, T0) : 0, T1 = Ca > 0 ? T0 + QH / Ca : T0;
    /* water inside the heating coil: can it freeze? */
    let tg, tau; if (flowH > 0.05) { tg = TH - (Ca > 0 ? QH / (2 * 4.19 * flowH) : 0); tau = 20; } else if (Q > 0.02) { tg = T0; tau = 150; } else { tg = 12; tau = 600; }
    I.Tcw = lag(I.Tcw, tg, dt, tau);
    if (!I.burst) { if (I.Tcw < 0) I.ice += (dt * -I.Tcw) / 40; else I.ice = Math.max(0, I.ice - dt * 0.05); if (I.ice >= 100) { I.burst = 1; logMsg(I, 'HEATING COIL BURST: water froze inside the tubes and split them. Hot water is leaking into the AHU'); } }
    if (I.ice > 5) logOnce(I, 'ice', 'Ice forming inside the heating coil');
    if (!I.frostFail && Q > 0.05 && T1 < 4) { I.frostT += dt; if (I.frostT > 5 && !I.frost) { I.frost = 1; logMsg(I, 'Frost stat tripped at ' + f1(T1) + ' °C off the preheat coil: fan stopped, damper shut, heating valve forced open'); } } else I.frostT = 0;
    const flowC = X.chw.flow, TC = X.chw.T;
    const QCs = Q > 0.02 ? hx(10, Ca, 4.19 * flowC, T1, TC) : 0, T2 = Ca > 0 ? T1 - QCs / Ca : T1;
    const w2 = QCs > 0.5 ? Math.min(w0, wFromRH(T2, 95)) : w0, mcond = 1.2 * Q * (w0 - w2), QC = QCs + mcond * 2450;
    const flowR = I.burst ? 0 : X.lthw.flowR, QR = Q > 0.02 ? hx(4, Ca, 4.19 * flowR, TH, T2) : 0, T3 = Ca > 0 ? T2 + QR / Ca : T2;
    const mS = X.steamOK && fan.en && Q > 0.1 ? 0.015 * D.hum.pos : 0, w3 = Q > 0.1 ? w2 + mS / (1.2 * Q) : w2;
    const T4 = Ca > 0 ? T3 + fanKW / Ca : T3, SATm = SIM.sensorRead(I,"ahu","sat",T4 + (I.drift ? 5 : 0));
    /* controls */
    const RHr = SIM.sensorRead(I,"ahu","rh",RHfromW(I.room.T, I.room.w));
    if (fan.en) {
      const u = piStep(I.piT, I.sat - SATm, 0.06, 40, dt, -1, 1);
      D.hv.cmd = I.Tamb < I.preSP + 2 ? piStep(I.piH, I.preSP - SIM.sensorRead(I,"ahu","pre",T1), 0.05, 30, dt, 0, 1) : 0;
      D.rv.cmd = Math.max(0, u); D.cv.cmd = Math.max(0, -u);
      D.cv.cmd = Math.max(D.cv.cmd, piStep(I.piDH, RHr - I.rhHi, 0.05, 60, dt, 0, 1));
      D.hum.cmd = X.steamOK ? piStep(I.piRH, I.rhLo - RHr, 0.05, 60, dt, 0, 1) : 0;
    } else { D.hv.cmd = T0 < 5 ? 1 : 0; D.rv.cmd = 0; D.cv.cmd = 0; D.hum.cmd = 0; I.piT.e = 0; I.piDH.out = 0; I.piRH.out = 0; }
    if (I.frost) D.hv.cmd = 1;
    D.fa.cmd = fan.run ? 1 : 0;
    for (const k in D) { const a=D[k]; const saved=a.man; if((I.frost && (k==='hv'||k==='fa'))||(stopCE&&k==='fa'))a.man=0; actStep(a,dt,I.pwrAct||!power); a.man=saved; }
    /* lab room */
    const occ = X.occ, gains = occ ? 15 : 4, lat = occ ? 0.0015 : 0.0003, Tc = 20;
    I.room.T += ((Ca * (T4 - I.room.T) + gains + 0.4 * (T0 - I.room.T) + 0.36 * (Tc - I.room.T)) * dt) / CROOM;
    I.room.w += ((1.2 * Q * (w3 - I.room.w) + lat + 0.36 * (w0 - I.room.w)) * dt) / (1.2 * VROOM);
    /* condensate tray (8 kg) and pump */
    I.tray += ((mcond / 8) * 100) * dt;
    if (!I.cpumpF) { if (I.tray > 60) I.cpOn = 1; if (I.tray < 20) I.cpOn = 0; } else I.cpOn = 0;
    if (I.cpOn) I.tray -= 0.25 * dt;
    I.tray = clamp(I.tray, 0, 100);
    if (I.tray >= 100) logOnce(I, 'ovf', 'Condensate tray overflowing: water running into the ceiling void below the AHU');
    SIM.motorStep(I.mot, fanKW, 7.5, dt, fan.spd > 0.02);
    if (I.mot.T > 140 && fan.en) { fan.fail = 'ol'; logMsg(I, 'Supply fan motor overload trip'); }
    const RHs = Q > 0.05 ? RHfromW(T4, w3) : RHfromW(I.room.T, I.room.w), RHn = RHfromW(I.room.T, I.room.w);
    if (I.room.T > 28) logOnce(I, 'hot', 'Lab above 28 °C: temperature excursion for GxP areas and sensitive work');
    if (I.room.T > 32) logOnce(I, 'vhot', 'Lab above 32 °C: unsafe working temperature, stop work');
    if (I.room.T < 15) logOnce(I, 'cold', 'Lab below 15 °C: too cold to work, risk of condensation on cold surfaces');
    if (RHn > 75) logOnce(I, 'wet', 'Lab humidity above 75 %: condensation and mould risk');
    if (RHn < 20) logOnce(I, 'dry', 'Lab humidity below 20 %: static risk for sensitive equipment');
    I.r = { Q, Qmax, qsp: X.qsp, ps, dpF, fanKW, T0, T1, T2, T3, T4, QR, flowR, SATm, RHs, Tr: I.room.T, RHr: RHn, QH: QH + QR, QHp: QH, QC, mcond, mS, kvH: I.burst ? 0 : KVH * eqpc(D.hv.pos) + KVR * eqpc(D.rv.pos), kvHp: KVH * eqpc(D.hv.pos), kvR: KVR * eqpc(D.rv.pos), kvC: KVC * eqpc(D.cv.pos), flowH, flowC, TH, TC, steamOK: X.steamOK, power, stopCE, leak: I.burst && !I.coilIso ? 0.5 : 0, Tcw: I.Tcw };
  }
  function repair(I) {
    Object.assign(I, { coilIso: 0, jobs: [], frost: 0, frostT: 0, ice: 0, burst: 0, tray: 20, belt: 0, filt: 0, L: 0.2, frostFail: 0, cpumpF: 0, drift: 0, smoke: 0, pwrAct: 0, flags: {}, Tcw: 30 });
    I.mot.T = 40; const f = I.fan; f.trip = 0; f.fail = ''; f.wait = 0; f.proof = 0; for (const k in I.acts) I.acts[k].stuck = 0;
  }

  /* ================= view ================= */
  const tcol = (T) => { const x = clamp((T + 10) / 50, 0, 1); return `hsl(${Math.round(220 - 220 * x)},75%,${55 - 8 * Math.abs(x - 0.5)}%)`; };
  const fanSt = (I) => { const f = I.fan; return f.fail === 'trip' ? 'VSD TRIPPED' : f.fail === 'noflow' ? 'FAILED: no airflow' : f.fail === 'damper' ? 'FAILED: damper not open' : f.fail === 'ol' ? 'TRIPPED: overload' : I.frost ? 'STOPPED: frost stat' : I.r.stopCE ? 'STOPPED: fire alarm' : !I.r.power && f.run ? 'NO POWER' : f.en ? 'Running ' + pc(f.spd) : f.run ? 'Starting: damper opening' : I.mode === 'off' ? 'Off' : 'Stopped'; };
  const coil = (x, col, fill) => `<rect x="${x}" y="150" width="48" height="88" fill="${fill}" stroke="${col}" stroke-width="2"/>${[0, 1, 2, 3].map((k) => `<line x1="${x + 8 + k * 10}" y1="154" x2="${x + 8 + k * 10}" y2="234" stroke="${col}" stroke-width="2"/>`).join('')}`;
  const valve = (x, y) => `<rect x="${x - 14}" y="${y}" width="28" height="18" fill="var(--bg)" stroke="var(--ink)"/><path d="M${x - 14} ${y} L${x + 14} ${y + 18} M${x - 14} ${y + 18} L${x + 14} ${y}" stroke="var(--ink)" stroke-width="2"/>`;
  const svg = () => `<svg viewBox="0 0 1000 600" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Lab supply air handling unit: fresh-air damper, filter, preheat coil, frost stat, cooling coil with condensate tray and pump, reheat coil, steam humidifier, supply fan and the lab it serves">
 <g data-tip="out"><rect x="10" y="150" width="80" height="120" rx="6" fill="var(--zone)" stroke="var(--ink)"/><text x="50" y="180" text-anchor="middle">Outside</text><text id="tout" x="50" y="208" text-anchor="middle" class="m"></text><text id="rhout" x="50" y="230" text-anchor="middle" class="m"></text></g>
 <rect x="100" y="140" width="660" height="150" rx="6" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/>
 <g id="air">${[[100, 55], [155, 70], [225, 90], [315, 70], [385, 60], [445, 315]].map(([x, w]) => `<rect class="ab" x="${x}" y="246" width="${w}" height="10" fill="#ccc"/>`).join('')}</g>
 <g data-tip="fa"><rect x="112" y="150" width="34" height="88" fill="var(--zone)" stroke="var(--ink)"/><g id="fab">${[164, 184, 204, 224].map((y) => `<line x1="117" y1="${y}" x2="141" y2="${y}" stroke="var(--ink)" stroke-width="3" style="transform-box:fill-box;transform-origin:center"/>`).join('')}</g><text x="129" y="278" text-anchor="middle" class="m s">damper</text></g>
 <g data-tip="filt"><rect x="160" y="150" width="56" height="88" fill="var(--zone)" stroke="var(--ink)"/><path id="filtp" d="M166 154 L210 168 L166 182 L210 196 L166 210 L210 224 L166 236" fill="none" stroke="var(--ink)" stroke-width="2"/><text x="188" y="278" text-anchor="middle" class="m s">filter</text><text id="dpf" x="188" y="306" text-anchor="middle" class="s"></text></g>
 <g data-tip="hc"><g id="hcr">${coil(232, 'var(--hot)', '#ffd9cf')}</g><g id="icec"></g><text x="256" y="278" text-anchor="middle" class="m s">preheat</text></g>
 <g data-tip="frost"><circle cx="298" cy="194" r="9" fill="var(--cob)"/><text x="298" y="166" text-anchor="middle" class="m s">frost</text><text id="t1" x="298" y="232" text-anchor="middle" class="s"></text></g>
 <g data-tip="cc">${coil(318, 'var(--cold)', '#d6e8ff')}<text x="342" y="278" text-anchor="middle" class="m s">cooling</text></g>
 <g data-tip="rc">${coil(390, 'var(--hot)', '#ffe7df')}<text x="414" y="278" text-anchor="middle" class="m s">reheat</text></g>
 <g data-tip="tray"><rect x="312" y="292" width="62" height="16" fill="var(--zone)" stroke="var(--ink)"/><rect id="trayw" x="313" y="300" width="60" height="7" fill="var(--air)"/><line x1="342" y1="308" x2="342" y2="340" stroke="var(--ink)" stroke-width="2"/><circle id="cpump" cx="342" cy="352" r="13" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="362" y="356" class="m s">condensate pump</text><g id="drips"></g></g>
 <g data-tip="hum"><rect x="452" y="150" width="48" height="88" fill="var(--zone)" stroke="var(--stm)"/><line x1="456" y1="194" x2="496" y2="194" stroke="var(--stm)" stroke-width="4"/><g id="steamp"></g><text x="476" y="278" text-anchor="middle" class="m s">humidifier</text></g>
 <g data-tip="fan"><circle cx="575" cy="194" r="40" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><g id="imp" class="spin">${[0, 60, 120, 180, 240, 300].map((a) => `<line x1="575" y1="194" x2="${(575 + 34 * Math.cos((a * Math.PI) / 180)).toFixed(1)}" y2="${(194 + 34 * Math.sin((a * Math.PI) / 180)).toFixed(1)}" stroke="var(--ink)" stroke-width="4"/>`).join('')}</g><circle id="fheat" cx="575" cy="194" r="40" fill="#ff3b1f" opacity="0"/><text x="575" y="278" text-anchor="middle" class="m s">supply fan</text><text id="fst" x="575" y="306" text-anchor="middle" class="s"></text></g>
 <g data-tip="sat"><circle cx="660" cy="194" r="9" fill="var(--cob)"/><text x="660" y="166" text-anchor="middle" class="m s">SAT</text><text id="sat" x="660" y="232" text-anchor="middle" class="s"></text></g>
 <g data-tip="ps"><circle cx="724" cy="194" r="9" fill="var(--cob)"/><text x="724" y="166" text-anchor="middle" class="m s">static</text><text id="pst" x="724" y="232" text-anchor="middle" class="s"></text></g>
 <path data-tip="duct" d="M760 175 H880 V360" fill="none" stroke="var(--ink)" stroke-width="22" stroke-linejoin="round" opacity=".18"/>
 <path data-tip="duct" id="dflow" d="M760 175 H880 V360" fill="none" stroke="var(--air)" stroke-width="4" class="flow"/>
 <text data-tip="duct" id="qtx" x="780" y="160" class="s"></text>
 <g data-tip="room"><rect x="740" y="360" width="250" height="200" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><rect id="roomf" x="742" y="362" width="246" height="196" fill="#ff7a00" opacity="0"/><text x="752" y="386">Lab</text><text id="rT" x="752" y="420" style="font-size:26px"></text><text id="rRH" x="752" y="450" class="m"></text><text id="rst" x="752" y="476" class="s"></text>
 ${[880, 930].map((x) => `<g stroke="var(--ink)" stroke-width="3" fill="none"><circle cx="${x}" cy="500" r="8" fill="var(--ink)"/><line x1="${x}" y1="508" x2="${x}" y2="534"/><line x1="${x - 9}" y1="518" x2="${x + 9}" y2="518"/><line x1="${x}" y1="534" x2="${x - 7}" y2="552"/><line x1="${x}" y1="534" x2="${x + 7}" y2="552"/></g>`).join('')}</g>
 <g data-tip="lthw"><path d="M200 46 H414 V150 M250 46 V150 M262 150 V60 H426 V150" stroke="var(--hot)" stroke-width="4" fill="none"/>${valve(250, 88)}${valve(414, 100)}<text x="110" y="40" class="s">LTHW from boiler plant</text><text id="hvt" x="232" y="104" class="s" text-anchor="end"></text><text id="rvt" x="432" y="132" class="s"></text></g>
 <g data-tip="chw"><path d="M336 20 V150 M348 150 V20" stroke="var(--cold)" stroke-width="4" fill="none"/>${valve(342, 118)}<text x="356" y="16" class="s">CHW from chiller plant</text><text id="cvt" x="356" y="136" class="s"></text></g>
 <g data-tip="steam"><path d="M476 70 V150" stroke="var(--stm)" stroke-width="5" fill="none"/>${valve(476, 92)}<text x="496" y="80" class="s">Steam from steam boiler</text><text id="hut" x="496" y="106" class="s"></text></g>
 <g id="burstg" data-tip="hc"></g>
 <text id="frosttx" x="430" y="340" text-anchor="middle" style="fill:var(--red)"></text>
 <g class="hl" pointer-events="none"></g>
</svg>`;
  function draw(I, q) {
    const r = I.r, D = I.acts;
    q('tout').textContent = f1(r.T0) + ' °C'; q('rhout').textContent = Math.round(I.sup.RHout) + ' %RH';
    const temps = [r.T0, r.T0, r.T1, r.T2, r.T3, r.T4];
    q('air').querySelectorAll('.ab').forEach((b, i) => { b.setAttribute('fill', r.Q > 0.05 ? tcol(temps[i]) : '#999'); b.setAttribute('opacity', r.Q > 0.05 ? 1 : 0.3); });
    q('fab').querySelectorAll('line').forEach((l) => (l.style.transform = 'rotate(' + (D.fa.pos * 80 - 0) + 'deg)'));
    q('filtp').setAttribute('stroke', r.dpF > 250 ? 'var(--red)' : '#7a6a4a'); q('filtp').setAttribute('stroke-width', 2 + Math.min(I.L, 4));
    q('dpf').textContent = Math.round(r.dpF) + ' Pa';
    q('icec').innerHTML = I.ice > 2 ? [0, 1, 2, 3].map((k) => `<path d="M${238 + k * 10} ${170 + (k % 2) * 30} l6 6 m-6 0 l6 -6 m-3 -2 v10" stroke="#fff" stroke-width="2"/>`).join('') : '';
    q('hcr').firstChild.setAttribute('fill', I.burst ? '#ffb3b0' : I.ice > 2 ? '#e6f4ff' : '#ffd9cf');
    q('t1').textContent = r.Q > 0.05 ? f1(r.T1) + ' °C' : '';
    q('trayw').setAttribute('width', 62 * I.tray / 100); q('trayw').setAttribute('fill', I.tray > 80 ? 'var(--red)' : 'var(--air)');
    q('cpump').setAttribute('fill', I.cpumpF ? 'var(--red)' : I.cpOn ? 'var(--grn)' : 'var(--zone)');
    q('drips').innerHTML = I.tray >= 99 ? '<path d="M322 312 v20 M332 314 v24 M352 312 v18" stroke="var(--air)" stroke-width="3" class="flow"/><text x="300" y="400" style="fill:var(--red)" class="s">overflowing</text>' : '';
    q('steamp').innerHTML = r.mS > 0.0005 ? [0, 1, 2].map((k) => `<circle cx="${462 + k * 14}" cy="${184 - k * 4}" r="${4 + k}" fill="#bbb" opacity=".7"/>`).join('') : '';
    const imp = q('imp'); imp.style.animationPlayState = I.fan.spd > 0.02 ? 'running' : 'paused'; imp.style.animationDuration = 0.25 + (1 - Math.min(I.fan.spd, 1)) * 1.5 + 's';
    q('fheat').setAttribute('opacity', clamp((I.mot.T - 70) / 110, 0, 0.6).toFixed(2));
    q('fst').textContent = fanSt(I) + (I.belt && I.fan.spd > 0.02 ? ' (belt snapped)' : ''); q('fst').style.fill = I.fan.fail || I.frost ? 'var(--red)' : 'var(--ink)';
    q('sat').textContent = r.Q > 0.05 ? f1(r.SATm) + ' °C' : '–'; q('pst').textContent = Math.round(r.ps) + ' Pa';
    q('dflow').style.opacity = r.Q > 0.05 ? 1 : 0; q('dflow').setAttribute('stroke', r.Q > 0.05 ? tcol(r.T4) : 'var(--air)');
    q('qtx').textContent = f1(r.Q) + ' of ' + f1(r.qsp) + ' m³/s'; q('qtx').style.fill = r.Q < r.qsp * 0.85 ? 'var(--red)' : 'var(--ink)';
    q('rT').textContent = f1(r.Tr) + ' °C'; q('rRH').textContent = Math.round(r.RHr) + ' %RH';
    q('rT').style.fill = r.Tr > 28 || r.Tr < 15 ? 'var(--red)' : r.Tr > 26 || r.Tr < 17 ? 'var(--amb)' : 'var(--ink)';
    q('roomf').setAttribute('opacity', r.Tr > 26 ? clamp((r.Tr - 26) / 20, 0, 0.35) : r.Tr < 17 ? 0 : 0);
    q('rst').textContent = r.Tr > 32 ? 'UNSAFE: too hot to work' : r.Tr > 28 ? 'Temperature excursion' : r.Tr < 15 ? 'Too cold' : r.RHr > 75 ? 'Condensation risk' : r.RHr < 20 ? 'Too dry: static risk' : 'Comfortable';
    q('rst').style.fill = q('rst').textContent === 'Comfortable' ? 'var(--grn)' : 'var(--red)';
    q('rvt').textContent = pc(D.rv.pos); q('hvt').textContent = pc(D.hv.pos); q('cvt').textContent = pc(D.cv.pos); q('hut').textContent = pc(D.hum.pos) + (r.steamOK ? '' : ' · NO STEAM');
    q('burstg').innerHTML = I.burst ? '<path d="M238 240 q4 30 -6 60 M256 240 q-4 34 4 70 M274 240 q4 30 -2 56" stroke="var(--hot)" stroke-width="3" fill="none" class="flow"/><text x="256" y="330" text-anchor="middle" style="fill:var(--red)">COIL BURST</text>' : '';
    q('frosttx').textContent = I.frost ? 'FROST STAT TRIPPED' : I.r.stopCE ? 'STOPPED BY FIRE ALARM' : '';
  }
  const actSt = (a) => 'Command ' + pc(a.cmd) + ' · feedback ' + pc(a.pos) + (a.stuck ? ' · STUCK' : '') + (a.man ? ' · MANUAL' : '');
  function tips(I) {
    const r = I.r, D = I.acts;
    return {
      out: ['Outside air', 'This lab AHU uses 100 % fresh air: nothing is recirculated, because lab air can be contaminated. So it has to heat, cool, dry or humidify whatever the weather brings.', () => f1(r.T0) + ' °C, ' + Math.round(I.sup.RHout) + ' %RH'],
      fa: ['Fresh-air damper', 'Opens before the fan starts, and shuts when the fan stops or the frost stat trips, so freezing air cannot fall through the coils.', () => actSt(D.fa)],
      filt: ['Filter', 'Cleans the incoming air. As it gets dirty, its pressure drop rises, the fan works harder, and eventually the airflow falls. A typical change point is about 250 Pa at full flow.', () => Math.round(r.dpF) + ' Pa now · loading ' + Math.round(I.L * 100) + ' %'],
      hc: ['Preheat coil (LTHW)', 'Hot water from the boiler plant lifts freezing outside air to about ' + I.preSP + ' °C before the cooling coil. In winter, if the water stops flowing while freezing air passes over it, the water inside freezes, expands and splits the tubes.', () => (I.burst ? 'BURST · leaking' : 'Heat ' + f1(r.QH) + ' kW · water in coil ' + f1(r.Tcw) + ' °C · ice ' + Math.round(I.ice) + ' %')],
      frost: ['Frost stat', 'A hardwired safety thermostat after the heating coil. Below 4 °C for 5 s, it stops the fan, shuts the fresh-air damper and forces the heating valve open, to save the coil. It latches until someone resets it.', () => (I.frostFail ? 'FAILED (will not trip)' : I.frost ? 'TRIPPED' : 'Healthy') + ' · air off coil ' + f1(r.T1) + ' °C'],
      rc: ['Reheat coil (LTHW)', 'Warms the air back up after the cooling coil. In summer the cooling coil over-cools the air to dry it, and the reheat brings it back to the supply setpoint. The supply temperature loop controls it.', () => 'Valve ' + pc(D.rv.pos) + ' · heat ' + f1(r.QR) + ' kW · air leaving ' + f1(r.T3) + ' °C'],
      cc: ['Cooling coil (CHW)', 'Chilled water cools the air. If the coil is colder than the air\'s dew point, water condenses out, which is how the AHU dries the air.', () => 'Cooling ' + f1(r.QC) + ' kW · condensing ' + (r.mcond * 3600).toFixed(0) + ' kg/h'],
      tray: ['Drain tray and condensate pump', 'Water from the cooling coil drips into the tray. A float switch starts the pump to lift it away. If the pump fails, the tray overflows into the ceiling below.', () => 'Tray ' + Math.round(I.tray) + ' % full · pump ' + (I.cpumpF ? 'FAILED' : I.cpOn ? 'running' : 'off')],
      hum: ['Steam humidifier', 'Injects clean steam when the lab is too dry (static damage, cracking samples). Needs steam from the steam boiler.', () => actSt(D.hum) + (r.steamOK ? '' : ' · NO STEAM')],
      fan: ['Supply fan', 'Pushes air down the duct to the lab. Its speed is controlled to hold the duct static pressure, so the lab VAV box always has enough pressure to deliver its airflow.', () => fanSt(I) + ' · ' + f1(r.fanKW) + ' kW · motor ' + Math.round(I.mot.T) + ' °C'],
      sat: ['Supply air temperature sensor', 'The temperature loop controls the heating and cooling valves to hold this reading at the setpoint. If it reads wrong, the controller heats or cools wrongly.', () => 'Reads ' + f1(r.SATm) + ' °C' + (I.drift ? ' (reading 5 °C high)' : '') + ' · true ' + f1(r.T4) + ' °C'],
      ps: ['Duct static pressure sensor', 'The fan speed loop holds this at its setpoint. If the filter blocks, the fan cannot hold it, even at full speed.', () => Math.round(r.ps) + ' Pa (setpoint ' + I.ps + ')'],
      duct: ['Supply duct to the lab', 'Supply air goes down to the lab. In the connected site, the target airflow tracks the Strobic exhaust, so the lab stays slightly negative.', () => f1(r.Q) + ' of ' + f1(r.qsp) + ' m³/s target'],
      room: ['Lab', 'The lab gains heat from equipment and people. The AHU must remove it in summer, and warm the lab in winter. Many labs and GxP areas must stay between 18 and 25 °C.', () => f1(r.Tr) + ' °C · ' + Math.round(r.RHr) + ' %RH'],
      lthw: ['LTHW supply', 'Low-temperature hot water from the boiler plant, feeding the preheat and reheat coils through their own valves.', () => f1(r.TH) + ' °C · preheat ' + f1(r.flowH) + ' kg/s · reheat ' + f1(r.flowR) + ' kg/s'],
      chw: ['Chilled water supply', 'Chilled water from the chiller plant. The cooling valve sets how much flows through the coil. If the water is warm or not flowing, the AHU cannot cool or dry the air.', () => f1(r.TC) + ' °C · ' + f1(r.flowC) + ' kg/s · valve ' + pc(D.cv.pos)],
      steam: ['Steam supply', 'Steam from the steam boiler for the humidifier.', () => (r.steamOK ? 'Available' : 'NOT AVAILABLE') + ' · valve ' + pc(D.hum.pos)],
    };
  }
  function gauges(I) {
    const r = I.r, lv = (x, w, d) => (x >= d ? 2 : x >= w ? 1 : 0);
    return [
      ['gS', 'Supply air', r.Q > 0.05 ? f1(r.T4) + ' °C' : 'no airflow', clamp((r.T4 + 5) / 40, 0, 1), r.Q < 0.05 ? 1 : Math.abs(r.T4 - I.sat) > 3 ? 1 : 0, 'Supply air temperature', 'What leaves the AHU. The setpoint is ' + I.sat + ' °C.'],
      ['gT', 'Lab temp', f1(r.Tr) + ' °C', clamp((r.Tr - 10) / 25, 0, 1), r.Tr > 28 || r.Tr < 15 ? 2 : r.Tr > 26 || r.Tr < 17 ? 1 : 0, 'Lab temperature', 'Typical lab and GxP limits are 18 to 25 °C. Above 28 °C is an excursion, and above 32 °C is unsafe to work in.'],
      ['gH', 'Lab RH', Math.round(r.RHr) + ' %', r.RHr / 100, r.RHr > 75 || r.RHr < 20 ? 2 : r.RHr > 65 || r.RHr < 30 ? 1 : 0, 'Lab relative humidity', 'Normally 35 to 60 %. Too high means condensation and mould. Too low means static and dried-out samples.'],
      ['gQ', 'Airflow', Math.round((100 * r.Q) / Math.max(r.qsp, 0.1)) + ' %', r.Q / Math.max(r.qsp, 0.1), r.Q < r.qsp * 0.6 ? 2 : r.Q < r.qsp * 0.85 ? 1 : 0, 'Supply airflow against target', f1(r.Q) + ' of ' + f1(r.qsp) + ' m³/s.'],
      ['gF', 'Filter', Math.round(r.dpF) + ' Pa', r.dpF / 400, lv(r.dpF, 250, 400), 'Filter pressure drop', 'Rises as the filter loads with dirt. Change it at about 250 Pa.'],
      ['gI', 'Coil ice', I.burst ? 'BURST' : Math.round(I.ice) + ' %', I.burst ? 1 : I.ice / 100, I.burst ? 2 : lv(I.ice, 1, 30), 'Ice inside the heating coil', 'Builds up when the water in the coil is below 0 °C. At 100 %, the tubes split.'],
      ['gC', 'Drain tray', Math.round(I.tray) + ' %', I.tray / 100, lv(I.tray, 80, 99), 'Condensate drain tray level', 'The pump starts at 60 % and stops at 20 %. At 100 %, water overflows.'],
      ['gM', 'Fan motor', Math.round(I.mot.T) + ' °C', I.mot.T / 180, lv(I.mot.T, 110, 140), 'Supply fan motor temperature', 'About 60 °C is normal. The overload trips at 140 °C.'],
    ];
  }
  function points(I) {
    const r = I.r, D = I.acts;
    return [['Mode', I.mode.toUpperCase()], ['Supply fan', fanSt(I)], ['Fan speed', pc(I.fan.spd)], ['Fan power', f1(r.fanKW) + ' kW'], ['Duct static', Math.round(r.ps) + ' Pa'], ['Static setpoint', I.ps + ' Pa'], ['Supply airflow', f1(r.Q) + ' m³/s'], ['Airflow target', f1(r.qsp) + ' m³/s'], ['Filter dP', Math.round(r.dpF) + ' Pa'], ['Outside', f1(r.T0) + ' °C / ' + Math.round(I.sup.RHout) + ' %'], ['Off heating coil', f1(r.T1) + ' °C'], ['Off cooling coil', f1(r.T2) + ' °C'], ['Supply air (BMS)', f1(r.SATm) + ' °C'], ['SAT setpoint', I.sat + ' °C'], ['Fresh-air damper', pc(D.fa.pos)], ['Preheat valve', pc(D.hv.pos)], ['Reheat valve', pc(D.rv.pos)], ['Cooling valve', pc(D.cv.pos)], ['Humidifier valve', pc(D.hum.pos)], ['Heating output', f1(r.QH) + ' kW'], ['Cooling output', f1(r.QC) + ' kW'], ['Lab temperature', f1(r.Tr) + ' °C'], ['Lab humidity', Math.round(r.RHr) + ' %'], ['Frost stat', I.frost ? 'TRIPPED' : 'Normal'], ['Drain tray', Math.round(I.tray) + ' %']];
  }
  function alarms(I) {
    const r = I.r, D = I.acts, f = I.fan;
    const L = [
      ['off', I.mode === 'off', 0, 'H', 'AHU switched off', ['fan'], 'Supply fan control mode.', ['Was it switched off on purpose, under a permit to work?'], ['If not, set it back to Auto. The lab gets no fresh air or temperature control.']],
      ['pwr', !r.power, 0, 'U', 'AHU has no power', ['fan'], 'Supply fan motor supply.', ['Mains failure? Has the generator started? Is the AHU on the essential supply?'], ['Follow the power failure procedure. Check the fan restarts when power returns.']],
      ['ce', r.stopCE && !I.smoke, 0, 'H', 'AHU stopped by the fire alarm (cause and effect)', ['fan'], 'Fire alarm interface signal to the AHU.', ['Is there a real fire? Check the fire panel.'], ['Leave it stopped until the fire alarm is reset. It restarts by itself afterwards: check that it does.']],
      ['smk', !!I.smoke, 0, 'U', 'Smoke detected in the supply duct', ['fan', 'duct'], 'Duct smoke detector after the supply fan.', ['Burning smell? A hot fan motor or belt? A fire outside near the intake?'], ['Do not restart until the cause is found. Call the fire team if there is any sign of fire.']],
      ['frost', !!I.frost, 0, 'U', 'Frost stat tripped', ['frost', 'hc'], 'Frost stat after the heating coil. The AHU is stopped and the lab has no supply air.', ['Is LTHW reaching the coil: boilers running, pumps on, heating valve opening?', 'Was the heating valve stuck, or the water too cool?'], ['Restore the heating water first. Then reset the frost stat and restart the AHU.', 'Do not bypass the frost stat: it is protecting the coil.']],
      ['ice', I.ice > 5 && !I.burst, 0, 'U', 'Heating coil freezing', ['hc'], 'Water inside the heating coil is below 0 °C. Ice is building up: ' + Math.round(I.ice) + ' %.', ['Is freezing air still passing over the coil: damper open, fan running, frost stat failed?', 'Is hot water flowing through the coil?'], ['Stop the airflow over the coil now: stop the fan and shut the fresh-air damper.', 'Get hot water flowing through the coil.']],
      ['burst', !!I.burst, 0, 'U', 'Heating coil burst: water leaking', ['hc'], 'The heating coil has split. Hot water is leaking into the AHU, and the heating system is losing water and pressure.', ['How much water? Is it reaching electrics or the floor below?'], ['Isolate the coil (valves on the LTHW flow and return) and contain the leak.', 'Tell your supervisor. The coil must be replaced, and the boilers may lock out on low pressure.']],
      ['fan', f.fail === 'trip' || f.fail === 'ol', 0, 'U', 'Supply fan ' + (f.fail === 'ol' ? 'motor overload trip' : 'VSD trip'), ['fan'], 'Supply fan VSD and motor.', ['VSD fault code? Motor hot? Isolator on?'], ['Reset once, if the cause is clear. If it trips again, raise an urgent job.']],
      ['nf', f.fail === 'noflow', 0, 'U', 'Supply fan airflow failure', ['fan'], 'The motor is running, but the airflow switch proves no flow.', ['Snapped belt? Damper shut? Filter fully blocked?'], ['Fix the cause, then reset. The lab has no supply air until then.']],
      ['df', f.fail === 'damper', 0, 'U', 'Fresh-air damper failed to open', ['fa'], 'Fresh-air damper end switch.', ['Actuator power, linkage, ice on the blades?'], ['Raise a job, then reset.']],
      ['filt', r.dpF > 250, 30, r.dpF > 400 ? 'U' : 'H', 'Filter dirty: ' + Math.round(r.dpF) + ' Pa', ['filt'], 'AHU filter section.', ['Is it simply due for change, or blocked by something (leaves, debris)?'], ['Book a filter change. Above 400 Pa the lab will not get its airflow.']],
      ['air', f.en && r.Q < r.qsp * 0.85, 60, 'H', 'Lab not getting enough supply air', ['duct', 'fan'], 'Supply airflow ' + f1(r.Q) + ' of ' + f1(r.qsp) + ' m³/s.', ['Fan at 100 %? Filter blocked? Damper not fully open?'], ['Fix the restriction. In the connected site, low supply also upsets the lab pressure.']],
      ['sat', f.en && Math.abs(r.T4 - I.sat) > 3, 180, 'H', 'Supply air temperature off setpoint', ['sat'], 'Supply air ' + f1(r.T4) + ' °C against ' + I.sat + ' °C.', ['Are LTHW and CHW available at the right temperature?', 'Are the valves moving? Is the sensor reading correctly?'], ['Restore the water supply, or free the stuck valve.']],
      ['hot', r.Tr > 26, 60, r.Tr > 28 ? 'U' : 'H', r.Tr > 32 ? 'Lab dangerously hot: ' + f1(r.Tr) + ' °C' : 'Lab too hot: ' + f1(r.Tr) + ' °C', ['room'], 'The lab.', ['Is the AHU running? Is chilled water available? Is the cooling valve open?'], ['Restore cooling. Above 28 °C, tell the lab manager: GxP areas need an excursion report. Above 32 °C, stop work.']],
      ['cold', r.Tr < 17, 60, r.Tr < 15 ? 'U' : 'H', 'Lab too cold: ' + f1(r.Tr) + ' °C', ['room'], 'The lab.', ['Is the AHU heating? Is LTHW available? Frost stat tripped? Sensor reading high?'], ['Restore heating. Tell the lab users.']],
      ['wet', r.RHr > 65, 120, r.RHr > 75 ? 'U' : 'H', 'Lab humidity high: ' + Math.round(r.RHr) + ' %', ['room', 'cc'], 'The lab.', ['Is the cooling coil cold enough to dry the air (chilled water available)?'], ['Restore chilled water. Watch for condensation on cold surfaces.']],
      ['dry', r.RHr < 30, 120, r.RHr < 20 ? 'U' : 'H', 'Lab humidity low: ' + Math.round(r.RHr) + ' %', ['room', 'hum'], 'The lab.', ['Is steam available? Is the humidifier valve opening?'], ['Restore steam. Warn users about static-sensitive work.']],
      ['tray', I.tray > 80, 0, I.tray >= 99 ? 'U' : 'H', I.tray >= 99 ? 'Condensate tray overflowing' : 'Condensate tray high level', ['tray'], 'Cooling coil drain tray and condensate pump.', ['Is the pump running? Is its float stuck? Is the discharge pipe blocked?'], ['Fix or replace the pump. Check the ceiling below for water damage.']],
      ['nolthw', f.en && D.hv.pos > 0.5 && (r.TH < 40 || r.flowH < 0.05) && !I.burst, 60, 'H', 'No heating water at the AHU', ['lthw', 'hc'], 'LTHW supply from the boiler plant.', ['Are the boilers running? Are the LTHW pumps on?'], ['Restore the boiler plant. In winter, watch for a frost trip.']],
      ['nochw', f.en && D.cv.pos > 0.5 && (r.TC > 12 || r.flowC < 0.1), 60, 'H', 'No chilled water at the AHU', ['chw', 'cc'], 'CHW supply from the chiller plant.', ['Are the chillers running? Are the CHW pumps on?'], ['Restore the chiller plant. The lab will warm up and get humid.']],
      ['nostm', D.hum.cmd > 0.3 && !r.steamOK, 60, 'H', 'No steam for the humidifier', ['steam', 'hum'], 'Steam supply from the steam boiler.', ['Is the steam boiler running and at pressure?'], ['Restore the steam boiler.']],
      ['mt', I.mot.T > 110 && f.en, 0, 'H', 'Supply fan motor running hot', ['fan'], 'Motor at ' + Math.round(I.mot.T) + ' °C.', ['Fan in Hand at full speed against a low resistance?'], ['Reduce the load.']],
    ];
    Object.keys(DN).forEach((k) => { const a = D[k]; L.push(['dis' + k, a.dt > 30, 0, 'H', DN[k] + ' not following its command', [k === 'fa' ? 'fa' : k === 'hv' ? 'lthw' : k === 'cv' ? 'chw' : 'hum'], DN[k] + ' actuator.', ['Command ' + pc(a.cmd) + ', but feedback ' + pc(a.pos) + '.', 'Actuator power, linkage, seized valve or damper?'], ['Raise a job for the controls engineer.']]); });
    const man = Object.keys(D).filter((k) => D[k].man).map((k) => DN[k]); if (I.mode === 'hand') man.push('Supply fan in Hand');
    L.push(['man', man.length > 0, 0, 'H', 'Manual override active', ['fan'], man.join(', ') + '.', ['Who set it, and why?'], ['Return to Auto as soon as it is safe.']]);
    return L;
  }
  function explain(I) {
    const r = I.r, D = I.acts, W = [], f = I.fan;
    if (I.burst) W.push('<b class="rd">The heating coil has burst.</b> Freezing air passed over the coil while the water inside was not flowing. It froze, expanded and split the tubes. Hot water is now leaking, and in the connected site the boiler plant loses pressure.');
    else if (I.ice > 5) W.push('<b class="rd">The water inside the heating coil is freezing</b> (' + Math.round(I.ice) + ' % ice). ' + (I.frostFail ? 'The frost stat has failed, so nothing is stopping the cold air.' : 'Cold air is still reaching the coil.'));
    if (I.frost) W.push('<b>The frost stat has tripped.</b> Air off the heating coil fell below 4 °C. The fan is stopped, the damper is shut, and the heating valve is forced open to protect the coil. The lab has no supply air until someone restores heating and resets it.');
    if (r.stopCE) W.push(I.smoke ? '<b>Smoke in the supply duct</b> has stopped the AHU.' : '<b>The fire alarm has stopped the AHU</b> (cause and effect), so it does not feed air to a fire or spread smoke.');
    if (!r.power) W.push('<b>No power to the AHU.</b>');
    if (f.fail) W.push('The supply fan has <b>failed</b> (' + { trip: 'VSD trip', noflow: 'no airflow' + (I.belt ? ': the belt has snapped, so the motor spins but the fan does not' : ''), damper: 'damper did not open', ol: 'motor overload' }[f.fail] + ').');
    if (f.en) {
      W.push('Outside air at <b>' + f1(r.T0) + ' °C</b> is ' + (r.QH > 1 ? 'preheated to ' + f1(r.T1) + ' °C (' + f1(r.QHp) + ' kW)' : 'not heated') + (r.QC > 1 ? ', cooled to ' + f1(r.T2) + ' °C (' + f1(r.QC) + ' kW' + (r.mcond > 0.0002 ? ', taking out ' + (r.mcond * 3600).toFixed(0) + ' kg/h of water' : '') + ')' : '') + (r.QR > 1 ? ', reheated to ' + f1(r.T3) + ' °C (' + f1(r.QR) + ' kW)' : '') + ', then the fan adds about ' + f1(r.T4 - r.T3) + ' °C. It leaves at <b>' + f1(r.T4) + ' °C</b> (setpoint ' + I.sat + ' °C).');
      if (I.drift) W.push('<b>The supply sensor reads 5 °C high</b> (' + f1(r.SATm) + ' °C), so the controller over-cools. The lab gets colder and drier than it should.');
      W.push('The fan is at <b>' + pc(f.spd) + '</b>, holding duct static at ' + Math.round(r.ps) + ' Pa and delivering ' + f1(r.Q) + ' of ' + f1(r.qsp) + ' m³/s.' + (r.Q < r.qsp * 0.85 ? ' <b>It cannot reach the target:</b> ' + (r.dpF > 250 ? 'the filter is blocked.' : 'something is restricting the air.') : ''));
    } else if (r.Q > 0.02) W.push('The fan is off, but <b>freezing air is falling through the open damper</b> (' + f1(r.Q) + ' m³/s) and over the coil.');
    if (r.TH < 40 && D.hv.pos > 0.3) W.push('The heating valve is open, but the heating water is only ' + f1(r.TH) + ' °C: <b>the boiler plant is not supplying heat</b>.');
    if ((r.TC > 12 || r.flowC < 0.1) && D.cv.pos > 0.3) W.push('The cooling valve is open, but <b>chilled water is not available</b> (' + f1(r.TC) + ' °C, ' + f1(r.flowC) + ' kg/s), so the AHU cannot cool or dry the air.');
    W.push('The lab is at <b>' + f1(r.Tr) + ' °C and ' + Math.round(r.RHr) + ' %RH</b>.' + (r.Tr > 28 ? ' <b class="rd">That is a temperature excursion.</b>' : r.Tr < 15 ? ' <b class="rd">Too cold.</b>' : ''));
    if (I.tray > 80) W.push('<b>The drain tray is ' + Math.round(I.tray) + ' % full</b>' + (I.cpumpF ? ': the condensate pump has failed.' : '.'));
    return W;
  }
  function controls(I, mode) {
    const S = I.sup, site = mode === 'site';
    const supplies = site ? [{ t: 'h', text: 'From the connected site' }, { t: 'ro', label: 'Outside air', get: () => f1(I.r.T0) + ' °C, ' + Math.round(S.RHout) + ' %RH' }, { t: 'ro', label: 'LTHW from boilers', get: () => f1(I.r.TH) + ' °C, ' + f1(I.r.flowH) + ' kg/s' }, { t: 'ro', label: 'CHW from chillers', get: () => f1(I.r.TC) + ' °C, ' + f1(I.r.flowC) + ' kg/s' }, { t: 'ro', label: 'Steam', get: () => (I.r.steamOK ? 'Available' : 'Not available') }, { t: 'ro', label: 'Airflow target (tracks lab exhaust)', get: () => f1(I.r.qsp) + ' m³/s' }, { t: 'ro', label: 'Fire alarm', get: () => (I.r.stopCE ? 'ACTIVE' : 'Normal') }, { t: 'ro', label: 'Power', get: () => (I.r.power ? 'On' : 'OFF') }] :
      [{ t: 'h', text: 'Weather' }, { t: 'grid', items: [['Winter', -5, 85], ['Mild', 10, 75], ['Summer', 28, 50], ['Heatwave', 34, 40]].map(([l, T, h]) => ({ t: 'btn', label: l + ' ' + T + ' °C', on: () => { S.Tout = T; S.RHout = h; } })) },
        { t: 'range', label: 'Outside temperature', min: -15, max: 40, get: () => S.Tout, set: (v) => (S.Tout = v), fmt: (v) => v + ' °C' }, { t: 'range', label: 'Outside humidity', min: 10, max: 100, get: () => S.RHout, set: (v) => (S.RHout = v), fmt: (v) => v + ' %RH' },
        { t: 'h', text: 'Water and steam supplies' }, { t: 'seg', label: 'LTHW (heating water)', opts: [[1, 'Available'], [0, 'Lost']], get: () => S.lthwOn, set: (v) => (S.lthwOn = +v) }, { t: 'range', label: 'LTHW flow temperature', min: 20, max: 85, get: () => S.lthwT, set: (v) => (S.lthwT = v), fmt: (v) => v + ' °C' },
        { t: 'seg', label: 'Chilled water', opts: [[1, 'Available'], [0, 'Lost']], get: () => S.chwOn, set: (v) => (S.chwOn = +v) }, { t: 'range', label: 'CHW flow temperature', min: 4, max: 18, get: () => S.chwT, set: (v) => (S.chwT = v), fmt: (v) => v + ' °C' },
        { t: 'seg', label: 'Steam', opts: [[1, 'Available'], [0, 'Lost']], get: () => S.steamOn, set: (v) => (S.steamOn = +v) },
        { t: 'h', text: 'The lab' }, { t: 'range', label: 'Airflow the lab needs', min: 0.5, max: 4, step: 0.1, get: () => S.qsp, set: (v) => (S.qsp = v), fmt: (v) => v + ' m³/s' }, { t: 'seg', label: 'Lab mode', opts: [[1, 'Occupied'], [0, 'Night']], get: () => S.occ, set: (v) => (S.occ = +v) }, { t: 'seg', label: 'Fire alarm signal', opts: [[0, 'Normal'], [1, 'Fire']], get: () => S.fire, set: (v) => (S.fire = +v) }];
    return [
      { label: 'Supplies', items: supplies },
      { label: 'AHU', items: [{ t: 'box', title: 'Supply fan', status: () => fanSt(I) + ' · ' + f1(I.r.fanKW) + ' kW', items: [{ t: 'seg', opts: [['auto', 'Auto'], ['hand', 'Hand'], ['off', 'Off']], get: () => I.mode, set: (v) => (I.mode = v) }, { t: 'range', label: 'Hand speed', min: 0, max: 100, get: () => I.fh, set: (v) => (I.fh = v), fmt: (v) => v + ' %', dis: () => I.mode !== 'hand' }, { t: 'btn', label: 'Reset fan', on: () => { const f = I.fan; f.trip = 0; f.fail = ''; f.wait = 0; f.proof = 0; } }, { t: 'btn', label: 'Reset frost stat', on: () => { I.frost = 0; I.frostT = 0; }, dis: () => !I.frost }] },
        { t: 'h', text: 'Setpoints' }, { t: 'range', label: 'Supply air temperature', min: 12, max: 26, get: () => I.sat, set: (v) => (I.sat = v), fmt: (v) => v + ' °C' }, { t: 'range', label: 'Duct static pressure', min: 100, max: 500, step: 10, get: () => I.ps, set: (v) => (I.ps = v), fmt: (v) => v + ' Pa' }, { t: 'range', label: 'Dehumidify above', min: 45, max: 75, get: () => I.rhHi, set: (v) => (I.rhHi = v), fmt: (v) => v + ' %RH' }, { t: 'range', label: 'Humidify below', min: 20, max: 45, get: () => I.rhLo, set: (v) => (I.rhLo = v), fmt: (v) => v + ' %RH' },
        { t: 'hint', text: 'The frost stat and the fire alarm are hardwired, so they stop the fan even in Hand.' }] },
      { label: 'Valves', items: [...SIM.actControls(I, DN), { t: 'hint', text: 'With no 24 V power, the heating valve springs open (frost protection) and the others spring shut.' }] },
      { label: 'Faults', items: [{ t: 'grid', items: [
        { t: 'btn', bad: 1, label: 'Fan VSD trip', act: () => I.fan.trip, on: () => (I.fan.trip = 1) }, { t: 'btn', bad: 1, label: 'Fan belt snapped', act: () => I.belt, on: () => (I.belt ^= 1) },
        { t: 'btn', bad: 1, label: 'Filter blocked', act: () => I.filt, on: () => { I.filt ^= 1; if (!I.filt) I.L = 0.2; } }, { t: 'btn', bad: 1, label: 'Frost stat failed', act: () => I.frostFail, on: () => (I.frostFail ^= 1) },
        { t: 'btn', bad: 1, label: 'Heating valve stuck', act: () => I.acts.hv.stuck, on: () => (I.acts.hv.stuck ^= 1) }, { t: 'btn', bad: 1, label: 'Cooling valve stuck', act: () => I.acts.cv.stuck, on: () => (I.acts.cv.stuck ^= 1) },
        { t: 'btn', bad: 1, label: 'Fresh-air damper stuck', act: () => I.acts.fa.stuck, on: () => (I.acts.fa.stuck ^= 1) }, { t: 'btn', bad: 1, label: 'Condensate pump failed', act: () => I.cpumpF, on: () => (I.cpumpF ^= 1) },
        { t: 'btn', bad: 1, label: 'Supply sensor reads 5 °C high', act: () => I.drift, on: () => (I.drift ^= 1) }, { t: 'btn', bad: 1, label: 'Smoke in supply duct', act: () => I.smoke, on: () => (I.smoke ^= 1) },
        { t: 'btn', bad: 1, label: 'Actuator 24 V power lost', act: () => I.pwrAct, on: () => (I.pwrAct ^= 1) }] },
        { t: 'btn', label: 'Clear all faults', on: () => { Object.assign(I, { belt: 0, filt: 0, frostFail: 0, cpumpF: 0, drift: 0, smoke: 0, pwrAct: 0, L: 0.2 }); I.fan.trip = 0; for (const k in I.acts) I.acts[k].stuck = 0; } },
        { t: 'hint', text: 'Try winter (−5 °C) with LTHW lost: the frost stat saves the coil. Then fail the frost stat too, and see what happens to the coil.' }] },
    ];
  }
  const learn = `<h3>How it works</h3><p>Outside air comes in through the <b>fresh-air damper</b>, is cleaned by the <b>filter</b>, warmed by the <b>preheat coil</b>, cooled and dried by the <b>cooling coil</b>, warmed back up by the <b>reheat coil</b>, humidified by <b>steam</b> if too dry, then pushed by the <b>supply fan</b> to the lab.</p>
<p><b>Preheat loop:</b> in cold weather the preheat valve holds the air after the preheat coil at about 10 °C, so the cooling coil and humidifier never see freezing air.</p><p><b>Supply temperature loop:</b> below the setpoint it opens the reheat valve; above it, the cooling valve. When the lab is too humid, the cooling coil is driven colder to dry the air, and the reheat coil warms it back up.</p>
<p><b>Static pressure loop:</b> fan speed holds the duct pressure, so the lab's VAV box can always get its airflow. A blocked filter means the fan runs faster and faster, until even 100 % is not enough.</p>
<p><b>Safety devices:</b> the frost stat stops the AHU before the coil freezes, and the fire alarm stops it so it does not feed a fire. Both are hardwired, so they work even in Hand.</p>
<h3>Experiments</h3><ol><li>Summer 28 °C: watch the cooling coil dry the air and the condensate pump cycle.</li><li>Winter −5 °C, then LTHW lost: the frost stat trips. The coil is safe, but the lab cools down.</li><li>Same again with "Frost stat failed": ice builds up in the coil until it bursts.</li><li>Winter with the frost stat working, and the fresh-air damper stuck open: cold air still falls through with the fan off.</li><li>Filter blocked: fan speed climbs to 100 %, then the airflow falls short.</li><li>Heatwave 34 °C with chilled water lost: the lab overheats into an excursion.</li><li>Supply sensor reads 5 °C high: the lab gets cold and dry with no alarm on the AHU itself.</li><li>Condensate pump failed in summer: the drain tray overflows.</li></ol>`;
  const zones = { fa: 'r106,144,46,100', filt: 'r154,144,68,100', hc: 'r226,144,60,100', frost: 'c298,194,18', cc: 'r312,144,60,100', rc: 'r384,144,60,100', tray: 'r302,286,84,84', hum: 'r446,144,60,100', fan: 'c575,194,50', sat: 'c660,194,18', duct: 'r760,150,130,30', room: 'r740,360,250,200', lthw: 'r230,80,200,50', chw: 'r322,110,40,34', steam: 'r456,84,40,34' };
  const trends = [
    { lo: -10, hi: 40, fmt: (v) => v + ' °C', series: [['Outside', 'var(--mut)', (I) => I.r.T0, 1], ['Supply air', 'var(--cob)', (I) => I.r.T4], ['Lab', 'var(--red)', (I) => I.r.Tr], ['Water in heating coil', 'var(--hot)', (I) => I.r.Tcw, 1]] },
    { lo: 0, hi: 100, fmt: (v) => v + ' %', series: [['Preheat valve', 'var(--hot)', (I) => I.acts.hv.pos * 100], ['Reheat valve', '#ff9e7a', (I) => I.acts.rv.pos * 100], ['Cooling valve', 'var(--cold)', (I) => I.acts.cv.pos * 100], ['Fan speed', 'var(--ink)', (I) => I.fan.spd * 100], ['Lab RH', 'var(--grn)', (I) => I.r.RHr], ['Humidifier', 'var(--amb)', (I) => I.acts.hum.pos * 100]] },
  ];
  SIM.UNITS.ahu = { id: 'ahu', name: 'Lab supply AHU', group: 'Ventilation', blurb: '100 % fresh-air AHU: damper, filter, heating coil with frost stat, cooling coil with condensate pump, steam humidifier, supply fan and the lab it serves.', make, step, repair, clearHistory, view: { wide: 1, svg, draw, tips, gauges, points, alarms, explain, controls, learn, zones, trends } };
})();

