/* Strobic high-plume lab exhaust: fans, fan dampers, riser damper, bypass damper, plenum, fume cupboards, lab room pressure and air quality. */
(function () {
  const { clamp, sq, act, actStep, PI, piStep, bisect, cd, drive, logOnce, logMsg, f1, pc, base } = SIM;
  const FA = 2000, FC = 2000 / 144, ANZ = 0.4, RN = 0.6 / (ANZ * ANZ), RV = 4 * FC, CL = 0.103;
  const ser = (a, b) => 1 / sq(1 / (a * a) + 1 / (b * b));
  const fanQ = (n, Pp, c) => { const rd = 1 / (c * c), h = FA * n * n + Pp; return h >= 0 ? sq(h / (FC + RN + rd)) : -sq(-h / (RV + RN + rd)); };
  const riserQ = (Pp, Pr, t, Qd) => { const c = ser(0.346, cd(t, 1.2)), dp = Pr - Pp; if (dp <= 0) return -c * sq(-dp); return Math.min(Qd, c * sq(dp)); };
  const bypQ = (Pp, t) => { const b = cd(t, 0.27); return Pp < 0 ? b * sq(-Pp) : -b * sq(Pp); };
  const DN = { f0: 'Fan 1 damper', f1: 'Fan 2 damper', ris: 'Riser damper', byp: 'Bypass damper' };

  function make() {
    const I = base({ sashes: [35, 35, 35], occ: 1, wind: 5, sp: 500, vmin: 15, sys: 'auto', fm: ['auto', 'auto'], fh: [60, 60], duty: 0, supMan: 0, supV: 2.5,
      F: [drive(), drive()], acts: { f0: act(0, 0), f1: act(0, 0), ris: act(0, 1), byp: act(0, 1) },
      pwrAct: 0, drift: 0, sfail: 0, supStuck: 0, hsFail: 0, olFail: 0, hsT: 0, mot: [{ T: 40 }, { T: 15 }], burnT: [0, 0], burnt: [0, 0], stress: 0, collapsed: 0,
      cL: 0, cC: 0, cI: 0, lel: [2, 2, 2], fire: -1, expT: 0, piS: PI(0.45), piB: PI(0.3), Pp: -500, Pr: -15, Qs: 2.3 });
    for (let i = 0; i < 2400; i++) step(I, 0.1, null);
    clearHistory(I);
    return I;
  }
  function clearHistory(I) { I.t = 0; I.log = []; I.flags = {}; I.since = {}; I.hist = []; I.cL = 0; I.cI = 0; }
  const demand = (I) => (I.occ ? 1 : 0.6) + I.sashes.reduce((a, x) => a + Math.max(0.3, (1.6 * x) / 100), 0);

  function step(I, dt, ext) {
    I.t += dt;
    const F = I.F, D = I.acts, on = I.sys !== 'off', power = ext ? ext.power : true;
    if (ext) { I.wind = ext.wind; I.occ = ext.occ; }
    const d = I.duty, sb = 1 - d, ok = (i) => !F[i].fail && I.fm[i] === 'auto';
    let want = -1; if (on) { if (ok(d)) want = d; else if (ok(sb)) want = sb; }
    F.forEach((f, i) => (f.run = (I.fm[i] === 'hand' && !f.fail) || i === want ? 1 : 0));
    const anyEn = F.some((f) => f.en), autoEn = F.some((f, i) => f.en && I.fm[i] === 'auto');
    const r = I.r;
    if (autoEn) piStep(I.piS, SIM.sensorRead(I,"strobic","plenum",r.Pm ?? I.Pp) + I.sp, 0.0005, 8, dt, 0.2, 1); else { I.piS.out = 0.45; I.piS.e = 0; }
    if (anyEn) piStep(I.piB, I.vmin - SIM.sensorRead(I,"strobic","velocity",r.v ?? 0), 0.05, 6, dt, 0, 1); else I.piB.e = 0;
    D.f0.cmd = F[0].run; D.f1.cmd = F[1].run; D.ris.cmd = on || F.some((f) => f.run) ? 1 : 0; D.byp.cmd = anyEn ? I.piB.out : 0;
    for (const k in D) actStep(D[k], dt, I.pwrAct);
    F.forEach((f, i) => {
      const dp = D['f' + i].pos;
      if (f.trip && !f.fail) f.fail = 'trip';
      f.en = f.run && !f.trip && dp > 0.9 && power ? 1 : 0;
      if (f.run && !f.en && !f.trip && power) { f.wait += dt; if (f.wait > 40) f.fail = 'damper'; } else f.wait = 0;
      const ref = f.en ? (I.fm[i] === 'hand' ? I.fh[i] / 100 : I.piS.out) : 0;
      if (f.en) f.spd += clamp(ref - f.spd, -dt / 20, dt / 20); else f.spd = Math.max(0, f.spd - dt / 15);
      if (f.en && (r.Q ? r.Q[i] : 0) < 1) { f.proof += dt; if (f.proof > 25) f.fail = 'noflow'; } else f.proof = 0;
    });
    const Qd = demand(I), n = [F[0].spd, F[1].spd], c = [cd(D.f0.pos, 3, 0.0008), cd(D.f1.pos, 3, 0.0008)], lk = I.collapsed ? 0.3 : 0;
    const Pp = bisect((m) => riserQ(m, I.Pr, D.ris.pos, Qd) + bypQ(m, D.byp.pos) + (m < 0 ? lk * sq(-m) : -lk * sq(m)) - fanQ(n[0], m, c[0]) - fanQ(n[1], m, c[1]), -4000, 3000, 55);
    const Q = [fanQ(n[0], Pp, c[0]), fanQ(n[1], Pp, c[1])], Qr = riserQ(Pp, I.Pr, D.ris.pos, Qd), Qb = bypQ(Pp, D.byp.pos);
    /* supply air into the lab: from the AHU when connected, else a simple tracking supply */
    if (ext) I.Qs = ext.Qs;
    else if (I.supMan) I.Qs += ((I.supV - I.Qs) * dt) / 15;
    else if (!I.supStuck) I.Qs += ((Math.max(0.5, Math.max(Qr, 0) - 0.4) - I.Qs) * dt) / 15;
    const need = Qr - I.Qs; let Prt = need >= 0 ? -((need / CL) ** 2) : (need / CL) ** 2; Prt = clamp(Prt, -60, 60);
    I.Pr += (Prt - I.Pr) * Math.min(1, dt / 2); I.Pp = Pp;
    const Pm = I.sfail ? 0 : Pp + (I.drift ? 200 : 0);
    const vs = Q.map((q) => Math.max(q, 0) / ANZ), v = Math.max(...vs), frac = Qd > 0 ? Math.max(0, Qr) / Qd : 0, fv = 0.5 * Math.min(frac, 1);
    const kw = Q.map((q, i) => (q > 0 ? (q * (FA * n[i] * n[i] - FC * q * q)) / 0.6 / 1000 : 0));
    /* ---- consequences ---- */
    if (!I.hsFail && Pp < -1200) { I.hsT += dt; if (I.hsT > 2) F.forEach((f, i) => { if (f.en) { f.fail = 'hs'; logMsg(I, 'High-static safety switch tripped fan ' + (i + 1) + ' at ' + Math.round(Pp) + ' Pa'); } }); } else I.hsT = 0;
    F.forEach((f, i) => {
      SIM.motorStep(I.mot[i], kw[i], 11, dt, f.spd > 0.02);
      if (!I.olFail && I.mot[i].T > 140 && f.en && !f.fail) { f.fail = 'ol'; logMsg(I, 'Fan ' + (i + 1) + ' motor overload trip (' + Math.round(I.mot[i].T) + ' °C)'); }
      if (I.mot[i].T > 165 && f.spd > 0.02) { I.burnT[i] += dt; if (I.burnT[i] > 30 && !I.burnt[i]) { I.burnt[i] = 1; logMsg(I, 'Fan ' + (i + 1) + ' MOTOR BURNT OUT: windings failed, smoke on the roof'); } } else I.burnT[i] = Math.max(0, I.burnT[i] - dt);
      if (I.burnt[i]) f.fail = 'burnt';
    });
    if (Pp < -1250 && !I.collapsed) { I.stress = Math.min(100, I.stress + (dt * (-1250 - Pp)) / 250); if (I.stress >= 100) { I.collapsed = 1; logOnce(I, 'col', 'PLENUM CASING BUCKLED: panels collapsed inwards under too much suction'); } }
    if (I.stress > 1) logOnce(I, 'st', 'Plenum casing over its pressure rating: damage building up');
    const occF = I.occ && !I.evac ? 1 : 0.15, qr = Math.max(Qr, 0), leakOut = I.Pr > 0 ? CL * sq(I.Pr) : 0;
    let spill = 0; I.sashes.forEach((x) => (spill += (occF * 250 * Math.max(0, 0.45 - fv)) / 0.45 * (x / 100 + 0.1)));
    if (I.fire >= 0) spill += 400;
    const hEff = v * 11 - I.wind * 7, cIt = v > 1 ? clamp((60 - hEff) / 60, 0, 1) * (I.wind / 20) ** 2 * 60 : 0;
    I.cI += ((cIt - I.cI) * dt) / 20;
    I.cL = Math.max(0, I.cL + ((spill + I.Qs * I.cI - (qr + leakOut) * I.cL) * dt) / 600);
    I.cC = Math.max(0, I.cC + ((leakOut * I.cL - 0.6 * I.cC) * dt) / 400);
    if (I.cI > 5) logOnce(I, 'ri', 'Weak plume: exhaust fumes are being drawn back into the AHU fresh-air intake');
    if (I.cL > 100) logOnce(I, 'ev', 'Lab fume level above the exposure limit: EVACUATE THE LAB');
    if (I.cC > 50) logOnce(I, 'cor', 'Fumes spreading into the corridor');
    if (I.cL > 100 && I.occ && !I.evac) { I.expT += dt; if (I.expT > 60) logOnce(I, 'exp', 'People in the lab exposed above the limit for over a minute: occupational health incident'); } else I.expT = 0;
    const qb = Math.max(qr / 3, 0.005);
    I.lel = I.lel.map((L, i) => {
      L = clamp(L + (((I.occ && !I.evac ? 1.2 : 0.15) - qb * L) * dt) / 3, 0, 150);
      if (L > 25) logOnce(I, 'lel' + i, 'Flammable vapour building up in FC bank ' + (i + 1) + ' (' + Math.round(L) + ' % LEL)');
      if (L >= 100 && I.occ && !I.evac && I.fire < 0 && Math.random() < 0.02 * dt) { I.fire = i; logOnce(I, 'fire', 'FIRE in FC bank ' + (i + 1) + ': solvent vapour ignited (hotplate spark). Fire alarm activated'); }
      return L;
    });
    I.r = { Pp, Pm, Q, Qr, Qb, Qd, v, vs, fv, Pr: I.Pr, Qs: I.Qs, kw, hEff, power };
  }
  function repair(I) {
    Object.assign(I, { evac: 0, jobs: [], stress: 0, collapsed: 0, burnt: [0, 0], burnT: [0, 0], cL: 0, cC: 0, cI: 0, lel: [2, 2, 2], fire: -1, expT: 0, flags: {}, pwrAct: 0, drift: 0, sfail: 0, supStuck: 0, hsFail: 0, olFail: 0 });
    I.mot = [{ T: 40 }, { T: 15 }]; I.F.forEach((f) => { f.trip = 0; f.fail = ''; f.wait = 0; f.proof = 0; }); for (const k in I.acts) I.acts[k].stuck = 0;
  }

  /* ================= view ================= */
  const fanSt = (I, i) => { const f = I.F[i]; return f.fail === 'burnt' ? 'MOTOR BURNT OUT' : f.fail === 'hs' ? 'TRIPPED: high static' : f.fail === 'ol' ? 'TRIPPED: motor overload' : f.fail === 'trip' ? 'VSD TRIPPED' : f.fail === 'noflow' ? 'FAILED: no airflow' : f.fail === 'damper' ? 'FAILED: damper not open' : !I.r.power && f.run ? 'NO POWER' : f.en ? 'Running ' + pc(f.spd) : f.run ? 'Starting: damper opening' : f.spd > 0.02 ? 'Running down' : I.fm[i] === 'off' ? 'Off' : I.fm[i] === 'auto' && i !== I.duty ? 'Standby, ready' : 'Stopped'; };
  const modeW = (I, i) => (I.fm[i] === 'hand' ? 'HAND ' + I.fh[i] + ' %' : I.fm[i] === 'off' ? 'OFF' : 'AUTO');
  const fanSvg = (cx, n) => `${n === 1 ? `<text data-tip="fd0" x="${cx - 34}" y="157" text-anchor="end" class="m">fan dampers</text>` : ''}<rect data-tip="fd${n - 1}" class="iso" x="${cx - 30}" y="148" width="60" height="12" fill="var(--ink)"/><g data-tip="fan${n - 1}"><rect x="${cx - 34}" y="92" width="68" height="58" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><rect class="heat" x="${cx - 34}" y="92" width="68" height="58" fill="#ff3b1f" opacity="0"/><g class="imp spin"><circle cx="${cx}" cy="121" r="20" fill="none" stroke="var(--ink)" stroke-width="2"/>${[0, 60, 120, 180, 240, 300].map((a) => `<line x1="${cx}" y1="121" x2="${(cx + 18 * Math.cos((a * Math.PI) / 180)).toFixed(1)}" y2="${(121 + 18 * Math.sin((a * Math.PI) / 180)).toFixed(1)}" stroke="var(--ink)" stroke-width="3"/>`).join('')}</g></g><g data-tip="nz${n - 1}"><path d="M${cx - 30} 92 L${cx - 14} 60 H${cx + 14} L${cx + 30} 92Z" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="${cx}" y="84" text-anchor="middle" class="m">nozzle</text></g><g class="back" data-tip="back${n - 1}"><line x1="${cx + 46}" y1="70" x2="${cx + 46}" y2="140" stroke="var(--red)" stroke-width="4" class="flow"/><text x="${cx + 40}" y="64" style="fill:var(--red)">backflow</text></g><g class="smoke" data-tip="fan${n - 1}" style="display:none">${[0, 1, 2].map((k) => `<circle cx="${cx - 10 + k * 12}" cy="${50 - k * 14}" r="${10 + k * 4}" fill="#777" opacity=".55"/>`).join('')}<text x="${cx}" y="8" text-anchor="middle" style="fill:var(--red)">BURNT OUT</text></g><text data-tip="fan${n - 1}" x="${cx}" y="260" text-anchor="middle">Fan ${n}</text><text data-tip="fan${n - 1}" class="ft" x="${cx}" y="278" text-anchor="middle" style="font-size:12px"></text><text data-tip="fan${n - 1}" class="fm" x="${cx}" y="294" text-anchor="middle" style="fill:var(--mut);font-weight:400;font-size:12px"></text>`;
  const svg = () => `<svg viewBox="10 10 790 700" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Lab with three fume cupboard banks, riser with riser damper, roof plenum with bypass damper and pressure sensor, two exhaust fans with fan dampers and plumes, and the AHU intake">
 <g data-tip="wind"><text x="90" y="36">Wind</text><line x1="90" y1="50" x2="180" y2="50" stroke="var(--air)" stroke-width="3"/><path d="M180 44 L192 50 L180 56Z" fill="var(--air)"/><text id="wtx" x="90" y="72" class="m"></text></g>
 <text data-tip="plume" id="plt" x="790" y="34" text-anchor="end"></text>
 <g transform="translate(0,180)">
 <g id="pl1" data-tip="plume"></g><g id="pl2" data-tip="plume"></g>
 <rect data-tip="room" x="30" y="250" width="420" height="270" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/>
 <line x1="20" y1="250" x2="790" y2="250" stroke="var(--ink)" stroke-width="2"/>
 <text data-tip="room" x="44" y="276">Lab (3 fume cupboard banks)</text>
 <text data-tip="room" id="rp" x="44" y="298" class="m"></text><text data-tip="room" id="sup" x="44" y="318" class="m"></text>
 <g id="fcs">${[50, 150, 250].map((x, i) => `<g data-tip="fc${i}"><rect class="fcb" x="${x}" y="380" width="80" height="120" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><rect class="sash" x="${x + 6}" y="390" width="68" height="40" fill="var(--air)" fill-opacity=".35" stroke="var(--ink)"/><text x="${x + 40}" y="515" text-anchor="middle" class="m">FC bank ${i + 1}</text></g>`).join('')}</g>
 <rect id="haze" x="32" y="252" width="416" height="266" fill="#9b4dff" opacity="0" pointer-events="none"/>
 <g id="ppl" data-tip="people"></g>
 <g data-tip="door"><rect x="14" y="326" width="90" height="46" fill="transparent"/><line x1="30" y1="328" x2="30" y2="370" stroke="var(--bg)" stroke-width="6"/><text x="36" y="342" class="m">door</text><g id="esc"><line x1="70" y1="356" x2="14" y2="356" stroke="#9b4dff" stroke-width="4" class="flow"/><text x="78" y="362" style="fill:#9b4dff">fumes escaping to corridor</text></g></g>
 <path d="M90 380 V340 H400 M190 380 V340 M290 380 V340" fill="none" stroke="var(--ink)" stroke-width="2"/>
 <rect data-tip="duct" x="392" y="200" width="24" height="140" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/>
 <line data-tip="duct" id="dfl" x1="404" y1="330" x2="404" y2="250" stroke="var(--air)" stroke-width="4" class="flow"/>
 <text data-tip="duct" id="qb" x="424" y="336"></text><text data-tip="duct" x="424" y="354" class="m">exhaust riser</text>
 <rect id="plen" data-tip="plen" x="360" y="160" width="360" height="56" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/>
 <text data-tip="plen" x="372" y="178" class="m">Roof plenum</text><text data-tip="plen" id="pp" x="540" y="198" text-anchor="middle"></text>
 <rect data-tip="byp" x="326" y="160" width="34" height="56" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/>
 <g id="blades" data-tip="byp">${[172, 188, 204].map((y) => `<line x1="331" y1="${y}" x2="355" y2="${y}" stroke="var(--ink)" stroke-width="3" style="transform-box:fill-box;transform-origin:center"/>`).join('')}</g>
 <line data-tip="byp" id="bfl" x1="250" y1="188" x2="320" y2="188" stroke="var(--air)" stroke-width="4" class="flow"/>
 <text data-tip="byp" x="100" y="150">Bypass damper</text><text data-tip="byp" id="bp" x="100" y="166" class="m"></text><text data-tip="byp" x="100" y="216" class="m">outside air in</text>
 <g data-tip="psens"><rect x="690" y="138" width="28" height="48" fill="transparent"/><circle cx="704" cy="174" r="8" fill="var(--cob)"/><text x="704" y="150" text-anchor="middle" class="m">PT</text></g>
 <g data-tip="riser"><rect x="386" y="218" width="36" height="24" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><line id="rb" x1="392" y1="230" x2="416" y2="230" stroke="var(--ink)" stroke-width="3" style="transform-box:fill-box;transform-origin:center"/></g>
 <text data-tip="riser" x="380" y="230" text-anchor="end">Riser damper</text><text data-tip="riser" id="rtx" x="380" y="245" text-anchor="end" class="m"></text>
 <g id="f1">${fanSvg(500, 1)}</g><g id="f2">${fanSvg(640, 2)}</g>
 <g data-tip="intake"><rect x="732" y="222" width="52" height="28" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><path d="M736 228 h44 M736 236 h44 M736 244 h44" stroke="var(--ink)"/><text x="758" y="270" text-anchor="middle" class="m">AHU intake</text></g>
 <path data-tip="reent" id="reent" d="" fill="none" stroke="#9b4dff" stroke-width="4" stroke-dasharray="6 6" class="flow"/>
 <path data-tip="buck" id="buck" d="" fill="none" stroke="var(--red)" stroke-width="4"/><text data-tip="buck" id="bucktx" x="600" y="238" text-anchor="middle" style="fill:var(--red)"></text>
 <g id="fireg" data-tip="fire"></g>
 <g class="hl" pointer-events="none"></g>
 </g></svg>`;
  function plume(el, I, cx, v) {
    if (v < 1) { el.innerHTML = ''; return; }
    const h = clamp(v * 11 - I.wind * 7, 10, 210), dr = I.wind * 9, top = 60 - h;
    el.innerHTML = `<path d="M${cx - 14} 60 Q${cx - 20 + dr * 0.3} ${60 - h * 0.5} ${cx - 30 + dr} ${top} L${cx + 30 + dr} ${top} Q${cx + 20 + dr * 0.3} ${60 - h * 0.5} ${cx + 14} 60Z" fill="var(--air)" fill-opacity=".28"/><path d="M${cx} 60 Q${cx + dr * 0.3} ${60 - h * 0.5} ${cx + dr} ${top}" fill="none" stroke="var(--air)" stroke-width="3" class="flow"/>`;
  }
  function draw(I, q) {
    const r = I.r, F = I.F, D = I.acts, qr = Math.max(r.Qr, 0);
    q('fcs').querySelectorAll('.sash').forEach((s, i) => s.setAttribute('height', 8 + I.sashes[i] * 0.92));
    q('fcs').querySelectorAll('.fcb').forEach((s, i) => s.setAttribute('fill', I.lel[i] > 25 ? '#ffb36b' : 'var(--zone)'));
    q('dfl').style.opacity = qr > 0.1 ? 1 : 0;
    q('qb').textContent = 'Labs ' + f1(qr) + ' of ' + f1(r.Qd) + ' m³/s'; q('qb').style.fill = qr < r.Qd * 0.9 ? 'var(--red)' : 'var(--ink)';
    q('pp').textContent = 'BMS ' + Math.round(r.Pm) + ' Pa' + (Math.abs(r.Pm - r.Pp) > 20 ? ' · true ' + Math.round(r.Pp) : '') + ' (SP −' + I.sp + ')';
    q('pp').style.fill = Math.abs(r.Pm + I.sp) > 150 && F.some((f) => f.en) ? 'var(--red)' : 'var(--ink)';
    q('blades').querySelectorAll('line').forEach((l) => (l.style.transform = 'rotate(' + (90 - D.byp.pos * 80) + 'deg)'));
    q('bfl').style.opacity = r.Qb > 0.1 ? 1 : 0;
    q('bp').textContent = pc(D.byp.pos) + ' open · ' + f1(Math.max(r.Qb, 0)) + ' m³/s' + (D.byp.stuck ? ' · STUCK' : '') + (D.byp.man ? ' · MANUAL' : '');
    q('rb').style.transform = 'rotate(' + D.ris.pos * 80 + 'deg)';
    q('rtx').textContent = pc(D.ris.pos) + (D.ris.stuck ? ' · STUCK' : '') + (D.ris.man ? ' · MANUAL' : '');
    q('rtx').style.fill = D.ris.pos < 0.6 && F.some((f) => f.en) ? 'var(--red)' : 'var(--mut)';
    [0, 1].forEach((i) => {
      const g = q('f' + (i + 1)), f = F[i], imp = g.querySelector('.imp'), dk = D['f' + i];
      imp.style.animationPlayState = f.spd > 0.02 ? 'running' : 'paused'; imp.style.animationDuration = 0.25 + (1 - Math.min(f.spd, 1)) * 1.5 + 's';
      g.querySelector('.iso').setAttribute('fill', dk.stuck ? 'var(--red)' : dk.pos > 0.9 ? 'var(--grn)' : dk.pos > 0.05 ? 'var(--amb)' : 'var(--ink)');
      const ft = g.querySelector('.ft'); ft.textContent = fanSt(I, i); ft.style.fill = f.fail ? 'var(--red)' : 'var(--ink)';
      g.querySelector('.fm').textContent = modeW(I, i);
      g.querySelector('.back').style.display = r.Q[i] < -0.3 ? '' : 'none';
      g.querySelector('.heat').setAttribute('opacity', clamp((I.mot[i].T - 60) / 110, 0, 0.75).toFixed(2));
      g.querySelector('.smoke').style.display = I.burnt[i] ? '' : 'none';
      plume(q('pl' + (i + 1)), I, 500 + i * 140, r.vs[i]);
    });
    q('plt').textContent = r.v > 1 ? 'Discharge ' + f1(r.v) + ' m/s' : 'No plume: no fan is moving air';
    q('wtx').textContent = I.wind + ' m/s';
    q('rp').textContent = 'Room ' + (r.Pr > 0 ? '+' : '') + f1(r.Pr) + ' Pa · face velocity ' + r.fv.toFixed(2) + ' m/s';
    q('rp').style.fill = r.Pr > -3 || r.fv < 0.4 ? 'var(--red)' : 'var(--mut)';
    q('sup').textContent = 'Supply air ' + f1(r.Qs) + ' m³/s' + (I.site ? ' (from AHU)' : I.supMan ? ' (MANUAL)' : I.supStuck ? ' (STUCK)' : ' (tracking)');
    q('haze').setAttribute('opacity', Math.min(I.cL / 160, 0.6).toFixed(2));
    const c = I.cL > 100 ? 'var(--red)' : I.cL > 50 ? 'var(--amb)' : 'var(--ink)';
    q('ppl').innerHTML = I.occ ? '<rect x="358" y="416" width="80" height="90" fill="transparent"/>' + [375, 418].map((x) => `<g stroke="${c}" stroke-width="3" fill="none"><circle cx="${x}" cy="442" r="8" fill="${c}"/><line x1="${x}" y1="450" x2="${x}" y2="478"/><line x1="${x - 10}" y1="462" x2="${x + 10}" y2="462"/><line x1="${x}" y1="478" x2="${x - 8}" y2="500"/><line x1="${x}" y1="478" x2="${x + 8}" y2="500"/></g>`).join('') + (I.cL > 100 ? '<text x="396" y="425" text-anchor="middle" style="fill:var(--red)">exposed</text>' : '') : '';
    q('esc').style.display = r.Pr > 1 ? '' : 'none';
    if (I.cI > 3 && r.v > 1) { const ri = r.vs[1] > r.vs[0] ? 1 : 0, cx = 500 + ri * 140, h = clamp(r.v * 11 - I.wind * 7, 10, 210), dr = I.wind * 9; q('reent').setAttribute('d', `M${cx + dr} ${60 - h} Q760 ${60 - h} 758 222`); } else q('reent').setAttribute('d', '');
    q('plen').setAttribute('stroke', I.collapsed ? 'var(--red)' : I.stress > 0 || r.Pp < -1100 ? 'var(--amb)' : 'var(--ink)');
    q('buck').setAttribute('d', I.collapsed ? 'M360 160 L392 182 L424 162 L456 186 L488 163 L520 184 L552 162 L584 186 L616 163 L648 182 L680 162 L720 178' : '');
    q('bucktx').textContent = I.collapsed ? 'CASING BUCKLED' : I.stress >= 1 ? 'casing overstressed ' + Math.round(I.stress) + ' %' : '';
    q('fireg').innerHTML = I.fire >= 0 ? ((x) => `<g class="flk"><path d="M${x + 8} 500 Q${x + 2} 450 ${x + 22} 420 Q${x + 24} 450 ${x + 38} 440 Q${x + 44} 400 ${x + 56} 380 Q${x + 62} 440 ${x + 74} 500Z" fill="#ff5a1f"/><path d="M${x + 22} 500 Q${x + 20} 470 ${x + 34} 450 Q${x + 40} 470 ${x + 50} 455 Q${x + 56} 480 ${x + 60} 500Z" fill="#ffd23f"/></g><text x="${x + 40}" y="372" text-anchor="middle" style="fill:var(--red)">FIRE</text>`)(50 + I.fire * 100) : '';
  }
  const actSt = (a) => 'Command ' + pc(a.cmd) + ' · feedback ' + pc(a.pos) + (a.stuck ? ' · STUCK' : '') + (a.man ? ' · MANUAL' : '');
  function tips(I) {
    const r = I.r, fanT = (i) => ['Exhaust fan ' + (i + 1), 'Pulls air out of the plenum and fires it up through the nozzle. A VSD sets its speed. On its fan curve, it moves less air as the plenum gets more negative.', () => modeW(I, i) + ' · ' + fanSt(I, i) + ' · ' + f1(r.Q[i]) + ' m³/s · ' + f1(r.kw[i]) + ' kW · motor ' + Math.round(I.mot[i].T) + ' °C'];
    const fcT = (i) => ['Fume cupboard bank ' + (i + 1), 'Several fume cupboards. Their VAV controllers hold 0.5 m/s at the sash while the riser has enough suction.', () => 'Face velocity ' + r.fv.toFixed(2) + ' m/s · sashes ' + I.sashes[i] + ' % · vapour ' + Math.round(I.lel[i]) + ' % LEL'];
    return {
      fan0: fanT(0), fan1: fanT(1),
      nz0: ['Nozzle and wind band (fan 1)', 'The narrow outlet makes the air leave fast, like a thumb over a hose. The wind band pulls in extra outside air to dilute the exhaust.', () => f1(r.vs[0]) + ' m/s'],
      nz1: ['Nozzle and wind band (fan 2)', 'The narrow outlet makes the air leave fast, like a thumb over a hose. The wind band pulls in extra outside air to dilute the exhaust.', () => f1(r.vs[1]) + ' m/s'],
      fd0: ['Fan 1 damper', 'Opens before fan 1 starts and closes when it stops. If it is open while fan 1 is not pushing air, air flows backwards down fan 1.', () => actSt(I.acts.f0)],
      fd1: ['Fan 2 damper', 'Opens before fan 2 starts and closes when it stops. If it is open while fan 2 is not pushing air, air flows backwards down fan 2.', () => actSt(I.acts.f1)],
      plen: ['Roof plenum', 'Where the lab riser and the bypass air meet, before the fans. The fans keep it at a negative pressure. The casing is rated to about −1250 Pa.', () => 'BMS reads ' + Math.round(r.Pm) + ' Pa · true ' + Math.round(r.Pp) + ' Pa'],
      psens: ['Plenum pressure sensor (PT)', 'The BMS controls the Auto fan speed from this reading alone. If it is wrong, the controls do the wrong thing.', () => 'Reads ' + Math.round(r.Pm) + ' Pa' + (I.drift ? ' (drifting +200 Pa)' : I.sfail ? ' (FAILED)' : '')],
      byp: ['Bypass damper', 'Lets clean outside air into the plenum, so the fan keeps its minimum flow and the plume stays high.', () => actSt(I.acts.byp) + ' · ' + f1(Math.max(r.Qb, 0)) + ' m³/s'],
      riser: ['Riser damper', 'Joins the lab riser to the plenum. Open when the system runs, closed when it is off.', () => actSt(I.acts.ris)],
      duct: ['Exhaust riser', 'Carries air from the fume cupboards up to the plenum.', () => f1(Math.max(r.Qr, 0)) + ' of ' + f1(r.Qd) + ' m³/s needed'],
      fc0: fcT(0), fc1: fcT(1), fc2: fcT(2),
      room: ['Lab room', 'Supply air comes in and exhaust goes out. Supply stays about 0.4 m³/s below exhaust, so the lab stays negative.', () => 'Room ' + f1(r.Pr) + ' Pa · supply ' + f1(r.Qs) + ' m³/s'],
      wind: ['Wind', 'Strong wind bends the plume sideways and can push fumes back down onto the roof.', () => I.wind + ' m/s'],
      plume: ['Exhaust plume', 'Exhaust mixed with outside air and fired high above the roof, away from the AHU fresh-air intakes.', () => f1(r.v) + ' m/s at the nozzle'],
      intake: ['AHU fresh-air intake', 'Where the supply AHU draws outside air for the labs. If the plume is weak or the wind is strong, fumes can be pulled back in here. This is called re-entrainment.', () => 'Supply air contamination ' + Math.round(I.cI) + ' % of the exposure limit'],
      reent: ['Fumes re-entering the intake', 'The plume did not rise high enough, so the wind is bending the exhaust down into the AHU intake. Those fumes go straight back into the labs.', () => Math.round(I.cI) + ' % of the exposure limit · wind ' + I.wind + ' m/s'],
      people: ['Lab staff', 'People working at the fume cupboards. The lab fume level is what they breathe. Above 100 % of the workplace exposure limit (WEL), they must leave.', () => (I.occ ? 'Lab fumes ' + Math.round(I.cL) + ' % WEL' + (I.expT > 0 ? ' · exposed for ' + Math.round(I.expT) + ' s' : '') : 'Nobody in the lab (night)')],
      door: ['Lab door', 'Air should flow into the lab through the door gaps, because the lab is kept negative. If the lab goes positive, fumes leak out into the corridor.', () => 'Room ' + f1(r.Pr) + ' Pa · corridor fumes ' + Math.round(I.cC) + ' % WEL'],
      buck: ['Plenum casing', 'Sheet metal rated to about −1250 Pa. Held beyond that, its panels are stressed and eventually buckle inwards. The damage does not heal: it needs repair.', () => (I.collapsed ? 'BUCKLED · air leaking in' : 'Stress damage ' + Math.round(I.stress) + ' %')],
      fire: ['Fire', 'Solvent vapour in a fume cupboard reached 100 % of the lower explosive limit (LEL) and a spark ignited it.', () => (I.fire >= 0 ? 'Burning in FC bank ' + (I.fire + 1) : 'No fire')],
      back0: ['Backflow down fan 1', 'Outside air is being sucked backwards down fan 1, because its damper is open while it is not pushing air.', () => f1(Math.max(-r.Q[0], 0)) + ' m³/s backwards'],
      back1: ['Backflow down fan 2', 'Outside air is being sucked backwards down fan 2, because its damper is open while it is not pushing air.', () => f1(Math.max(-r.Q[1], 0)) + ' m³/s backwards'],
    };
  }
  function gauges(I) {
    const r = I.r, mx = Math.max(...I.lel);
    return [
      ['gLab', 'Lab fumes', Math.round(I.cL) + ' % WEL', I.cL / 150, I.cL > 100 ? 2 : I.cL > 50 ? 1 : 0, 'Lab fume level (% WEL)', 'Airborne chemicals in the lab air, as a percentage of the workplace exposure limit. Normally close to 0. 50 % is a warning. 100 % means evacuate.'],
      ['gCor', 'Corridor fumes', Math.round(I.cC) + ' % WEL', I.cC / 100, I.cC > 50 ? 2 : I.cC > 25 ? 1 : 0, 'Corridor fume level', 'Fumes leaked out of the lab into the corridor, which happens when the lab is not negative.'],
      ['gLel', 'FC vapour', Math.round(mx) + ' % LEL', mx / 100, mx > 25 ? 2 : mx > 10 ? 1 : 0, 'Fume cupboard vapour (% LEL)', 'Flammable solvent vapour inside the fume cupboards. Exhaust keeps it at about 2 %. 25 % raises an alarm. At 100 %, a spark can ignite it.'],
      ['gSup', 'Supply air', Math.round(I.cI) + ' % WEL', I.cI / 60, I.cI > 20 ? 2 : I.cI > 5 ? 1 : 0, 'Supply air contamination', 'Exhaust fumes pulled back into the AHU intake by a weak plume and strong wind.'],
      ['gPlen', 'Plenum (rated −1250)', I.collapsed ? 'BUCKLED' : Math.round(r.Pp) + ' Pa', I.collapsed ? 1 : Math.max(-r.Pp / 1250, I.stress / 100), I.collapsed || I.stress > 1 ? 2 : r.Pp < -1100 ? 1 : 0, 'Plenum pressure against its rating', 'The true plenum pressure. The casing is rated to −1250 Pa, and the high-static safety switch should trip the fans at −1200 Pa, before damage starts.'],
      ['gM0', 'Motor 1', Math.round(I.mot[0].T) + ' °C', I.mot[0].T / 180, I.burnt[0] || I.mot[0].T > 140 ? 2 : I.mot[0].T > 110 ? 1 : 0, 'Fan 1 motor temperature', 'Winding temperature. About 60 °C is normal. The overload trips at 140 °C. Above 165 °C for 30 s, the windings burn out.'],
      ['gM1', 'Motor 2', Math.round(I.mot[1].T) + ' °C', I.mot[1].T / 180, I.burnt[1] || I.mot[1].T > 140 ? 2 : I.mot[1].T > 110 ? 1 : 0, 'Fan 2 motor temperature', 'Winding temperature. About 60 °C is normal. The overload trips at 140 °C. Above 165 °C for 30 s, the windings burn out.'],
    ];
  }
  function points(I) {
    const r = I.r, D = I.acts;
    return [['System', I.sys === 'off' ? 'Off' : 'Enabled'], ['Duty fan', 'Fan ' + (I.duty + 1)], ['Fan 1', modeW(I, 0) + ' · ' + fanSt(I, 0)], ['Fan 1 airflow', f1(r.Q[0]) + ' m³/s'], ['Fan 1 power', f1(r.kw[0]) + ' kW'], ['Fan 2', modeW(I, 1) + ' · ' + fanSt(I, 1)], ['Fan 2 airflow', f1(r.Q[1]) + ' m³/s'], ['Fan 2 power', f1(r.kw[1]) + ' kW'], ['Plenum (BMS)', Math.round(r.Pm) + ' Pa'], ['Plenum setpoint', '−' + I.sp + ' Pa'], ['Fan 1 damper', pc(D.f0.pos)], ['Fan 2 damper', pc(D.f1.pos)], ['Riser damper', pc(D.ris.pos)], ['Bypass damper', pc(D.byp.pos)], ['Discharge velocity', f1(r.v) + ' m/s'], ['Lab demand', f1(r.Qd) + ' m³/s'], ['Lab exhaust', f1(Math.max(r.Qr, 0)) + ' m³/s'], ['Bypass airflow', f1(Math.max(r.Qb, 0)) + ' m³/s'], ['Supply air', f1(r.Qs) + ' m³/s'], ['Face velocity', r.fv.toFixed(2) + ' m/s'], ['Room pressure', f1(r.Pr) + ' Pa'], ['Wind', I.wind + ' m/s']];
  }
  function alarms(I) {
    const r = I.r, F = I.F, D = I.acts, on = I.sys !== 'off', sp = -I.sp, dn = I.duty + 1, sn = 2 - I.duty, runI = F.findIndex((f) => f.en), anyRun = runI >= 0;
    const L = [
      ['off', !on && !F.some((f) => f.en), 0, 'U', 'Exhaust system switched off', ['f1', 'f2'], 'The whole exhaust system.', ['Was it switched off on purpose, under a permit to work? Check the log.'], ['If it is not authorised, enable it again at once and tell your supervisor. The labs have no extraction.']],
      ['pwr', !r.power, 0, 'U', 'Exhaust fans have no power', ['f1', 'f2'], 'Fan motor supply.', ['Mains failure? Has the generator started? Is the fan panel on the essential supply?'], ['Follow the power failure procedure. The fans restart by themselves when power returns: check they do.']],
      ['none', anyRun === false && (on || I.fm.includes('hand')) && F.every((f, i) => f.fail || I.fm[i] === 'off'), 0, 'U', 'No exhaust fan available', ['f1', 'f2', 'fc'], 'Both fans, and every fume cupboard is affected.', ['Why is each fan unavailable: trip, no airflow, damper, switched Off?', 'Actuator power, mains power, fire signal?'], ['Emergency: follow the site procedure so lab users close sashes and stop work.', 'Call your supervisor and the on-call engineer now.', 'Fix the cause, then reset one fan and get it running.']],
      ['fire', I.fire >= 0, 0, 'U', 'FIRE in fume cupboard bank ' + (I.fire + 1), ['fc', 'lab'], 'Fume cupboard bank ' + (I.fire + 1) + '. Solvent vapour has ignited.', ['Is the fire alarm sounding? Is everyone leaving?'], ['Raise the alarm and evacuate. Call the fire brigade (999 in the UK) and the site emergency number.', 'Do not fight it unless trained and it is safe.']],
      ['evac', I.cL > 100, 0, 'U', 'EVACUATE: lab fumes above the exposure limit', ['lab'], 'The whole lab: fume level ' + Math.round(I.cL) + ' % of the workplace exposure limit (WEL).', ['Why are fumes not being removed: fans, riser or fume cupboards?'], ['Get everyone out of the lab now and close the door.', 'Tell the lab manager and your supervisor. Do not re-enter until extraction is restored and the air is cleared.']],
      ['labh', I.cL > 50 && I.cL <= 100, 0, 'H', 'Lab fume level rising', ['lab'], 'Lab air: ' + Math.round(I.cL) + ' % of the exposure limit.', ['Fume cupboard face velocity? Lab room pressure? Supply air contaminated?'], ['Fix the extraction quickly. Warn lab users to stop work and close sashes.']],
      ['cor', I.cC > 25, 0, 'U', 'Fumes spreading into the corridor', ['lab'], 'Corridor outside the lab: ' + Math.round(I.cC) + ' % of the exposure limit.', ['Is the lab positive? Are doors open?'], ['Clear the corridor. Restore the extraction so the lab goes negative again.']],
      ['lel', Math.max(...I.lel) > 25, 0, 'U', 'Flammable vapour in fume cupboards', ['fc'], 'Fume cupboards: ' + Math.round(Math.max(...I.lel)) + ' % of the lower explosive limit (LEL).', ['Is there enough exhaust through the cupboards?'], ['Stop all work. No switching or sparks near the cupboards. Evacuate.', 'Restore the extraction to clear the vapour.']],
      ['reent', I.cI > 5, 0, 'H', 'Exhaust fumes re-entering the AHU intake', ['in'], 'Roof AHU fresh-air intake: supply air is ' + Math.round(I.cI) + ' % of the exposure limit.', ['Wind speed? Is the nozzle velocity high enough for the plume to clear the roof?'], ['Raise the minimum discharge velocity, or make sure the bypass is working.', 'Tell your supervisor: contaminated supply air goes to the whole lab.']],
      ['cas', !!I.collapsed, 0, 'U', 'Plenum casing buckled', ['pl'], 'The roof plenum casing has collapsed inwards.', ['Inspect from a safe position only.', 'Air now leaks in through the split, so the fans cannot hold pressure.'], ['Report a serious incident. Call the ductwork contractor.', 'Find out why the pressure went beyond the rating.']],
      ['cst', !I.collapsed && r.Pp < -1250, 0, 'U', 'Plenum suction beyond the casing rating', ['pl', 'ps'], 'Roof plenum: true pressure ' + Math.round(r.Pp) + ' Pa, rating −1250 Pa. Damage ' + Math.round(I.stress) + ' %.', ['Why is suction so high: sensor fault, fan in Hand, riser or bypass shut?', 'Why did the high-static safety switch not trip?'], ['Reduce the fan speed now (Hand at a low speed, or stop it).', 'Fix the cause before the casing buckles.']],
      ['chg', on && !!F[I.duty].fail && !F[1 - I.duty].fail && I.fm[1 - I.duty] === 'auto', 0, 'H', 'Duty fan failed: standby in use', ['f' + sn], 'Fan ' + sn + ' is now doing the work.', ['Has fan ' + sn + ' started, with the plenum back at setpoint?'], ['There is no spare fan now. Raise a job to repair fan ' + dn + ' quickly.']],
      ['plo', anyRun && r.Pm > sp + 150, 15, 'U', 'Plenum pressure low (not enough suction)', ['pl', 'ps'], 'Roof plenum, as read by the pressure sensor (PT).', ['Fan speed: already at 100 %?', 'Bypass damper open too far? Backflow down a stopped fan with its damper open?', 'Does the reading make sense? Compare with the trend.'], ['Fix the cause: fan, damper or sensor.', 'If the sensor is faulty, raise a job for the controls engineer.']],
      ['phi', anyRun && r.Pm < sp - 150, 15, 'H', 'Plenum pressure too negative', ['pl', 'ps'], 'Roof plenum, as read by the pressure sensor (PT).', ['A fan in Hand at high speed? Two fans running?', 'Riser or bypass closed when it should be open?'], ['Return fans and dampers to Auto.']],
      ['sen', anyRun && r.Pm > -20 && F[runI].spd > 0.5, 10, 'H', 'Plenum pressure reading not believable', ['ps'], 'The plenum pressure sensor (PT).', ['The fan is running fast, but the sensor says about 0 Pa. Is the sensor tube off or blocked? Is the sensor powered?', 'Check it against a handheld manometer.'], ['Raise a job for the controls engineer. With your supervisor\'s agreement, consider Hand at a safe speed while it is fixed.']],
      ['vlo', anyRun && r.v < I.vmin - 1, 15, 'H', 'Discharge velocity low: weak plume', ['nz' + Math.max(runI, 0)], 'The nozzle on the running fan.', ['Fan speed low? Bypass damper stuck or in Manual?'], ['Return the dampers to Auto or free the stuck actuator.', 'Tell your supervisor: fumes may drift back to the roof intakes.']],
      ['fv', r.fv < 0.4, 10, 'U', 'Fume cupboard face velocity low', ['fc'], 'All fume cupboard banks.', ['Is the plenum pressure normal? If so, check the riser damper (the riser trap).', 'If the plenum is low, the problem is the fans.'], ['Fix the suction problem.', 'Follow the site procedure so lab users stop work until it recovers.']],
      ['rp', r.Pr > -3, 10, 'U', 'Lab room not negative', ['rm'], 'Lab room pressure.', ['Is exhaust lower than supply? Is the supply AHU tracking, or is it in Manual or stuck?', 'Are lab doors propped open?'], ['Restore the exhaust and get the supply back to Auto tracking. Tell the lab users.']],
    ];
    [0, 1].forEach((i) => {
      const n = i + 1, z = 'f' + n;
      L.push(['vsd' + i, F[i].fail === 'trip', 0, 'U', 'Fan ' + n + ' VSD fault (trip)', [z], 'Fan ' + n + ' speed drive (VSD) panel and motor.', ['VSD display: fault code (overcurrent, overvoltage, earth fault)?', 'Local isolator next to the fan: on?', 'Motor hot, noisy or vibrating? Was there a power dip?'], ['Make sure the other fan is running and the plenum pressure has recovered.', 'Reset once only, if site rules allow and the cause is clear.', 'If it trips again, stop resetting and raise an urgent job.']]);
      L.push(['nf' + i, F[i].fail === 'noflow', 0, 'U', 'Fan ' + n + ' airflow failure', [z], 'Fan ' + n + ': running, but its airflow switch proves no flow.', ['Is the air path blocked: riser and bypass both shut?', 'Is the other fan making the plenum so negative that this one stalls?', 'Fan damper really open? Motor really turning? Airflow switch faulty?'], ['Standby should take over: check it did.', 'Find the cause, then reset fan ' + n + '.']]);
      L.push(['df' + i, F[i].fail === 'damper', 0, 'U', 'Fan ' + n + ' damper failed to open', ['fd' + i], 'Fan ' + n + ' damper: its end switch never proved it open, so the fan was not allowed to start.', ['Actuator 24 V power and command signal.', 'Linkage slipped, blades seized or iced? End switch faulty?'], ['Standby should take over: check it did.', 'Raise a job for the controls or mechanical engineer, then reset fan ' + n + '.']]);
      L.push(['hs' + i, F[i].fail === 'hs', 0, 'U', 'Fan ' + n + ' tripped by the high-static safety switch', [z, 'pl'], 'Fan ' + n + ' and the plenum. The hardwired switch tripped it because the suction went past −1200 Pa.', ['What made the suction so high: the pressure sensor reading wrong? A fan in Hand? Riser or bypass shut?', 'Do not just reset: the cause is still there, and the next fan will do the same.'], ['Fix the cause first, then reset the switch and the fan.']]);
      L.push(['ol' + i, F[i].fail === 'ol', 0, 'U', 'Fan ' + n + ' motor overload trip', [z], 'Fan ' + n + ' motor: it got too hot (' + Math.round(I.mot[i].T) + ' °C) from running above its rating.', ['Why was it working so hard: sensor fault? Wrong setpoint? Fan in Hand at 100 %?', 'Motor and bearings: smell, noise, heat?'], ['Let it cool. Fix the cause, then reset.', 'If it trips again, call the electrician.']]);
      L.push(['bt' + i, !!I.burnt[i], 0, 'U', 'Fan ' + n + ' motor burnt out', [z], 'Fan ' + n + ' motor: windings destroyed. There may be smoke on the roof.', ['Smoke or fire? Is the standby running?'], ['Isolate and lock off the motor supply. If there is smoke or fire, raise the fire alarm.', 'The motor must be replaced. Run on the standby fan until then.']]);
      L.push(['mt' + i, I.mot[i].T > 110 && !F[i].fail, 0, 'H', 'Fan ' + n + ' motor running hot', [z], 'Fan ' + n + ' motor: ' + Math.round(I.mot[i].T) + ' °C, drawing ' + f1(r.kw[i]) + ' kW against an 11 kW rating.', ['Why is it overloaded: speed at 100 %? Sensor fault?'], ['Reduce the load before it trips or burns out.']]);
      L.push(['fo' + i, I.fm[i] === 'off', 0, 'H', 'Fan ' + n + ' switched Off', [z], 'Fan ' + n + ' control mode.', ['Is it isolated for maintenance under a permit?'], ['If not, set it back to Auto so it can act as standby.']]);
    });
    Object.keys(DN).forEach((k) => { const a = D[k]; L.push(['dis' + k, a.dt > 20, 0, 'H', DN[k] + ' position does not match command', [k === 'ris' ? 'rs' : k === 'byp' ? 'dm' : 'fd' + k[1]], DN[k] + ' actuator.', ['Command ' + pc(a.cmd) + ', but feedback ' + pc(a.pos) + '.', 'Actuator power (24 V), linkage, seized blades, feedback signal.'], ['Raise a job for the controls or mechanical engineer.', 'Meanwhile, watch the plenum pressure and face velocity closely.']]); });
    const man = Object.keys(D).filter((k) => D[k].man).map((k) => DN[k]); I.fm.forEach((m, i) => { if (m === 'hand') man.push('Fan ' + (i + 1) + ' in Hand'); }); if (I.supMan && !I.site) man.push('Supply air');
    L.push(['man', man.length > 0, 0, 'H', 'Manual override active', ['pl'], man.join(', ') + '.', ['Who set it, and why? Check the log.'], ['Return to Auto as soon as it is safe. In Manual, nothing protects the labs if conditions change.']]);
    return L;
  }
  function explain(I) {
    const r = I.r, F = I.F, D = I.acts, W = [], run = [0, 1].filter((i) => F[i].en);
    if (I.fire >= 0) W.push('<b class="rd">FIRE in fume cupboard bank ' + (I.fire + 1) + '.</b> Solvent vapour built up because the cupboards were not being extracted, and a spark ignited it. This is how a ventilation fault becomes a real accident.');
    if (I.cL > 100) W.push('<b class="rd">EVACUATE:</b> lab fumes are at ' + Math.round(I.cL) + ' % of the exposure limit, and rising for as long as extraction is lost.');
    else if (I.cL > 50) W.push('Lab fumes are at <b>' + Math.round(I.cL) + ' %</b> of the exposure limit, and rising.');
    if (Math.max(...I.lel) > 25 && I.fire < 0) W.push('Flammable solvent vapour inside the fume cupboards is at <b>' + Math.round(Math.max(...I.lel)) + ' % LEL</b>. At 100 %, any spark can ignite it.');
    if (!r.power) W.push('<b>The fans have no power.</b> Nothing is extracting until power returns or the generator picks them up.');
    if (I.collapsed) W.push('<b>The plenum casing has buckled</b> after being held beyond its −1250 Pa rating. Outside air now leaks in through the split.');
    else if (r.Pp < -1250) W.push('The fan is at full speed, the most suction it can make, so the pressure stops at ' + Math.round(r.Pp) + ' Pa. The casing is only rated to −1250 Pa, so <b>damage keeps building: ' + Math.round(I.stress) + ' %</b>.');
    if (F.some((f) => f.fail === 'hs')) W.push('The <b>high-static safety switch</b> tripped ' + [0, 1].filter((i) => F[i].fail === 'hs').map((i) => 'fan ' + (i + 1)).join(' and ') + ' to protect the ductwork. The cause is still there, so any fan that starts will be driven the same way.');
    [0, 1].forEach((i) => { if (I.mot[i].T > 110 && !I.burnt[i]) W.push('Fan ' + (i + 1) + ' motor is at <b>' + Math.round(I.mot[i].T) + ' °C</b>' + (F[i].en ? ', drawing ' + f1(r.kw[i]) + ' kW against an 11 kW rating' : '') + '.' + (I.olFail ? ' Overload protection has failed, so nothing will stop it burning out above 165 °C.' : ' The overload trips at 140 °C.')); });
    if (I.cI > 5) W.push('The plume is too weak for the wind, so <b>exhaust fumes are bending down into the AHU intake</b>: ' + Math.round(I.cI) + ' % of the exposure limit.');
    if (I.sys === 'off' && !run.length) W.push('The system is switched <b>off</b>. Nothing is pulling air out of the labs.');
    if (I.pwrAct) W.push('<b>24 V actuator power is lost.</b> Spring-return actuators go to their fail positions: fan dampers shut, riser and bypass open.');
    [0, 1].forEach((i) => { const f = F[i]; if (f.fail) { const why = { trip: 'its VSD tripped', noflow: 'it ran but proved no airflow', damper: 'its damper never proved open', hs: 'the high-static safety switch tripped it', ol: 'motor overload', burnt: 'its motor burnt out' }[f.fail]; W.push('Fan ' + (i + 1) + ' has <b>failed</b> (' + why + '). ' + (f.fail === 'burnt' ? 'It must be replaced.' : 'It stays locked out until reset.')); } });
    if (I.drift) W.push('<b>Sensor drift:</b> the BMS reads ' + Math.round(r.Pm) + ' Pa, but the true plenum is <b>' + Math.round(r.Pp) + ' Pa</b>. No alarm comes up, because the BMS trusts its sensor.');
    if (I.sfail) W.push('<b>The sensor reads 0 Pa.</b> The controller thinks there is no suction and drives the fan towards 100 %. The true plenum is ' + Math.round(r.Pp) + ' Pa.');
    if (run.length === 2) W.push('<b>Both fans are running</b>, sharing the load. If one pushes the plenum too negative, the slower fan can stall.');
    [0, 1].forEach((i) => { if (F[i].en && r.Q[i] < 1) W.push('Fan ' + (i + 1) + ' is turning but moving <b>almost no air</b> (' + f1(r.Q[i]) + ' m³/s): the air path is blocked, or the plenum is too negative for it at this speed (stall).'); });
    if (run.length) {
      W.push('The labs need <b>' + f1(r.Qd) + ' m³/s</b> and are getting <b>' + f1(Math.max(r.Qr, 0)) + ' m³/s</b>.');
      if (D.ris.pos < 0.6) W.push('The <b>riser damper is only ' + pc(D.ris.pos) + ' open</b>, so the labs are cut off. The plenum can look fine while the fume cupboards starve.');
      [0, 1].forEach((i) => { if (r.Q[i] < -0.3) W.push('<b>Backflow:</b> ' + f1(-r.Q[i]) + ' m³/s of outside air is being sucked backwards down fan ' + (i + 1) + '.'); });
      W.push(r.Qb > 0.2 ? 'To keep the plume fast enough, the <b>bypass damper is ' + pc(D.byp.pos) + ' open</b>, adding ' + f1(r.Qb) + ' m³/s of outside air.' : 'The bypass damper is nearly shut. All the fan air is coming from the labs.');
      W.push(run.map((i) => 'Fan ' + (i + 1) + ': <b>' + pc(F[i].spd) + '</b>, ' + f1(Math.max(r.Q[i], 0)) + ' m³/s, ' + f1(r.kw[i]) + ' kW').join(' · ') + '. Nozzle speed ' + f1(r.v) + ' m/s.');
    }
    if (r.fv < 0.4) W.push('<b>The fume cupboards are pulling only ' + r.fv.toFixed(2) + ' m/s</b> (they need 0.5), so fumes can spill out.');
    if (r.Pr > -3) W.push('<b>The lab is at ' + (r.Pr > 0 ? '+' : '') + f1(r.Pr) + ' Pa</b>, not negative, so air flows out to the corridor.');
    if (W.length < 4 && r.fv >= 0.45 && r.Pr < -8) W.push('<span class="ok">Everything is in balance.</span>');
    return W;
  }
  function controls(I, mode) {
    const site = mode === 'site';
    const fanBox = (i) => ({ t: 'box', title: 'Fan ' + (i + 1), status: () => fanSt(I, i) + ' · ' + f1(Math.max(I.r.Q[i], 0)) + ' m³/s · ' + f1(I.r.kw[i]) + ' kW', items: [
      { t: 'seg', opts: [['auto', 'Auto'], ['hand', 'Hand'], ['off', 'Off']], get: () => I.fm[i], set: (v) => (I.fm[i] = v) },
      { t: 'range', label: 'Hand speed', min: 0, max: 100, get: () => I.fh[i], set: (v) => (I.fh[i] = v), fmt: (v) => v + ' %', dis: () => I.fm[i] !== 'hand' },
      { t: 'btn', label: 'Reset fan ' + (i + 1), on: () => { if (I.burnt[i]) return; const f = I.F[i]; f.trip = 0; f.fail = ''; f.wait = 0; f.proof = 0; }, dis: () => !!I.burnt[i] }] });
    const sash = [0, 1, 2].map((i) => ({ t: 'range', label: 'Bank ' + (i + 1) + ' sashes', min: 0, max: 100, get: () => I.sashes[i], set: (v) => (I.sashes[i] = v), fmt: (v) => v + ' % open' }));
    const lab = [{ t: 'h', text: 'Fume cupboard sashes' }, ...sash, { t: 'grid', items: [{ t: 'btn', label: 'All shut', on: () => (I.sashes = [0, 0, 0]) }, { t: 'btn', label: 'All open', on: () => (I.sashes = [100, 100, 100]) }] }];
    if (site) lab.push({ t: 'h', text: 'From the connected site' }, { t: 'ro', label: 'Supply air from AHU', get: () => f1(I.r.Qs) + ' m³/s' }, { t: 'ro', label: 'Wind', get: () => I.wind + ' m/s' }, { t: 'ro', label: 'Lab occupied', get: () => (I.occ ? 'Yes' : 'No (night)') }, { t: 'ro', label: 'Fan power', get: () => (I.r.power ? 'On' : 'OFF') });
    else lab.push({ t: 'seg', label: 'Lab mode', opts: [[1, 'Occupied'], [0, 'Night setback']], get: () => I.occ, set: (v) => (I.occ = +v) }, { t: 'range', label: 'Wind speed', min: 0, max: 20, get: () => I.wind, set: (v) => (I.wind = v), fmt: (v) => v + ' m/s' },
      { t: 'box', title: 'Supply air (simple stand-in for the AHU)', status: () => 'Now ' + f1(I.Qs) + ' m³/s', items: [{ t: 'seg', opts: [[0, 'Auto (tracks exhaust)'], [1, 'Manual']], get: () => I.supMan, set: (v) => { I.supMan = +v; I.supV = +I.Qs.toFixed(1); } }, { t: 'range', label: 'Manual airflow', min: 0, max: 8, step: 0.1, get: () => I.supV, set: (v) => (I.supV = v), fmt: (v) => v + ' m³/s', dis: () => !I.supMan }] });
    return [
      { label: 'Lab', items: lab },
      { label: 'Fans', items: [{ t: 'seg', label: 'System', opts: [['auto', 'Enabled (Auto)'], ['off', 'Off']], get: () => I.sys, set: (v) => (I.sys = v) }, { t: 'seg', label: 'Duty fan', opts: [[0, 'Fan 1'], [1, 'Fan 2']], get: () => I.duty, set: (v) => (I.duty = +v) }, fanBox(0), fanBox(1),
        { t: 'h', text: 'Setpoints' }, { t: 'range', label: 'Plenum pressure', min: 250, max: 750, step: 25, get: () => I.sp, set: (v) => (I.sp = v), fmt: (v) => '−' + v + ' Pa' }, { t: 'range', label: 'Minimum discharge velocity', min: 10, max: 20, step: 0.5, get: () => I.vmin, set: (v) => (I.vmin = v), fmt: (v) => v + ' m/s' },
        { t: 'hint', text: 'Hand runs a fan at your speed, even with the system Off, like the Hand switch on a VSD. A failed fan stays locked out until you reset it.' }] },
      { label: 'Dampers', items: [...SIM.actControls(I, DN), { t: 'hint', text: 'With no 24 V power, the fan dampers spring shut and the riser and bypass spring open. This is typical, so check your site.' }] },
      { label: 'Faults', items: [{ t: 'grid', items: [
        { t: 'btn', bad: 1, label: 'Fan 1 VSD trip', act: () => I.F[0].trip, on: () => (I.F[0].trip = 1) }, { t: 'btn', bad: 1, label: 'Fan 2 VSD trip', act: () => I.F[1].trip, on: () => (I.F[1].trip = 1) },
        { t: 'btn', bad: 1, label: 'Power dip (both VSDs trip)', act: () => I.F[0].trip && I.F[1].trip, on: () => { I.F[0].trip = 1; I.F[1].trip = 1; } }, { t: 'btn', bad: 1, label: 'Actuator 24 V power lost', act: () => I.pwrAct, on: () => (I.pwrAct ^= 1) },
        { t: 'btn', bad: 1, label: 'Fan 1 damper stuck', act: () => I.acts.f0.stuck, on: () => (I.acts.f0.stuck ^= 1) }, { t: 'btn', bad: 1, label: 'Fan 2 damper stuck', act: () => I.acts.f1.stuck, on: () => (I.acts.f1.stuck ^= 1) },
        { t: 'btn', bad: 1, label: 'Riser actuator stuck', act: () => I.acts.ris.stuck, on: () => (I.acts.ris.stuck ^= 1) }, { t: 'btn', bad: 1, label: 'Bypass actuator stuck', act: () => I.acts.byp.stuck, on: () => (I.acts.byp.stuck ^= 1) },
        { t: 'btn', bad: 1, label: 'Pressure sensor drift +200 Pa', act: () => I.drift, on: () => { I.drift ^= 1; if (I.drift) I.sfail = 0; } }, { t: 'btn', bad: 1, label: 'Pressure sensor failed (0 Pa)', act: () => I.sfail, on: () => { I.sfail ^= 1; if (I.sfail) I.drift = 0; } },
        ...(site ? [] : [{ t: 'btn', bad: 1, label: 'Supply stuck (not tracking)', act: () => I.supStuck, on: () => (I.supStuck ^= 1) }]),
        { t: 'btn', bad: 1, label: 'High-static safety switch failed', act: () => I.hsFail, on: () => (I.hsFail ^= 1) }, { t: 'btn', bad: 1, label: 'Motor overload protection failed', act: () => I.olFail, on: () => (I.olFail ^= 1) }] },
        { t: 'btn', label: 'Clear all faults', on: () => { for (const k in I.acts) I.acts[k].stuck = 0; Object.assign(I, { pwrAct: 0, drift: 0, sfail: 0, supStuck: 0, hsFail: 0, olFail: 0 }); I.F.forEach((f) => (f.trip = 0)); } },
        { t: 'hint', text: 'Clearing a VSD trip does not restart the fan: reset it on the Fans tab. For damage like a burnt-out motor or buckled casing, open the alarm and use Resolve it here.' }] },
    ];
  }
  const learn = `<h3>The control logic</h3><p><b>Fan speed loop:</b> compares the plenum pressure reading with the setpoint and speeds the Auto fan up or down. It only knows what the sensor tells it.</p><p><b>Bypass loop:</b> watches the nozzle air speed. If it is too slow, it opens the bypass to let outside air in.</p><p><b>Start sequence:</b> run command, then the fan damper opens (about 20 s), the end switch proves it, and the VSD ramps up. No airflow within 25 s means fan failed, and the standby starts.</p><p><b>Safety devices:</b> a hardwired high-static switch trips the fans at −1200 Pa, before the casing (rated −1250 Pa) is damaged. Motor overload protection trips at 140 °C.</p>
<h3>Experiments</h3><ol><li>Close all sashes, then open them fully. Watch fan speed and bypass on the Trends tab.</li><li>Trip fan 1 at 1× speed. Count how long the labs lose suction while fan 2's damper opens.</li><li>Put fan 2 in Hand at 90 % with fan 1 in Auto. Fan 1 is throttled down and stalls.</li><li>With only fan 2 running, set fan 1's damper to Manual 100 %: backflow.</li><li>Sensor drift +200 Pa: no alarm, but the true plenum is about −700 Pa.</li><li>Riser damper Manual 20 %: the plenum looks perfect, but the fume cupboards starve.</li><li>Sensor failed: the fan races, the safety switch trips both fans, then fumes and vapour build up in the lab.</li><li>Also fail the safety switch and overload protection: the casing buckles.</li><li>Wind 20 m/s and minimum velocity 10 m/s: fumes curl back into the AHU intake.</li></ol>`;
  const zones = { in: 'r726,216,64,40', lab: 'r32,252,416,266', f1: 'c500,121,52', f2: 'c640,121,52', pl: 'r360,160,360,56', ps: 'c704,174,18', dm: 'r322,156,42,64', rs: 'r380,214,48,32', fd0: 'r466,144,68,20', fd1: 'r606,144,68,20', fc: 'r42,372,296,150', rm: 'r36,258,330,66', nz0: 'c500,72,36', nz1: 'c640,72,36' };
  const trends = [
    { lo: -1500, hi: 0, fmt: (v) => v + ' Pa', series: [['Plenum, BMS reading', 'var(--cob)', (I) => I.r.Pm], ['Plenum, true value', 'var(--red)', (I) => I.r.Pp, 1], ['Setpoint', 'var(--mut)', (I) => -I.sp, 1]] },
    { lo: -100, hi: 120, fmt: (v) => v, series: [['Fan 1 speed %', 'var(--cob)', (I) => I.F[0].spd * 100], ['Fan 2 speed %', '#8a5cf6', (I) => I.F[1].spd * 100], ['Bypass %', 'var(--amb)', (I) => I.acts.byp.pos * 100], ['Face velocity, % of 0.5 m/s', 'var(--grn)', (I) => (I.r.fv / 0.5) * 100], ['Room Pa ×2', 'var(--red)', (I) => I.r.Pr * 2]] },
  ];
  SIM.UNITS.strobic = {
    id: 'strobic', name: 'Strobic lab exhaust', group: 'Ventilation', blurb: 'High-plume exhaust fans for the fume cupboards: duty and standby fans, fan, riser and bypass dampers, plenum pressure control, and lab air quality.',
    make, step, repair, clearHistory,
    view: { svg, draw, tips, gauges, points, alarms, explain, controls, learn, zones, trends },
  };
})();

