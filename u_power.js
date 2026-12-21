/* Power: mains (DNO) supply, automatic transfer switch (ATS), standby diesel generator with start sequence, battery, fuel, cooling, load and test runs. */
(function () {
  const { clamp, logOnce, logMsg, f1, base } = SIM;
  const RATING = 400, TANK = 2000;
  function make() {
    const I = base({ dno: 1, gmode: 'auto', gst: 'standby', fail: '', tC: 0, tR: 0, tM: 0, attempts: 0, rpm: 0, Te: 30, fuel: 1800, battV: 26, battF: 0, coolF: 0, atsF: 0, fuelLeak: 0, shed: 0, ovT: 0, hours: 0, onLoad: 0, wasOff: 0,
      sup: { load: 260 } });
    for (let i = 0; i < 50; i++) step(I, 0.1, null);
    clearHistory(I); return I;
  }
  function clearHistory(I) { I.t = 0; I.log = []; I.flags = {}; I.since = {}; I.hist = []; }
  function step(I, dt, ext) {
    I.t += dt;
    const test = I.gmode === 'test', need = !I.dno || test, avail = I.gmode !== 'off';
    /* battery: the charger keeps it up while there is mains */
    I.battV = clamp(I.battV + ((I.battF ? 17 : I.dno ? 26.5 : 24) - I.battV) * dt / 30, 10, 27);
    if (!I.dno) { I.tM = 0; if (!I.flags.mf) { I.flags.mf = 1; logMsg(I, 'MAINS FAILED: supply lost from the network'); } } else { I.tM += dt; if (I.flags.mf) { I.flags.mf = 0; logMsg(I, 'Mains supply back'); } }
    /* generator sequence */
    switch (I.gst) {
      case 'standby': if (need && avail && !I.fail) { I.gst = 'crank'; I.tC = 0; I.attempts = 1; logMsg(I, test ? 'Generator test started' : 'Generator start signal: cranking'); } break;
      case 'crank':
        I.tC += dt; I.rpm = I.battV > 20 ? 250 : 80;
        if (I.fuel <= 1) { I.fail = 'fuel'; I.gst = 'fault'; logMsg(I, 'GENERATOR FAILED TO START: no fuel'); break; }
        if (I.battV > 20 && I.tC > 4) { I.gst = 'runup'; I.tR = 0; break; }
        if (I.tC > 6) { if (I.attempts >= 3) { I.fail = 'nostart'; I.gst = 'fault'; logMsg(I, 'GENERATOR FAILED TO START: 3 crank attempts, battery ' + f1(I.battV) + ' V'); } else { I.attempts++; I.tC = 0; } }
        break;
      case 'runup': I.tR += dt; I.rpm = Math.min(1500, I.rpm + dt * 600); if (I.tR > 5) { if (I.atsF) { I.gst = 'run'; logOnce(I, 'ats', 'ATS FAILED TO TRANSFER: generator running at full speed but not connected to the load'); } else { I.gst = 'onload'; I.onLoad = 0; logMsg(I, 'Generator on load: ATS transferred the essential board'); } } break;
      case 'run': if (!I.atsF) { I.gst = 'onload'; logMsg(I, 'ATS transferred'); } if (!need) { I.gst = 'cool'; I.tR = 0; } break;
      case 'onload':
        I.onLoad += dt;
        if (!need && I.tM > 30) { I.gst = 'cool'; I.tR = 0; logMsg(I, 'Load back on mains. Generator running off-load to cool down'); }
        break;
      case 'cool': I.tR += dt; if (need && avail) { I.gst = 'runup'; I.tR = 4; } else if (I.tR > 120) { I.gst = 'standby'; I.rpm = 0; logMsg(I, 'Generator stopped and back on standby'); } break;
      case 'fault': I.rpm = Math.max(0, I.rpm - dt * 500); break;
    }
    if (!avail && I.gst !== 'standby' && I.gst !== 'fault') { I.gst = 'standby'; I.rpm = 0; }
    const running = ['runup', 'run', 'onload', 'cool'].includes(I.gst);
    if (!running && I.gst !== 'crank') I.rpm = Math.max(0, I.rpm - dt * 500);
    /* load, fuel and engine temperature */
    const loadReq = (ext ? ext.load : I.sup.load) * (I.shed ? 0.7 : 1);
    const load = I.gst === 'onload' ? loadReq : 0;
    if (running) { I.hours += dt / 3600; I.fuel = Math.max(0, I.fuel - ((5 + 0.27 * load) / 3600) * dt); }
    if (I.fuelLeak) I.fuel = Math.max(0, I.fuel - 0.05 * dt);
    if (running && I.fuel <= 0) { I.fail = 'fuel'; I.gst = 'fault'; logMsg(I, 'GENERATOR STOPPED: out of fuel. Essential supplies lost'); }
    const TeT = running ? (I.coolF ? 140 : 80 + 10 * (load / RATING)) : 25;
    I.Te += (TeT - I.Te) * Math.min(1, dt / (I.coolF ? 120 : 200));
    if (running && I.Te > 105) { I.fail = 'temp'; I.gst = 'fault'; logMsg(I, 'GENERATOR SHUTDOWN: coolant ' + Math.round(I.Te) + ' °C (radiator fan failed)'); }
    if (load > RATING * 1.1) { I.ovT += dt; if (I.ovT > 10) { I.fail = 'over'; I.gst = 'fault'; logMsg(I, 'GENERATOR TRIPPED ON OVERLOAD: ' + Math.round(load) + ' kW on a ' + RATING + ' kW set'); } } else I.ovT = 0;
    if (I.fuel < TANK * 0.25) logOnce(I, 'fl', 'Generator fuel below 25 %');
    const gen = I.gst === 'onload';
    /* supplies: non-essential boards are on mains only; essential boards on mains or generator */
    const essOnGen = gen && (test || !I.dno);
    I.r = { mains: !!I.dno, gen, ess: (!!I.dno && !essOnGen) || gen, load, loadReq, running, test, hrs: I.hours };
  }
  function repair(I) { Object.assign(I, { dno: 1, gmode: 'auto', gst: 'standby', fail: '', battF: 0, coolF: 0, atsF: 0, fuelLeak: 0, fuel: 1800, battV: 26, Te: 30, rpm: 0, shed: 0, jobs: [], flags: {} }); }
  const gW = (I) => (I.gmode === 'off' ? 'OFF (not available)' : { standby: 'Standby (auto)', crank: 'Cranking, attempt ' + I.attempts, runup: 'Running up', run: 'RUNNING, NOT ON LOAD', onload: I.r.test ? 'On load (TEST)' : 'ON LOAD', cool: 'Cooling down off-load', fault: 'FAULT: ' + { nostart: 'failed to start', fuel: 'out of fuel', temp: 'overheated', over: 'overload' }[I.fail] }[I.gst]);
  const svg = () => `<svg viewBox="0 0 1000 560" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Power: incoming mains, ATS, standby generator with battery, fuel tank and radiator, essential and non-essential switchboards">
 <g data-tip="dno"><rect x="40" y="60" width="170" height="90" rx="8" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="125" y="90" text-anchor="middle" style="font-weight:700">Mains (network)</text><text id="mt" x="125" y="118" text-anchor="middle"></text><path d="M80 60 L95 30 L110 60 M140 60 L155 30 L170 60" stroke="var(--ink)" fill="none"/></g>
 <path id="mline" d="M210 105 H420" stroke="var(--amb)" stroke-width="6"/>
 <g data-tip="ats"><rect x="420" y="70" width="120" height="160" rx="8" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="480" y="96" text-anchor="middle" style="font-weight:700">ATS</text><line id="sw" x1="455" y1="185" x2="505" y2="105" stroke="var(--ink)" stroke-width="6" stroke-linecap="round"/><text id="atst" x="480" y="216" text-anchor="middle" class="s"></text></g>
 <g data-tip="gen"><rect x="60" y="300" width="260" height="150" rx="10" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="190" y="328" text-anchor="middle" style="font-weight:700">Standby generator</text><circle cx="120" cy="385" r="34" fill="var(--bg)" stroke="var(--ink)" stroke-width="3"/><g id="gfan" class="spin"><path d="M100 385 h40 M120 365 v40" stroke="var(--ink)" stroke-width="4"/></g><text id="gt" x="170" y="370" class="s"></text><text id="gr" x="170" y="392" class="s"></text><text id="ge" x="170" y="414" class="s"></text><g id="smk"></g></g>
 <path id="gline" d="M320 375 H480 V230" stroke="var(--amb)" stroke-width="6" fill="none"/>
 <g data-tip="batt"><rect x="70" y="470" width="90" height="50" rx="4" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="115" y="490" text-anchor="middle" class="m s">start battery</text><text id="bt" x="115" y="510" text-anchor="middle" class="s"></text></g>
 <g data-tip="fuel"><rect x="190" y="470" width="120" height="70" rx="4" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><rect id="fl" x="192" y="472" width="116" height="66" fill="#b5863a" opacity=".6"/><text x="250" y="555" text-anchor="middle" class="m s">fuel tank</text><text id="ft" x="250" y="510" text-anchor="middle" class="s"></text></g>
 <g data-tip="rad"><rect x="10" y="320" width="40" height="110" fill="var(--bg)" stroke="var(--ink)"/>${[0, 1, 2, 3, 4].map((k) => `<line x1="12" x2="48" y1="${330 + k * 22}" y2="${330 + k * 22}" stroke="var(--mut)"/>`).join('')}<text x="30" y="448" text-anchor="middle" class="m s">radiator</text></g>
 <path d="M540 150 H640" stroke="var(--amb)" stroke-width="6" id="eline"/>
 <g data-tip="ess"><rect x="640" y="90" width="320" height="140" rx="8" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="652" y="116" style="font-weight:700">Essential board</text><text x="652" y="140" class="s">Lab exhaust and supply, server room,</text><text x="652" y="158" class="s">process loop, chemical store, smoke control,</text><text x="652" y="176" class="s">heating boilers, foul pumps, fire systems</text><text id="et" x="652" y="210"></text></g>
 <path id="nline" d="M210 120 H380 V330 H640" stroke="var(--amb)" stroke-width="6" fill="none"/>
 <g data-tip="ness"><rect x="640" y="280" width="320" height="110" rx="8" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="652" y="306" style="font-weight:700">Non-essential board</text><text x="652" y="330" class="s">Chillers, heat pumps, steam boiler,</text><text x="652" y="348" class="s">office AHU and fan coils</text><text id="nt" x="652" y="374"></text></g>
 <text id="ld" x="800" y="430" text-anchor="middle" class="s"></text>
 <g class="hl" pointer-events="none"></g>
</svg>`;
  function draw(I, q) {
    const r = I.r, onC = (b) => (b ? 'var(--amb)' : '#bbb');
    q('mt').textContent = I.dno ? 'Healthy' : 'FAILED'; q('mt').style.fill = I.dno ? 'var(--grn)' : 'var(--red)';
    q('mline').setAttribute('stroke', onC(I.dno)); q('nline').setAttribute('stroke', onC(I.dno)); q('gline').setAttribute('stroke', onC(I.rpm > 1400));
    const toGen = r.gen; q('sw').setAttribute('x2', toGen ? 580 : 505); q('sw').setAttribute('y2', toGen ? 220 : 105);
    q('atst').textContent = toGen ? 'on GENERATOR' : 'on MAINS'; q('eline').setAttribute('stroke', onC(r.ess));
    q('et').textContent = r.ess ? (toGen ? 'Supplied by the generator' : 'Supplied by mains') : 'NO SUPPLY'; q('et').style.fill = r.ess ? 'var(--ink)' : 'var(--red)';
    q('nt').textContent = I.dno ? 'Supplied by mains' : 'NO SUPPLY (not on the generator)'; q('nt').style.fill = I.dno ? 'var(--ink)' : 'var(--red)';
    q('gfan').style.animationPlayState = I.rpm > 100 ? 'running' : 'paused';
    q('gt').textContent = gW(I); q('gt').style.fill = I.gst === 'fault' || I.gst === 'run' ? 'var(--red)' : 'var(--ink)';
    q('gr').textContent = Math.round(I.rpm) + ' rpm · ' + Math.round(r.load) + ' kW of ' + RATING; q('ge').textContent = 'Coolant ' + Math.round(I.Te) + ' °C'; q('ge').style.fill = I.Te > 100 ? 'var(--red)' : 'var(--ink)';
    q('smk').innerHTML = I.rpm > 1000 ? '<circle cx="290" cy="290" r="10" fill="#999" opacity=".6"/><circle cx="300" cy="270" r="14" fill="#aaa" opacity=".4"/>' : '';
    q('bt').textContent = f1(I.battV) + ' V'; q('bt').style.fill = I.battV < 21 ? 'var(--red)' : 'var(--ink)';
    const fr = I.fuel / TANK; q('fl').setAttribute('height', 66 * fr); q('fl').setAttribute('y', 472 + 66 * (1 - fr)); q('ft').textContent = Math.round(I.fuel) + ' L · ' + (r.load > 0 ? f1(I.fuel / (5 + 0.27 * r.load)) + ' h left' : Math.round(fr * 100) + ' %');
    q('ld').textContent = 'Essential load ' + Math.round(r.loadReq) + ' kW' + (I.shed ? ' (non-critical loads shed)' : '');
  }
  function tips(I) {
    const r = I.r;
    return { dno: ['Mains supply', 'The incoming supply from the electricity network (DNO). Everything runs on it normally.', () => (I.dno ? 'Healthy' : 'FAILED')],
      ats: ['Automatic transfer switch (ATS)', 'Switches the essential board from mains to the generator when mains fails, and back again 30 s after mains returns. There is a short break each way.', () => (r.gen ? 'On generator' : 'On mains') + (I.atsF ? ' · FAULTY' : '')],
      gen: ['Standby diesel generator', 'Starts when mains fails: cranks (up to 3 attempts), runs up to 1500 rpm, then the ATS transfers. After mains returns it runs off-load for 2 minutes to cool down.', () => gW(I) + ' · ' + Math.round(I.rpm) + ' rpm · ' + Math.round(r.load) + ' kW · ' + f1(I.hours) + ' run hours'],
      batt: ['Start battery', 'Cranks the engine. A charger keeps it topped up from mains. A weak battery is the most common reason a generator fails to start.', () => f1(I.battV) + ' V' + (I.battF ? ' · FAULTY' : '')],
      fuel: ['Fuel tank', 'Day tank of diesel. About 0.27 L per kWh plus idling.', () => Math.round(I.fuel) + ' L' + (I.fuelLeak ? ' · LEAKING' : '')],
      rad: ['Radiator', 'Cools the engine. If its fan fails, the coolant overheats and the engine shuts itself down.', () => 'Coolant ' + Math.round(I.Te) + ' °C' + (I.coolF ? ' · FAN FAILED' : '')],
      ess: ['Essential board', 'Plant that must keep running in a power cut. It can be fed by the generator.', () => (r.ess ? 'Live' : 'DEAD') + ' · ' + Math.round(r.loadReq) + ' kW'],
      ness: ['Non-essential board', 'Big plant that the generator is not sized for. It stops in a power cut.', () => (I.dno ? 'Live' : 'DEAD')] };
  }
  const gauges = (I) => [['gM', 'Mains', I.dno ? 'On' : 'FAILED', I.dno ? 1 : 0, I.dno ? 0 : 2, 'Mains', ''], ['gG', 'Generator', gW(I), I.rpm / 1500, I.gst === 'fault' || I.gst === 'run' ? 2 : I.r.gen ? 1 : 0, 'Generator', ''], ['gL', 'Gen load', Math.round(I.r.load) + ' kW', I.r.load / RATING, I.r.load > RATING ? 2 : I.r.load > RATING * 0.9 ? 1 : 0, 'Generator load', 'Rated ' + RATING + ' kW.'], ['gF', 'Fuel', Math.round((I.fuel / TANK) * 100) + ' %', I.fuel / TANK, I.fuel < TANK * 0.1 ? 2 : I.fuel < TANK * 0.25 ? 1 : 0, 'Fuel', ''], ['gB', 'Battery', f1(I.battV) + ' V', (I.battV - 10) / 17, I.battV < 21 ? 2 : 0, 'Start battery', 'About 26 V on charge.'], ['gT', 'Coolant', Math.round(I.Te) + ' °C', I.Te / 110, I.Te > 100 ? 2 : I.Te > 95 ? 1 : 0, 'Engine coolant', 'Shuts down at 105 °C.']];
  const points = (I) => [['Mains', I.dno ? 'Healthy' : 'Failed'], ['Generator', gW(I)], ['Generator mode', I.gmode.toUpperCase()], ['ATS', I.r.gen ? 'Generator' : 'Mains'], ['Engine speed', Math.round(I.rpm) + ' rpm'], ['Generator load', Math.round(I.r.load) + ' kW'], ['Essential load', Math.round(I.r.loadReq) + ' kW'], ['Fuel', Math.round(I.fuel) + ' L'], ['Battery', f1(I.battV) + ' V'], ['Coolant', Math.round(I.Te) + ' °C'], ['Run hours', f1(I.hours)], ['Essential board', I.r.ess ? 'Live' : 'Dead']];
  function alarms(I) {
    const r = I.r;
    return [
      ['mf', !I.dno, 0, 'U', 'Mains supply failed', ['dno'], 'Incoming mains.', ['Is it the whole site or one board? Did the generator start and take the load?'], ['Follow the power failure procedure. Report to the network operator.']],
      ['gns', I.gst === 'fault' && I.fail === 'nostart', 0, 'U', 'Generator failed to start', ['gen', 'batt'], 'Standby generator.', ['Battery voltage? Fuel? Emergency stop pressed?'], ['Fix the cause, reset the generator, start it.']],
      ['gfu', I.gst === 'fault' && I.fail === 'fuel', 0, 'U', 'Generator out of fuel', ['fuel'], 'Fuel tank.', ['Leak? Fuel deliveries missed?'], ['Get a fuel delivery, prime the fuel system, reset.']],
      ['gte', I.gst === 'fault' && I.fail === 'temp', 0, 'U', 'Generator shut down: engine overheated', ['rad'], 'Radiator.', ['Radiator fan, coolant level, blocked core?'], ['Fix the cooling, let it cool, reset.']],
      ['gov', I.gst === 'fault' && I.fail === 'over', 0, 'U', 'Generator tripped on overload', ['gen', 'ess'], 'Generator breaker.', ['Too much plant on the essential board?'], ['Shed load, reset, restart.']],
      ['ats', I.gst === 'run' && I.atsF, 5, 'U', 'Generator running but ATS did not transfer', ['ats'], 'Automatic transfer switch.', ['ATS controller fault? Motor operator?'], ['Transfer by hand at the ATS, following the switching procedure.']],
      ['ess', !r.ess, 15, 'U', 'Essential board has no supply', ['ess'], 'Essential board.', ['Mains and generator both unavailable?'], ['Restore one supply urgently: lab exhaust, fire systems and the server room cooling are all off.']],
      ['fl', I.fuel < TANK * 0.25, 0, I.fuel < TANK * 0.1 ? 'U' : 'H', 'Generator fuel low', ['fuel'], 'Fuel tank: ' + Math.round(I.fuel) + ' L.', ['Leak? When was the last delivery?'], ['Order fuel.']],
      ['bl', I.battV < 21, 30, 'H', 'Generator start battery low', ['batt'], 'Start battery.', ['Charger working? Battery old?'], ['Replace the battery before mains fails.']],
      ['off', I.gmode === 'off', 0, 'U', 'Generator not in Auto', ['gen'], 'The generator will not start in a power cut.', ['Left Off after maintenance?'], ['Return it to Auto.']],
      ['tst', I.gmode === 'test', 0, 'H', 'Generator on test', ['gen'], 'Generator test run.', ['Planned test?'], ['Return to Auto when the test is done.']],
    ];
  }
  function explain(I) {
    const r = I.r, W = [];
    W.push(I.dno ? 'Mains is healthy.' : '<b class="rd">Mains has failed.</b> The non-essential board (chillers, heat pumps, steam boiler, office plant) is dead.');
    W.push('Generator: <b>' + gW(I) + '</b>.' + (r.gen ? ' It carries ' + Math.round(r.load) + ' kW of the essential board (rated ' + RATING + ' kW).' : ''));
    if (I.gst === 'run' && I.atsF) W.push('<b class="rd">The generator is running but the ATS did not switch over</b>, so nothing is getting its power. Transfer by hand.');
    if (r.gen) W.push('Fuel lasts about <b>' + f1(I.fuel / (5 + 0.27 * r.load)) + ' hours</b> at this load. Coolant ' + Math.round(I.Te) + ' °C.');
    if (!r.ess) W.push('<b class="rd">The essential board is dead:</b> lab exhaust, fire systems, server room cooling and foul pumps have no power.');
    if (I.dno && I.gst === 'standby' && I.gmode === 'auto') W.push('Everything is normal. Try <b>Mains fails</b> on the Supplies tab and watch the start sequence, or a <b>monthly test</b>.');
    return W;
  }
  function controls(I, mode) {
    const site = mode === 'site';
    return [
      { label: 'Supplies', items: [{ t: 'seg', label: 'Mains', opts: [[1, 'Healthy'], [0, 'Fails']], get: () => I.dno, set: (v) => (I.dno = +v) }, ...(site ? [{ t: 'ro', label: 'Essential load (from the site)', get: () => Math.round(I.r.loadReq) + ' kW' }] : [{ t: 'range', label: 'Essential load', min: 0, max: 600, step: 10, get: () => I.sup.load, set: (v) => (I.sup.load = v), fmt: (v) => v + ' kW' }]), { t: 'hint', text: 'Power cuts are normal events. What matters is that the generator starts, the ATS transfers and every essential system restarts.' }] },
      { label: 'Generator', items: [{ t: 'seg', label: 'Mode', opts: [['auto', 'Auto'], ['test', 'Test on load'], ['off', 'Off']], get: () => I.gmode, set: (v) => (I.gmode = v) }, { t: 'btn', label: 'Reset generator fault', on: () => { if (I.gst === 'fault') { I.gst = 'standby'; I.fail = ''; I.attempts = 0; } } }, { t: 'btn', label: 'Transfer by hand at the ATS', on: () => { if (I.gst === 'run') { I.gst = 'onload'; logMsg(I, 'ATS transferred by hand'); } }, dis: () => I.gst !== 'run' }, { t: 'btn', label: 'Shed non-critical load', act: () => I.shed, on: () => (I.shed ^= 1) }, { t: 'hint', text: 'A monthly test runs the generator on load for real. Mains stays as backup.' }] },
      { label: 'Faults', items: [{ t: 'grid', items: [{ t: 'btn', bad: 1, label: 'Start battery faulty', act: () => I.battF, on: () => (I.battF ^= 1) }, { t: 'btn', bad: 1, label: 'Radiator fan failed', act: () => I.coolF, on: () => (I.coolF ^= 1) }, { t: 'btn', bad: 1, label: 'ATS fails to transfer', act: () => I.atsF, on: () => (I.atsF ^= 1) }, { t: 'btn', bad: 1, label: 'Fuel leak', act: () => I.fuelLeak, on: () => (I.fuelLeak ^= 1) }, { t: 'btn', bad: 1, label: 'Left in Off after a service', act: () => I.gmode === 'off', on: () => (I.gmode = 'off') }] }, { t: 'hint', text: 'Most of these stay hidden until the mains fails. Use the Maintenance tab, or try a test run.' }] },
    ];
  }
  const learn = `<h3>How it works</h3><p>Normally everything runs on <b>mains</b>. Plant that must keep running is wired to an <b>essential board</b>. When mains fails, the <b>generator</b> starts by itself, runs up to speed, and the <b>ATS</b> switches the essential board over to it: about 15 seconds without power. Big plant (chillers, heat pumps, steam boiler) is on the <b>non-essential board</b>, so it stays off until mains returns.</p><p>When mains comes back, the ATS waits 30 seconds to be sure it is stable, switches back, and the generator cools down off-load before stopping.</p><h3>Experiments</h3><ol><li>Mains fails: watch crank, run-up and transfer.</li><li>Battery faulty, then mains fails: three crank attempts, then fail to start.</li><li>Radiator fan failed during a long outage: the engine overheats and shuts down.</li><li>ATS fails to transfer: the generator runs but nothing gets power.</li><li>Fuel leak: the tank empties and the generator stops mid-outage.</li><li>Essential load 600 kW: overload trip.</li></ol>`;
  const zones = { dno: 'r36,24,178,130', ats: 'r416,66,128,168', gen: 'r56,296,268,158', batt: 'r66,466,98,58', fuel: 'r186,466,128,90', rad: 'r6,316,48,136', ess: 'r636,86,328,148', ness: 'r636,276,328,118' };
  const trends = [{ lo: 0, hi: 500, fmt: (v) => v, series: [['Gen load kW', 'var(--amb)', (I) => I.r.load], ['Engine rpm ÷4', 'var(--cob)', (I) => I.rpm / 4], ['Coolant °C ×4', 'var(--red)', (I) => I.Te * 4]] }];
  SIM.UNITS.power = { id: 'power', name: 'Power and standby generator', group: 'Power', blurb: 'Mains, automatic transfer switch and the standby diesel generator: start sequence, battery, fuel, cooling, load and monthly test runs.', make, step, repair, clearHistory, view: { wide: 1, svg, draw, tips, gauges, points, alarms, explain, controls, learn, zones, trends } };
})();
