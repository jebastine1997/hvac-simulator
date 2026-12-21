/* Steam boiler: high/low fire on pressure switches, water level control with feed pump, two low-water cut-outs, safety valve, tube overheating, vessel overpressure. */
(function () {
  const { clamp, lag, logOnce, logMsg, f1, pc, base } = SIM;
  const Tsat = (P) => 100 + 9.4 * Math.max(P, 0);
  function make() {
    const I = base({ sys: 'auto', P: 8, lvl: 50, burn: 1, bst: 'run', purge: 0, lock: '', tubeT: 185, fp: 0, fpm: 'auto', lw2: 0, dead: '', svQ: 0,
      fpFail: 0, lwcoFail: 0, pswStuck: 0, svStuck: 0, flameF: 0, tankEmpty: 0, sup: { auto: 0.08, hum: 0.006 } });
    for (let i = 0; i < 2000; i++) step(I, 0.1, null);
    clearHistory(I); return I;
  }
  function clearHistory(I) { I.t = 0; I.log = []; I.flags = {}; I.since = {}; I.hist = []; }
  function step(I, dt, ext) {
    I.t += dt;
    const power = ext ? ext.power !== false : true, dead = !!I.dead;
    const hum = ext ? ext.hum : I.sup.hum, auto = I.sup.auto;
    /* burner control on pressure switches */
    const can = I.sys === 'auto' && power && !I.lock && !dead && (I.lvl > 30 || I.lwcoFail);
    if (!can) { I.burn = 0; if (I.bst !== 'lock') I.bst = 'off'; }
    else if (I.pswStuck) { I.bst = 'run'; I.burn = 2; }
    else {
      if (I.bst === 'off' && I.P < 7.8) { I.bst = 'purge'; I.purge = 0; }
      if (I.bst === 'purge') { I.purge += dt; if (I.purge > 20) { if (I.flameF) { I.lock = 'flame'; I.bst = 'lock'; logMsg(I, 'Steam boiler lockout: flame failure on ignition'); } else { I.bst = 'run'; I.burn = 1; } } }
      if (I.bst === 'run') { if (I.burn === 1 && I.P < 7.3) I.burn = 2; else if (I.burn === 2 && I.P > 8.0) I.burn = 1; else if (I.burn === 1 && I.P > 8.6) { I.burn = 0; I.bst = 'off'; } }
    }
    if (!I.lwcoFail && I.lvl < 20 && !I.lw2) { I.lw2 = 1; I.lock = 'lw2'; I.bst = 'lock'; I.burn = 0; logMsg(I, 'Second low-water cut-out: boiler LOCKED OUT. Water level ' + Math.round(I.lvl) + ' %'); }
    if (!I.lwcoFail && I.lvl < 30 && I.lvl >= 20) logOnce(I, 'lw1', 'First low-water alarm: burner held off until the level recovers');
    /* heat in, steam out */
    const exposed = clamp((15 - I.lvl) / 15, 0, 1), heat = I.burn === 2 ? 0.28 : I.burn === 1 ? 0.1 : 0;
    const gen = dead ? 0 : heat * (1 - exposed);
    const demand = I.P > 0.3 ? (hum + auto + 0.01) * Math.min(1, I.P / 3) : 0;
    I.svQ = !I.svStuck && I.P > 9.6 ? clamp((I.P - 9.6) / 0.5, 0, 1) * 0.6 : 0;
    if (I.svQ > 0) logOnce(I, 'sv', 'Safety valve lifting at ' + f1(I.P) + ' bar: steam blowing off to atmosphere');
    I.P = Math.max(0, I.P + (gen - demand - I.svQ) * 0.17 * dt);
    if (I.dead === 'vessel') I.P = 0;
    /* water level and feed pump */
    const want = I.fpm === 'hand' ? 1 : I.fpm === 'off' ? 0 : I.lvl < 45 ? 1 : I.lvl > 55 ? 0 : I.fp;
    I.fp = want && power ? 1 : 0;
    const feed = I.fp && !I.fpFail && !I.tankEmpty ? 0.45 : 0;
    I.lvl = clamp(I.lvl + ((feed - gen - I.svQ * 0.2) / 12) * dt, 0, 100);
    /* tube metal temperature */
    const tg = Tsat(I.P) + (heat > 0 ? 12 : 0) + exposed * (heat > 0 ? 420 * heat / 0.28 + 120 : 0);
    I.tubeT = lag(I.tubeT, tg, dt, 30);
    if (I.tubeT > 300) logOnce(I, 'tub', 'Boiler tubes overheating: water level below the tubes and the burner still firing');
    if (I.tubeT > 450 && !I.dead) { I.dead = 'tubes'; I.burn = 0; logMsg(I, 'BOILER DAMAGED: tubes overheated and distorted. Do NOT feed water now: cold water on red-hot steel can flash to steam explosively'); }
    if (I.P > 10.5) logOnce(I, 'op', 'Vessel ABOVE DESIGN PRESSURE (' + f1(I.P) + ' bar): evacuate the boiler house');
    if (I.P > 13 && I.dead !== 'vessel') { I.dead = 'vessel'; logMsg(I, 'CATASTROPHIC VESSEL FAILURE at ' + f1(I.P) + ' bar: the boiler shell has ruptured'); I.P = 0; }
    I.r = { power, gen, demand, hum, auto, steamOK: I.P > 3 && !I.dead, feed };
  }
  function repair(I) { Object.assign(I, { jobs: [], P: 7.5, lvl: 50, tubeT: 180, lock: '', lw2: 0, dead: '', bst: 'off', fpFail: 0, lwcoFail: 0, pswStuck: 0, svStuck: 0, flameF: 0, tankEmpty: 0, flags: {} }); }
  const bstW = (I) => (I.dead === 'vessel' ? 'VESSEL RUPTURED' : I.dead ? 'DAMAGED: tubes overheated' : I.lock === 'flame' ? 'LOCKOUT: flame failure' : I.lock === 'lw2' ? 'LOCKOUT: low water' : !I.r.power ? 'NO POWER' : I.sys === 'off' ? 'Off' : I.lvl < 30 && !I.lwcoFail ? 'Held off: low water' : I.bst === 'purge' ? 'Purging before ignition' : I.burn === 2 ? 'High fire' : I.burn === 1 ? 'Low fire' : 'Off (at pressure)');
  const svg = () => `<svg viewBox="0 0 1000 560" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Steam boiler with burner, water level gauge and low-water probes, safety valve, pressure gauge, feed pump and feed tank, and the steam users">
 <g data-tip="shell"><rect x="220" y="150" width="400" height="190" rx="95" fill="var(--zone)" stroke="var(--ink)" stroke-width="3"/><clipPath id="shc"><rect x="221" y="151" width="398" height="188" rx="94"/></clipPath><rect id="water" clip-path="url(#shc)" x="221" y="250" width="398" height="90" fill="var(--air)" opacity=".5"/>${[200, 225, 250, 275].map((y) => `<line x1="260" y1="${y + 20}" x2="580" y2="${y + 20}" stroke="#888" stroke-width="5"/>`).join('')}<rect id="tubeh" clip-path="url(#shc)" x="250" y="210" width="340" height="100" fill="#ff3b1f" opacity="0"/><text x="420" y="176" text-anchor="middle">Steam boiler</text><text id="bst" x="420" y="200" text-anchor="middle" class="s"></text></g>
 <g data-tip="burner"><rect x="150" y="215" width="70" height="60" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><text x="185" y="300" text-anchor="middle" class="m s">burner</text><g id="flame" class="flk"><path d="M220 245 Q260 220 300 238 Q265 248 300 258 Q260 272 220 250Z" fill="#ff7a1a"/></g></g>
 <g data-tip="glass"><rect x="640" y="190" width="22" height="140" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><rect id="glw" x="642" y="260" width="18" height="68" fill="var(--air)"/><line x1="636" y1="${330 - 140 * 0.3}" x2="668" y2="${330 - 140 * 0.3}" stroke="var(--amb)" stroke-width="3"/><line x1="636" y1="${330 - 140 * 0.2}" x2="668" y2="${330 - 140 * 0.2}" stroke="var(--red)" stroke-width="3"/><text x="676" y="${334 - 140 * 0.3}" class="s">LW1 30 %</text><text x="676" y="${334 - 140 * 0.2}" class="s">LW2 20 %</text><text id="lvt" x="651" y="182" text-anchor="middle" class="s"></text></g>
 <g data-tip="pg"><circle cx="420" cy="100" r="34" fill="var(--bg)" stroke="var(--ink)" stroke-width="3"/><line id="needle" x1="420" y1="100" x2="420" y2="74" stroke="var(--red)" stroke-width="3"/><text x="420" y="122" text-anchor="middle" class="s" id="pgt"></text><line x1="420" y1="134" x2="420" y2="150" stroke="var(--ink)" stroke-width="3"/></g>
 <g data-tip="sv"><rect x="520" y="110" width="26" height="40" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><text x="533" y="104" text-anchor="middle" class="m s">safety valve</text><g id="puff">${[0, 1, 2].map((k) => `<circle cx="${540 + k * 16}" cy="${86 - k * 18}" r="${10 + k * 5}" fill="#ccc" opacity=".8"/>`).join('')}</g></g>
 <path data-tip="hdr" d="M600 160 V60 H920 V100" stroke="var(--stm)" stroke-width="10" fill="none"/>
 <path data-tip="hdr" id="sflow" d="M600 160 V60 H920 V100" stroke="#fff" stroke-width="3" fill="none" class="flow"/>
 <g data-tip="users"><rect x="780" y="100" width="190" height="64" rx="6" fill="var(--zone)" stroke="var(--ink)"/><text x="790" y="124">AHU humidifier</text><text id="ut1" x="790" y="148" class="s"></text><rect x="780" y="180" width="190" height="64" rx="6" fill="var(--zone)" stroke="var(--ink)"/><text x="790" y="204">Lab autoclaves</text><text id="ut2" x="790" y="228" class="s"></text><path d="M920 164 V180" stroke="var(--stm)" stroke-width="6"/></g>
 <g data-tip="tank"><rect x="60" y="410" width="120" height="100" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><rect id="tankw" x="62" y="440" width="116" height="68" fill="var(--air)" opacity=".5"/><text x="120" y="530" text-anchor="middle" class="m s">feed tank</text></g>
 <g data-tip="fp"><circle cx="300" cy="460" r="22" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><g id="fpi" class="spin"><path d="M288 460 h24 M300 448 v24" stroke="var(--ink)" stroke-width="3"/></g><text x="300" y="500" text-anchor="middle" class="m s">feed pump</text><text id="fpt" x="300" y="518" text-anchor="middle" class="s"></text></g>
 <path data-tip="fp" d="M180 460 H278 M322 460 H420 V340" stroke="var(--air)" stroke-width="6" fill="none"/>
 <text id="bang" x="420" y="390" text-anchor="middle" style="fill:var(--red)"></text>
 <g id="boom"></g>
 <g class="hl" pointer-events="none"></g>
</svg>`;
  function draw(I, q) {
    const r = I.r;
    q('water').setAttribute('y', 340 - 1.9 * I.lvl); q('water').setAttribute('height', 1.9 * I.lvl);
    q('tubeh').setAttribute('opacity', clamp((I.tubeT - 220) / 300, 0, 0.8).toFixed(2));
    q('bst').textContent = bstW(I); q('bst').style.fill = I.lock || I.dead ? 'var(--red)' : 'var(--ink)';
    q('flame').style.display = I.burn ? '' : 'none'; q('flame').setAttribute('transform', I.burn === 2 ? '' : 'translate(220 245) scale(.6) translate(-220 -245)');
    q('glw').setAttribute('y', 330 - 1.4 * I.lvl); q('glw').setAttribute('height', 1.4 * I.lvl); q('glw').setAttribute('fill', I.lvl < 30 ? 'var(--red)' : 'var(--air)');
    q('lvt').textContent = Math.round(I.lvl) + ' %';
    q('needle').setAttribute('transform', 'rotate(' + clamp((I.P / 14) * 270 - 135, -135, 135) + ' 420 100)'); q('pgt').textContent = f1(I.P) + ' bar';
    q('pgt').style.fill = I.P > 10 ? 'var(--red)' : 'var(--ink)';
    q('puff').style.display = I.svQ > 0 ? '' : 'none';
    q('sflow').style.opacity = r.steamOK ? 1 : 0;
    q('ut1').textContent = (r.hum * 3600).toFixed(0) + ' kg/h' + (r.steamOK ? '' : ' · NO STEAM'); q('ut2').textContent = (r.auto * 3600).toFixed(0) + ' kg/h' + (r.steamOK ? '' : ' · NO STEAM');
    q('tankw').setAttribute('height', I.tankEmpty ? 4 : 68); q('tankw').setAttribute('y', I.tankEmpty ? 504 : 440);
    q('fpi').style.animationPlayState = I.fp ? 'running' : 'paused';
    q('fpt').textContent = I.fpFail ? 'FAILED' : I.fp ? (I.tankEmpty ? 'running DRY' : 'running') : 'off'; q('fpt').style.fill = I.fpFail || (I.fp && I.tankEmpty) ? 'var(--red)' : 'var(--ink)';
    q('bang').textContent = I.dead === 'vessel' ? '' : I.P > 10.5 ? 'OVER DESIGN PRESSURE: EVACUATE' : I.tubeT > 300 ? 'TUBES OVERHEATING' : '';
    q('boom').innerHTML = I.dead === 'vessel' ? '<g><path d="M420 245 L380 120 L440 200 L470 90 L480 210 L580 150 L500 250 L620 300 L480 290 L520 400 L420 300 L330 420 L360 280 L200 320 L340 240Z" fill="#ffb000" opacity=".85"/><text x="420" y="260" text-anchor="middle" style="fill:var(--red);font-size:22px">SHELL RUPTURED</text></g>' : '';
  }
  function tips(I) {
    const r = I.r;
    return {
      shell: ['Steam boiler (shell and tube)', 'Hot combustion gases pass through tubes surrounded by water, which boils to steam. The tubes MUST stay covered: water is what keeps the steel cool.', () => bstW(I) + ' · ' + f1(I.P) + ' bar · tubes ' + Math.round(I.tubeT) + ' °C'],
      burner: ['Burner', 'Fires on high or low flame, switched by pressure switches: high fire below 7.3 bar, low fire up to 8.6 bar, then off. It purges the furnace with air for 20 s before every ignition.', () => (I.burn === 2 ? 'High fire' : I.burn === 1 ? 'Low fire' : 'Off') + (I.pswStuck ? ' · PRESSURE SWITCH STUCK' : '')],
      glass: ['Water level and low-water cut-outs', 'The feed pump keeps the level between 45 and 55 %. At 30 % the first low-water cut-out stops the burner. At 20 % the second one LOCKS the boiler out, so it needs a manual reset.', () => Math.round(I.lvl) + ' %' + (I.lwcoFail ? ' · CUT-OUTS FAILED' : '')],
      pg: ['Pressure gauge', 'Normal working pressure is 7 to 8.6 bar. The design pressure is 10 bar.', () => f1(I.P) + ' bar'],
      sv: ['Safety valve', 'The last line of defence. It lifts at about 10 bar and blows steam to atmosphere so the pressure cannot keep rising, whatever the controls do.', () => (I.svStuck ? 'STUCK SHUT' : I.svQ > 0 ? 'LIFTING' : 'Closed')],
      hdr: ['Steam main', 'Steam to the users. Below about 3 bar there is not enough pressure for them.', () => (r.steamOK ? 'Steam available' : 'NO STEAM') + ' · demand ' + ((r.demand || 0) * 3600).toFixed(0) + ' kg/h'],
      users: ['Steam users', 'The AHU humidifier and the lab autoclaves (sterilisers).', () => 'Humidifier ' + (r.hum * 3600).toFixed(0) + ' kg/h · autoclaves ' + (r.auto * 3600).toFixed(0) + ' kg/h'],
      tank: ['Feed tank', 'Holds treated water for the feed pump.', () => (I.tankEmpty ? 'EMPTY' : 'OK')],
      fp: ['Feed pump', 'Pumps water into the boiler to replace what boils off as steam.', () => (I.fpFail ? 'FAILED' : I.fp ? 'Running' : 'Off') + ' · mode ' + I.fpm.toUpperCase()],
    };
  }
  function gauges(I) {
    const r = I.r;
    return [
      ['gP', 'Pressure', f1(I.P) + ' bar', I.P / 14, I.P > 10.2 || I.P < 3 ? 2 : I.P > 9 || I.P < 6 ? 1 : 0, 'Steam pressure', 'Working range 7 to 8.6 bar. Safety valve at 10 bar.'],
      ['gL', 'Water level', Math.round(I.lvl) + ' %', I.lvl / 100, I.lvl < 20 ? 2 : I.lvl < 35 ? 1 : 0, 'Boiler water level', 'Normal 45 to 55 %. LW1 30 %, LW2 20 %. Below 15 % the tubes are exposed.'],
      ['gT', 'Tubes', Math.round(I.tubeT) + ' °C', I.tubeT / 500, I.tubeT > 300 ? 2 : I.tubeT > 230 ? 1 : 0, 'Tube metal temperature', 'Normally just above the water temperature (about 180 °C). Above 450 °C the tubes are damaged.'],
      ['gS', 'Steam out', (r.gen * 3600).toFixed(0) + ' kg/h', r.gen / 0.28, 0, 'Steam generation', 'High fire makes about 1000 kg/h.'],
      ['gD', 'Demand', ((r.demand || 0) * 3600).toFixed(0) + ' kg/h', (r.demand || 0) / 0.3, 0, 'Steam demand', 'Humidifier plus autoclaves.'],
      ['gV', 'Safety valve', I.svQ > 0 ? 'LIFTING' : I.svStuck ? 'STUCK' : 'Closed', I.svQ / 0.6, I.svQ > 0 || I.svStuck ? 2 : 0, 'Safety valve', 'Lifts at 10 bar.'],
    ];
  }
  const points = (I) => [['Boiler', bstW(I)], ['Pressure', f1(I.P) + ' bar'], ['Water level', Math.round(I.lvl) + ' %'], ['Tube temperature', Math.round(I.tubeT) + ' °C'], ['Burner', I.burn === 2 ? 'High' : I.burn === 1 ? 'Low' : 'Off'], ['Feed pump', I.fp ? 'On' : 'Off'], ['Steam generated', (I.r.gen * 3600).toFixed(0) + ' kg/h'], ['Steam demand', ((I.r.demand || 0) * 3600).toFixed(0) + ' kg/h'], ['Safety valve', I.svQ > 0 ? 'Lifting' : 'Closed'], ['Steam available', I.r.steamOK ? 'Yes' : 'No']];
  function alarms(I) {
    const r = I.r;
    return [
      ['dead', !!I.dead, 0, 'U', I.dead === 'vessel' ? 'BOILER SHELL RUPTURED' : 'Boiler damaged: tubes overheated', ['shell'], 'The steam boiler.', I.dead === 'vessel' ? ['Is anyone injured? Is the area safe?'] : ['Do NOT add water: cold water on red-hot tubes can flash to steam explosively.'], ['Evacuate and isolate the gas and power from a safe place.', 'Call the emergency services if anyone is hurt. This is a reportable incident (RIDDOR in the UK).']],
      ['op', I.P > 10.5, 0, 'U', 'Pressure above design: ' + f1(I.P) + ' bar', ['pg', 'sv'], 'The boiler vessel.', ['Has the safety valve failed? Are the pressure switches stuck?'], ['Evacuate the boiler house. Stop the burner with the emergency stop outside the room.']],
      ['sv', I.svQ > 0, 0, 'U', 'Safety valve lifting', ['sv'], 'The safety valve is blowing steam to protect the vessel.', ['Why did the pressure get so high: a stuck pressure switch, or demand suddenly lost?'], ['Stop the burner. Keep clear of the discharge. Find the control fault before restarting.']],
      ['lock', I.lock === 'flame', 0, 'U', 'Steam boiler lockout: flame failure', ['burner'], 'Burner.', ['Gas supply? Ignition? Flame detector?'], ['Reset once. If it locks out again, call the gas engineer.']],
      ['lw2', I.lock === 'lw2', 0, 'U', 'Low-water lockout', ['glass'], 'Boiler water level fell below 20 %.', ['Feed pump running? Feed tank empty? Pump failed?'], ['Fix the feed problem. Check the level is back to normal BEFORE resetting.']],
      ['lw1', I.lvl < 30 && !I.lw2, 0, 'H', 'Low water level: ' + Math.round(I.lvl) + ' %', ['glass', 'fp'], 'Boiler water level.', ['Is the feed pump running? Is it delivering water?'], ['Restore the feed before the second cut-out locks the boiler out.']],
      ['tube', I.tubeT > 280 && !I.dead, 0, 'U', 'Tubes overheating: ' + Math.round(I.tubeT) + ' °C', ['shell'], 'The boiler tubes are uncovered and still being fired.', ['Low-water cut-outs failed? Level gauge showing empty?'], ['Stop the burner NOW. Do not add water to an overheated boiler: wait for it to cool, then call the boiler engineer.']],
      ['fpf', I.fpFail || (I.fp && I.tankEmpty), 0, 'H', I.tankEmpty ? 'Feed tank empty: pump running dry' : 'Feed pump failed', ['fp', 'tank'], 'Feed water system.', ['Make-up water valve? Pump motor?'], ['Restore water to the tank, or fix the pump.']],
      ['low', I.P < 3 && !I.dead, 60, 'H', 'Steam pressure low: users without steam', ['hdr'], 'Steam main.', ['Burner running? Locked out? Demand too high?'], ['Restore the boiler. The AHU humidifier and autoclaves are without steam.']],
      ['pwr', !r.power, 0, 'U', 'Steam boiler has no power', ['shell'], 'Boiler panel.', ['Mains failure? The steam boiler is usually not on the generator.'], ['It restarts with a purge when power returns.']],
      ['man', I.fpm !== 'auto' || I.sys === 'off', 0, 'H', 'Manual override', ['fp'], I.sys === 'off' ? 'Boiler switched off.' : 'Feed pump not in Auto.', ['Who set it, and why?'], ['Return to Auto when safe.']],
    ];
  }
  function explain(I) {
    const r = I.r, W = [];
    if (I.dead === 'vessel') W.push('<b class="rd">The boiler shell has ruptured.</b> The pressure switches kept the burner on high fire, and the safety valve was stuck shut, so nothing limited the pressure. This is why safety valves are tested and certified every year.');
    else if (I.dead) W.push('<b class="rd">The boiler is damaged.</b> The water level fell below the tubes while the burner kept firing (the low-water cut-outs had failed). With no water to cool them, the tubes overheated and distorted.');
    W.push('Pressure <b>' + f1(I.P) + ' bar</b>, water level <b>' + Math.round(I.lvl) + ' %</b>. The burner is on <b>' + bstW(I).toLowerCase() + '</b>.');
    W.push('It makes ' + (r.gen * 3600).toFixed(0) + ' kg/h of steam against a demand of ' + ((r.demand || 0) * 3600).toFixed(0) + ' kg/h. ' + (r.gen > (r.demand || 0) + 0.01 ? 'Pressure is rising.' : r.gen < (r.demand || 0) - 0.01 ? 'Pressure is falling.' : 'Steady.'));
    if (I.pswStuck) W.push('<b>The pressure switch is stuck</b>, so the burner stays on high fire whatever the pressure. ' + (I.svStuck ? '<b class="rd">The safety valve is also stuck, so nothing will stop the pressure rising.</b>' : 'Only the safety valve is stopping the pressure at about 10 bar.'));
    if (I.fpFail || I.tankEmpty) W.push('<b>No feed water</b> is going in, so the level falls as water boils off. ' + (I.lwcoFail ? '<b class="rd">The low-water cut-outs have failed, so the burner will keep firing on uncovered tubes.</b>' : 'The low-water cut-outs will stop the burner at 30 %, then lock it out at 20 %.'));
    if (!r.steamOK) W.push('<b>No usable steam:</b> the AHU humidifier and autoclaves are without steam. In the connected site, the lab gets too dry.');
    return W;
  }
  function controls(I, mode) {
    const site = mode === 'site';
    return [
      { label: 'Supplies', items: [{ t: 'h', text: 'Steam users' }, ...(site ? [{ t: 'ro', label: 'AHU humidifier (from the AHU)', get: () => (I.r.hum * 3600).toFixed(0) + ' kg/h' }, { t: 'ro', label: 'Power', get: () => (I.r.power ? 'On' : 'OFF') }] : [{ t: 'range', label: 'AHU humidifier', min: 0, max: 54, get: () => Math.round(I.sup.hum * 3600), set: (v) => (I.sup.hum = v / 3600), fmt: (v) => v + ' kg/h' }]), { t: 'range', label: 'Autoclaves', min: 0, max: 900, step: 10, get: () => Math.round(I.sup.auto * 3600), set: (v) => (I.sup.auto = v / 3600), fmt: (v) => v + ' kg/h' }, { t: 'hint', text: 'High fire makes about 1000 kg/h. Ask for more than that and the pressure falls.' }] },
      { label: 'Boiler', items: [{ t: 'seg', label: 'Boiler', opts: [['auto', 'Enabled'], ['off', 'Off']], get: () => I.sys, set: (v) => (I.sys = v) }, { t: 'btn', label: 'Reset lockout', on: () => { if (!I.dead) { I.lock = ''; I.lw2 = 0; I.bst = 'off'; } }, dis: () => !I.lock }, { t: 'h', text: 'Feed pump' }, { t: 'seg', opts: [['auto', 'Auto'], ['hand', 'Hand (on)'], ['off', 'Off']], get: () => I.fpm, set: (v) => (I.fpm = v) }, { t: 'hint', text: 'The burner switches on pressure: high fire below 7.3 bar, low fire up to 8.6 bar, then off. These are typical settings.' }] },
      { label: 'Faults', items: [{ t: 'grid', items: [{ t: 'btn', bad: 1, label: 'Feed pump failed', act: () => I.fpFail, on: () => (I.fpFail ^= 1) }, { t: 'btn', bad: 1, label: 'Feed tank empty', act: () => I.tankEmpty, on: () => (I.tankEmpty ^= 1) }, { t: 'btn', bad: 1, label: 'Low-water cut-outs failed', act: () => I.lwcoFail, on: () => (I.lwcoFail ^= 1) }, { t: 'btn', bad: 1, label: 'Pressure switch stuck on', act: () => I.pswStuck, on: () => (I.pswStuck ^= 1) }, { t: 'btn', bad: 1, label: 'Safety valve stuck shut', act: () => I.svStuck, on: () => (I.svStuck ^= 1) }, { t: 'btn', bad: 1, label: 'Flame failure', act: () => I.flameF, on: () => (I.flameF ^= 1) }] }, { t: 'btn', label: 'Clear all faults', on: () => Object.assign(I, { fpFail: 0, lwcoFail: 0, pswStuck: 0, svStuck: 0, flameF: 0, tankEmpty: 0 }) }, { t: 'hint', text: 'Steam boilers are dangerous. Real boilers are inspected, and their safety valves and low-water cut-outs tested, under a written scheme of examination.' }] },
    ];
  }
  const learn = `<h3>How it works</h3><p>The burner heats water around the tubes, and it boils to steam at about 175 °C and 8 bar. <b>Pressure switches</b> step the burner between high fire, low fire and off. The <b>feed pump</b> tops up the water as it boils away.</p><p><b>Three layers of protection:</b> the first low-water cut-out stops the burner at 30 %. The second locks it out at 20 %. The safety valve lifts at 10 bar.</p><h3>Experiments</h3><ol><li>Autoclaves at 900 kg/h: the burner goes to high fire. Add more and the pressure falls.</li><li>Feed pump failed: the level falls until LW1 stops the burner, then LW2 locks it out.</li><li>Feed pump failed and cut-outs failed: the tubes become exposed and overheat.</li><li>Pressure switch stuck on with autoclaves off: the safety valve lifts and holds 10 bar.</li><li>Pressure switch stuck and safety valve stuck: why safety valves matter.</li></ol>`;
  const zones = { shell: 'r216,146,408,198', burner: 'r146,210,78,70', glass: 'r632,182,40,152', pg: 'c420,100,40', sv: 'r514,104,38,50', hdr: 'r590,50,340,30', fp: 'c300,460,30', tank: 'r56,406,128,108', users: 'r776,96,198,152' };
  const trends = [{ lo: 0, hi: 14, fmt: (v) => v + ' bar', series: [['Pressure', 'var(--cob)', (I) => I.P], ['Safety valve set', 'var(--red)', () => 10, 1]] }, { lo: 0, hi: 100, fmt: (v) => v, series: [['Water level %', 'var(--air)', (I) => I.lvl], ['Burner (high 100, low 50)', 'var(--hot)', (I) => I.burn * 50], ['Tube temp ÷5', 'var(--red)', (I) => I.tubeT / 5]] }];
  SIM.UNITS.steam = { id: 'steam', name: 'Steam boiler', group: 'Water', blurb: 'Shell steam boiler for the humidifiers and autoclaves: high/low fire, water level control, low-water cut-outs and the safety valve.', make, step, repair, clearHistory, view: { wide: 1, svg, draw, tips, gauges, points, alarms, explain, controls, learn, zones, trends } };
})();
