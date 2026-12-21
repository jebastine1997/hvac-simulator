/* Shared physics + control helpers. No DOM here, so models can be tested in Node. */
var SIM = globalThis.SIM || (globalThis.SIM = {});
(function () {
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const sq = Math.sqrt;
  /* actuator: damper or valve with stroke time, manual override, stuck fault, spring-return fail position */
  function act(pos, fail, stroke) { return { pos, cmd: pos, stuck: 0, man: 0, manV: Math.round(pos * 100), fail, stroke: stroke || 20, dt: 0 }; }
  function actStep(a, dt, pwrLost) {
    if (a.man) a.cmd = a.manV / 100;
    const tg = pwrLost ? a.fail : a.cmd, rate = pwrLost ? 1 / 10 : 1 / a.stroke;
    if (pwrLost || !a.stuck) a.pos += clamp(tg - a.pos, -rate * dt, rate * dt);
    a.dt = Math.abs(a.cmd - a.pos) > 0.15 ? a.dt + dt : 0;
  }
  /* PI controller, velocity form (bumpless, no wind-up) */
  const PI = (out) => ({ out: out || 0, e: 0 });
  function piStep(o, e, kp, ti, dt, lo, hi) { o.out = clamp(o.out + kp * (e - o.e) + (kp / ti) * e * dt, lo, hi); o.e = e; return o.out; }
  const lag = (x, tg, dt, tau) => x + (tg - x) * Math.min(1, dt / tau);
  /* bisection: f decreasing in x, find f(x)=0 */
  function bisect(f, lo, hi, n) { for (let k = 0; k < (n || 50); k++) { const m = (lo + hi) / 2; if (f(m) > 0) lo = m; else hi = m; } return (lo + hi) / 2; }
  /* psychrometrics (sea level) */
  const pws = (T) => 610.94 * Math.exp((17.625 * T) / (T + 243.04));
  const wFromRH = (T, RH) => { const pw = (pws(T) * RH) / 100; return (0.622 * pw) / (101325 - pw); };
  const RHfromW = (T, w) => clamp((100 * ((w * 101325) / (0.622 + w))) / pws(T), 0, 100);
  /* damper conductance with leakage */
  const cd = (t, cm, lk) => { lk = lk == null ? 0.004 : lk; return cm * (lk + (1 - lk) * Math.pow(clamp(t, 0, 1), 1.8)); };
  /* equal-percentage valve */
  const eqpc = (p) => (p <= 0.002 ? 0 : Math.pow(30, p - 1) * clamp(p * 4, 0, 1));
  /* counterflow heat-exchanger effectiveness */
  function eff(UA, Ca, Cw) {
    if (Ca <= 1e-6 || Cw <= 1e-6) return 0;
    const Cmin = Math.min(Ca, Cw), Cmax = Math.max(Ca, Cw), Cr = Cmin / Cmax, N = UA / Cmin;
    if (Math.abs(1 - Cr) < 1e-6) return N / (1 + N);
    const x = Math.exp(-N * (1 - Cr)); return (1 - x) / (1 - Cr * x);
  }
  /* coil heat transfer: returns kW moved from hot side to cold side */
  function hx(UA, Ca, Cw, Thot, Tcold) { if (Thot <= Tcold) return 0; const e = eff(UA, Ca, Cw); return e * Math.min(Ca, Cw) * (Thot - Tcold); }
  /* motor winding temperature (rated power in kW) */
  function motorStep(m, kw, rated, dt, running) { const tg = running ? 40 + 70 * (kw / rated) ** 2 : 15; m.T += ((tg - m.T) * dt) / 120; }
  /* fan / pump drive */
  const drive = () => ({ run: 0, en: 0, spd: 0, trip: 0, fail: '', wait: 0, proof: 0 });
  function logOnce(I, k, msg) { if (!I.flags[k]) { I.flags[k] = 1; I.log.unshift({ t: I.t, msg }); } }
  function logMsg(I, msg) { I.log.unshift({ t: I.t, msg }); if (I.log.length > 80) I.log.pop(); }
  const f1 = (v) => (Math.abs(v) < 0.05 ? 0 : v).toFixed(1), pc = (v) => Math.round(v * 100) + ' %';
  /* base instance */
  const base = (x) => Object.assign({ t: 0, log: [], flags: {}, since: {}, hist: [], r: {} }, x);
  Object.assign(SIM, { clamp, sq, act, actStep, PI, piStep, lag, bisect, pws, wFromRH, RHfromW, cd, eqpc, eff, hx, motorStep, drive, logOnce, logMsg, f1, pc, base, UNITS: SIM.UNITS || {} });
})();
/* ---------- resolving alarms: timed jobs and step builders (no DOM) ---------- */
(function () {
  const mins = (s) => (s >= 90 ? Math.round(s / 60) + ' min' : Math.round(s) + ' s');
  /* a job takes simulated time, like waiting for an engineer or the fire brigade */
  SIM.job = (I, key, secs, label, done) => {
    I.jobs = I.jobs || [];
    if (I.jobs.some((j) => j.k === key)) return 'Already in progress.';
    I.jobs.push({ k: key, end: I.t + secs, label, done });
    SIM.logMsg(I, 'Started: ' + label + ' (about ' + mins(secs) + ')');
    return 'Started. It takes about ' + mins(secs) + ' of simulated time: speed up to 20× or 60× to wait.';
  };
  SIM.jobLeft = (I, key) => { const j = (I.jobs || []).find((x) => x.k === key); return j ? Math.max(0, j.end - I.t) : 0; };
  SIM.tickJobs = (I) => {
    if (!I.jobs || !I.jobs.length) return;
    I.jobs = I.jobs.filter((j) => { if (I.t < j.end) return true; const m = j.done(I); SIM.logMsg(I, 'Done: ' + j.label + (m ? '. ' + m : '')); return false; });
  };
  SIM.mins = mins;
  /* step builders. A step: { l: label, go(I) -> message, ok(I) -> done?, key: job key } */
  SIM.FX = {
    /* immediate action */
    act: (l, go, ok) => ({ l, go, ok }),
    /* look and report: diagnosis, no change */
    look: (l, say) => ({ l, look: 1, go: say }),
    /* timed job; pre(I) may refuse with a reason */
    job: (l, key, secs, done, ok, pre) => ({ l, key, ok, go: (I) => { const no = pre && pre(I); if (no) return no; if (ok && ok(I)) return 'Nothing to do: already fine.'; return SIM.job(I, key, secs, l, done); } }),
    /* put every actuator back in Auto */
    auto: (l, fn, ok) => ({ l, go: (I) => { fn(I); return 'Done.'; }, ok }),
  };
})();
