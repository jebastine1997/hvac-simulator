/* Connected site: every unit wired together as on a real campus.
   Two lab wings (each an AHU and a Strobic exhaust), two office floors, the energy centre, water services, drainage, power and fire alarm.
   Each tick, units are stepped in order and pass their outputs on (one-step lag), so a change anywhere ripples through. */
(function () {
  const { clamp, lag, logMsg, f1, base } = SIM, U = SIM.UNITS;
  const IDS = ['power', 'smoke', 'strobic', 'strobic2', 'ahu', 'ahu2', 'crac', 'process', 'extract', 'office', 'office2', 'cat5', 'rain', 'foul', 'gshp', 'chiller', 'boiler', 'steam', 'cleanroom', 'aircomp', 'ro', 'ups', 'coldstore'];
  /* several units of the same type: the instance id maps to its type */
  const TYPE = { strobic2: 'strobic', ahu2: 'ahu', office2: 'office' };
  const D = (id) => U[TYPE[id] || id];
  const SHORT = { ahu: 'AHU-1 (Lab A)', ahu2: 'AHU-2 (Lab B)', strobic: 'Strobic-1 (Lab A)', strobic2: 'Strobic-2 (Lab B)', crac: 'Server room', extract: 'Chemical store', chiller: 'Chillers', boiler: 'Boilers', process: 'Process loop', steam: 'Steam boiler', smoke: 'Smoke control', gshp: 'Heat pumps', power: 'Power', office: 'Offices L1', office2: 'Offices L2', foul: 'Foul pumps', cat5: 'Cat 5 water', rain: 'Rainwater', cleanroom:'Controlled suite', aircomp:'Instrument air', ro:'RO water', ups:'Critical UPS', coldstore:'Cold storage' };
  /* which units are on the generator (essential supplies) */
  const ESS = { strobic: 1, strobic2: 1, ahu: 1, ahu2: 1, crac: 1, process: 1, extract: 1, smoke: 1, boiler: 1, chiller: 0, steam: 0, gshp: 0, office: 0, office2: 0, foul: 1, cat5: 1, rain: 0, power: 1, cleanroom:1, aircomp:0, ro:0, ups:1, coldstore:1 };
  const annex=['mvhr','mvhr2','mvhr3','mvhr4','coldstore2','dx','dx2','dx3','dx4','coldstore3'];
  annex.forEach((id,j)=>{const type=id.replace(/\d+$/,'');TYPE[id]=type;IDS.push(id);ESS[id]=+(type==='coldstore');SHORT[id]=type==='coldstore'?'Freezer '+id.slice(-1)+' · stores':(type==='dx'?'DX · ICT ':'MVHR · office ')+['C101','C201','D101','D201'][j%5]});
  const WX = { mild: ['Mild spring day', 12, 70, 1], summer: ['Warm summer day', 24, 55, 0], heat: ['Heatwave', 34, 40, 0], winter: ['Cold winter day', 2, 85, 2], freeze: ['Hard freeze', -8, 90, 0], storm: ['Storm', 14, 95, 20] };

  function make() {
    const W = base({ Tset: 12, RHset: 70, Tout: 12, RHout: 70, wind: 5, occ: 1, rain: 1, water: 1, mains: 1, gen: 'off', units: {}, seen: {}, wx: 'mild', schedule:false, startHour:8, endHour:18, startClock:7, energy:0, heatFuel:0 });
    IDS.forEach((id) => { const I = D(id).make(); I.site = 1; W.units[id] = I; });
    for (let i = 0; i < 9000; i++) step(W, 0.1);
    clearAll(W);
    W.snap = JSON.stringify(W.units); W.energy=0; W.heatFuel=0;
    return W;
  }
  function clearAll(W) { W.t = 0; W.log = []; W.flags = {}; W.since = {}; W.hist = []; W.histT=[]; W.alarmState={}; W.alarmHistory=[]; IDS.forEach((id) => { D(id).clearHistory(W.units[id]); W.units[id].histT=[]; W.units[id].deviceHistory={}; W.seen[id] = null; }); }
  const share = (tot, a, b) => (a + b > 1e-6 ? [(tot * a) / (a + b), (tot * b) / (a + b)] : [tot / 2, tot / 2]);

  function step(W, dt) {
    W.t += dt; if(W.schedule){const h=(W.startClock+W.t/3600)%24; W.occ=W.startHour<W.endHour?(h>=W.startHour&&h<W.endHour?1:0):(h>=W.startHour||h<W.endHour?1:0);}
    const u = W.units, r = (id) => u[id].r || {};
    W.Tout = lag(W.Tout, W.Tset, dt, 180); W.RHout = lag(W.RHout, W.RHset, dt, 180);
    /* power: essential boards on mains or generator, the rest on mains only */
    const P = u.power, kw = (s) => (s.kw ? s.kw[0] + s.kw[1] : 15);
    const essLoad = 90 + kw(r('strobic')) + kw(r('strobic2')) + (r('ahu').fanKW || 10) + (r('ahu2').fanKW || 10) + (r('crac').P || 60) + 40 + (r('cleanroom').kw||0) + (r('ups').kw||0);
    U.power.step(P, dt, { load: essLoad });
    W.mains = P.r.mains ? 1 : 0; W.gen = P.gst === 'onload' ? 'on' : P.gst === 'fault' || P.gst === 'run' ? 'failed' : P.gst === 'crank' || P.gst === 'runup' ? 'starting' : 'off';
    const pw = (id) => (ESS[id] ? !!P.r.ess : !!P.r.mains);
    /* fire alarm: any fire triggers it; cause and effect stops both lab AHUs */
    const src = u.strobic.fire >= 0 ? 'the Lab A fume cupboard fire' : u.strobic2.fire >= 0 ? 'the Lab B fume cupboard fire' : u.extract.fire ? 'the chemical store fire' : '';
    U.smoke.step(u.smoke, dt, { power: pw('smoke'), fireAlarm: !!src, src, ahuRun: !!((u.ahu.fan && u.ahu.fan.en) || (u.ahu2.fan && u.ahu2.fan.en)) });
    const ceStop = !!r('smoke').ceAHUstop;
    const ch = r('chiller'), bo = r('boiler'), cf = ch.flowsById || {}, bf = bo.flowsById || {};
    /* lab wings: each Strobic exhaust and its AHU supply track each other */
    const ra = r('ahu'), rb = r('ahu2');
    const rr=r('cleanroom'), kc=rr.kvC||0, kh=rr.kvH||0; const ctot=cf.ahu||0, htot=bf.ahu||0; const cR=ctot*kc/Math.max(.000001,(ra.kvC||0)+(rb.kvC||0)+kc), hR=htot*kh/Math.max(.000001,(ra.kvH||0)+(rb.kvH||0)+kh); const [cA,cB]=share(ctot-cR,ra.kvC||0,rb.kvC||0),[hA,hB]=share(htot-hR,ra.kvH||0,rb.kvH||0);
    [['strobic', 'ahu', cA, hA], ['strobic2', 'ahu2', cB, hB]].forEach(([s, a, cw, hw]) => {
      U.strobic.step(u[s], dt, { power: pw(s), wind: W.wind, occ: W.occ, Qs: r(a).Q ?? 2.3 });
      const ri = r(a), kvh = (ri.kvHp || 0) + (ri.kvR || 0), sp = kvh > 0 ? (ri.kvHp || 0) / kvh : 0.5;
      U.ahu.step(u[a], dt, { Tout: W.Tout, RHout: W.RHout, power: pw(a), occ: W.occ, fire: ceStop, qsp: Math.max(0.5, Math.max(r(s).Qr ?? 2.7, 0) - 0.4), steamOK: r('steam').steamOK ?? true,
        lthw: { T: bo.Tsup ?? 70, flow: hw * sp, flowR: hw * (1 - sp) }, chw: { T: ch.Tsup ?? 6, flow: cw } });
    });
    U.crac.step(u.crac, dt, { power: pw('crac'), chw: { T: ch.Tsup ?? 6, flow: cf.crac || 0 } });
    U.process.step(u.process, dt, { power: pw('process'), chw: { T: ch.Tsup ?? 6, flow: cf.proc || 0 } });
    u.extract.sup.work = W.occ;
    U.extract.step(u.extract, dt, { power: pw('extract') });
    /* office floors share the building fan-coil and radiator circuits */
    const o1 = r('office'), o2 = r('office2');
    const [oc1, oc2] = share(cf.bldg || 0, o1.kvC || 0, o2.kvC || 0), [oh1, oh2] = share(bf.rad || 0, o1.kvH || 0, o2.kvH || 0);
    U.office.step(u.office, dt, { power: pw('office'), Tout: W.Tout, occ: W.occ, chw: { T: ch.Tsup ?? 6, flow: oc1 }, lthw: { T: bo.Tsup ?? 60, flow: oh1 } });
    U.office.step(u.office2, dt, { power: pw('office2'), Tout: W.Tout, occ: W.occ, chw: { T: ch.Tsup ?? 6, flow: oc2 }, lthw: { T: bo.Tsup ?? 60, flow: oh2 } });
    /* water services: Cat 5 lab water and rainwater for WCs; both drain to the foul pumping station */
    if (u.cat5.mainsBack) { u.cat5.mainsBack = 0; W.water = 1; }
    U.cat5.step(u.cat5, dt, { power: pw('cat5'), Tout: W.Tout, demand: W.occ ? 1.2 : 0.15, mainsOn: !!W.water });
    U.rain.step(u.rain, dt, { power: pw('rain'), rain: W.rain, demand: W.occ ? 1.0 : 0.1, mainsOn: !!W.water });
    U.foul.step(u.foul, dt, { power: pw('foul'), inflow: (W.occ ? 0.8 : 0.2) + (r('cat5').Qd || 0) + (r('rain').Qwc || 0) + (r('ahu').mcond || 0) + (r('ahu2').mcond || 0) });
    U.cleanroom.step(u.cleanroom,dt,{power:pw('cleanroom'),fire:ceStop,outside:W.Tout,chw:ch.Tsup??6,lthw:bo.Tsup??60,cw:cR,hw:hR});
    U.aircomp.step(u.aircomp,dt,{power:pw('aircomp'),occ:W.occ});
    U.ro.step(u.ro,dt,{power:pw('ro'),water:!!W.water,occ:W.occ});
    U.ups.step(u.ups,dt,{power:pw('ups'),extraLoad:['coldstore','coldstore2','coldstore3'].reduce((sum,k)=>sum+(r(k).kw||0),0)});
    U.coldstore.step(u.coldstore,dt,{power:r('ups').power,ambient:22+Math.max(0,W.Tout-22)*.4});
    for(const id of annex){const freeze=TYPE[id]==='coldstore';D(id).step(u[id],dt,{power:freeze?r('ups').power:pw(id),outside:W.Tout,ambient:22+Math.max(0,W.Tout-22)*.4,occ:W.occ,fire:ceStop});}
    /* energy centre: loads report their valve opening (kv) and the heat they move (Q) */
    const ra2 = r('ahu'), rb2 = r('ahu2'), rc = r('crac'), rp = r('process'), q1 = r('office'), q2 = r('office2');
    U.gshp.step(u.gshp, dt, { power: pw('gshp'), Tout: W.Tout, heat: bo.Qtot || 0, cool: ch.Qtot || 0, lthwRet: bo.Tret ?? 50, chwRet: ch.Tret ?? 12 });
    const gs = r('gshp');
    U.chiller.step(u.chiller, dt, { Tout: W.Tout, power: pw('chiller'), pumpPower: !!P.r.ess, loads: { ahu: { kv: (ra2.kvC || 0) + (rb2.kvC || 0)+(r('cleanroom').kvC||0), Q: (ra2.QC || 0) + (rb2.QC || 0)+(r('cleanroom').QC||0) }, crac: { kv: rc.kv || 0, Q: rc.Q || 0 }, proc: { kv: rp.kv || 0, Q: rp.Q || 0 }, bldg: { kv: (q1.kvC || 0) + (q2.kvC || 0), Q: (q1.QC || 0) + (q2.QC || 0) } }, assist: gs.Qc || 0 });
    u.boiler.sup.dem.cal = W.occ ? 50 : 20;
    U.boiler.step(u.boiler, dt, { Tout: W.Tout, power: pw('boiler'), loads: { ahu: { kv: (ra2.kvH || 0) + (rb2.kvH || 0)+(r('cleanroom').kvH||0), Q: (ra2.QH || 0) + (rb2.QH || 0)+(r('cleanroom').QH||0) }, rad: { kv: (q1.kvH || 0) + (q2.kvH || 0), Q: (q1.QH || 0) + (q2.QH || 0) } }, leak: (ra2.leak || 0) + (rb2.leak || 0), assist: gs.Qh || 0 });
    U.steam.step(u.steam, dt, { power: pw('steam'), hum: (ra2.mS || 0) + (rb2.mS || 0) });
    W.kw=SIM.campusPower(W)+annex.reduce((sum,k)=>sum+(TYPE[k]==="coldstore"?0:r(k).kw),0); W.energy=SIM.integrateKwh(W.energy||0,W.kw,dt); W.heatFuel=SIM.integrateKwh(W.heatFuel||0,r('boiler').gas||0,dt);
    IDS.forEach((id) => SIM.tickJobs(u[id])); SIM.tickJobs(W);
    IDS.forEach((id) => { const L = u[id].log; if (!L.length) return; const top = W.seen[id]; const n = top ? L.indexOf(top) : L.length; const k = n < 0 ? Math.min(L.length, 3) : n; for (let i = k - 1; i >= 0; i--) logMsg(W, '<b>' + SHORT[id] + ':</b> ' + L[i].msg); W.seen[id] = L[0]; });
  }

  function repair(W) { IDS.forEach((id) => D(id).repair(W.units[id])); W.water = 1; W.flags = {}; }
  function sample(W) { IDS.forEach((id) => SIM.sampleUnit(D(id), W.units[id])); SIM.sample(def, W); }

  /* ---------- scenarios ---------- */
  function setWx(W, k, instant) { const x = WX[k]; W.wx = k; W.Tset = x[1]; W.RHset = x[2]; W.rain = x[3]; if (instant) { W.Tout = x[1]; W.RHout = x[2]; } }
  function fresh(W, wx) {
    const S = JSON.parse(W.snap); IDS.forEach((id) => { const I = W.units[id], keep = { t: I.t, log: I.log, hist: I.hist, histT:I.histT||[], deviceHistory:I.deviceHistory||{} }; for (const k in I) delete I[k]; Object.assign(I, S[id], keep, { since: {}, flags: {} }); W.seen[id] = I.log[0] || null; });
    W.since = {}; W.flags = {}; W.alarmState={}; W.alarmHistory=[]; W.water = 1; W.occ = 1; W.schedule=false; W.wind = 5; setWx(W, 'mild', 1); if (wx && wx !== 'mild') setWx(W, wx);
  }
  const SCN = [
    ['normal', 'Normal day', 'Everything healthy, mild weather.', (W) => fresh(W, 'mild')],
    ['heat', 'Heatwave: condenser fans and ground loop pumps fail', '34 °C outside. The ground loop pumps trip, so the heat pumps can no longer cool into the ground, and the chiller condenser fans fail. The chillers trip on high pressure, the chilled water warms, both labs, the server room and the offices heat up and the process loop trips.', (W) => { fresh(W, 'heat'); W.units.chiller.condF = 1; W.units.gshp.GP[0].trip = 1; W.units.gshp.GP[1].trip = 1; }],
    ['gshp', 'End of summer: ground warm, cooling towers fail', 'The ground around the boreholes has warmed to 25 °C and the hybrid cooling towers fail. The heat pump loop runs hot and their efficiency falls.', (W) => { fresh(W, 'summer'); const g = W.units.gshp; g.twF = 1; g.Tg = 25; g.Tl = 30; }],
    ['freeze', 'Hard freeze, boilers lose gas', '−8 °C, the gas supply fails and the heat pump plant is switched off for a compressor repair. Heating water cools, both lab AHUs\' preheat coils cannot keep up, the frost stats stop the AHUs and both labs lose their supply air.', (W) => { fresh(W, 'freeze'); W.units.boiler.gasOff = 1; W.units.gshp.sys = 'off'; }],
    ['burst', 'Freeze with AHU-1 frost stat failed', 'As above (gas and heat pumps lost), but AHU-1\'s frost stat has failed. It keeps blowing freezing air, ice builds in its heating coil and after about an hour the coil bursts and the leak drains the heating system. Use 60× speed.', (W) => { fresh(W, 'freeze'); W.units.boiler.gasOff = 1; W.units.gshp.sys = 'off'; W.units.ahu.frostFail = 1; }],
    ['ahu2', 'AHU-2 fan belt snaps', 'Lab B loses its supply air. The Strobic keeps extracting, so Lab B goes very negative and starts to cool.', (W) => { fresh(W, 'mild'); W.units.ahu2.belt = 1; }],
    ['power', 'Power cut', 'Mains fails. The generator starts in about 10 to 15 s and picks up essential supplies only. Chillers, heat pumps, steam boiler, office plant and rainwater pumps stay off.', (W) => { fresh(W, 'summer'); W.units.power.dno = 0; }],
    ['blackout', 'Power cut, generator battery flat', 'Mains fails and the generator will not crank. Everything stops, including both lab exhausts.', (W) => { fresh(W, 'summer'); W.units.power.dno = 0; W.units.power.battF = 1; W.units.power.battV = 17; }],
    ['fire', 'Fire in the corridor', 'Detection, cause and effect: both lab AHUs stop, the Strobics keep running, the labs go very negative and the smoke extract runs.', (W) => { fresh(W, 'mild'); W.units.smoke.fire = 1; W.units.smoke.ft = 0; }],
    ['steam', 'Steam boiler feed pump fails', 'Over about 40 minutes the boiler water level falls, steam pressure collapses and both labs dry out. Use 60× speed.', (W) => { fresh(W, 'winter'); W.units.steam.fpFail = 1; }],
    ['chw', 'Chilled water pumps trip', 'Both secondary CHW pumps trip on a summer day. Every cooling load loses flow at once.', (W) => { fresh(W, 'summer'); W.units.chiller.P[0].trip = 1; W.units.chiller.P[1].trip = 1; }],
    ['water', 'Mains water supply fails', 'A burst main outside. The Cat 5 break tank keeps the labs going for a while, then empties; the rainwater header tank cannot be topped up.', (W) => { fresh(W, 'mild'); W.water = 0; }],
    ['drought', 'Dry spell, rainwater top-up solenoid stuck', 'No rain for weeks: the rainwater tank is nearly empty and the mains top-up solenoid is stuck, so the WCs run out of flushing water.', (W) => { fresh(W, 'summer'); W.units.rain.lvl = 12; W.units.rain.solF = 1; }],
    ['legion', 'Holiday shutdown in a heatwave', 'Nobody on site, so hardly any water is drawn, and the Cat 5 tank insulation is damaged. Over several hours the stored water warms above 20 °C: a Legionella risk. Use 60× speed.', (W) => { fresh(W, 'heat'); W.occ = 0; W.units.cat5.insF = 1; W.units.cat5.lowUse = 1; }],
    ['clean', 'Controlled suite: door and filter fault', 'Door open and filter loaded; observe pressure, airflow and relative tracer.', W=>{fresh(W,'mild');W.units.cleanroom.door=true;W.units.cleanroom.filter=true;}],
    ['air', 'Instrument air: duty trip and leak', 'Pressure falls until standby starts; compare demand and receiver pressure.', W=>{fresh(W,'mild');W.units.aircomp.tripA=true;W.units.aircomp.leak=true;}],
    ['ro', 'RO water: membrane rejection loss', 'Permeate is diverted and tank inventory falls.', W=>{fresh(W,'mild');W.units.ro.membrane=true;}],
    ['cold', 'Cold storage: UPS inverter trip', 'Protected electrical output is lost and stored samples warm gradually.', W=>{fresh(W,'mild');W.units.ups.inverter=true;}],
    ['leak', 'Offices L2: FCU condensate pump fails on a warm day', 'Water starts dripping through the ceiling tiles on the second office floor.', (W) => { fresh(W, 'summer'); W.units.office2.flt.fcu3cp = 1; }],
  ];

  /* ---------- drawing ---------- */
  const blk = (id, x, y, w, h, name) => `<g data-go="${id}" data-tip="${id}" class="blk" style="cursor:pointer"><rect id="b-${id}" x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="var(--zone)" stroke="var(--ink)" stroke-width="2"/><text x="${x + 10}" y="${y + 24}" class="bn">${name}</text><text id="s1-${id}" x="${x + 10}" y="${y + 47}" class="bs"></text><text id="s2-${id}" x="${x + 10}" y="${y + 68}" class="bs"></text>${h >= 90 ? `<text id="s3-${id}" x="${x + 10}" y="${y + 89}" class="bs"></text>` : ''}</g>`;
  const lab = (id, x, go, name) => `<g data-go="${go}" data-tip="${id}" style="cursor:pointer"><rect id="b-${id}" x="${x}" y="262" width="455" height="108" rx="8" fill="var(--bg)" stroke="var(--ink)" stroke-width="2"/><text x="${x + 10}" y="286" class="bn">${name}</text><text id="${id}1" x="${x + 10}" y="310" class="bs"></text><text id="${id}2" x="${x + 10}" y="332" class="bs"></text><text id="${id}3" x="${x + 10}" y="354" class="bs"></text>${[0, 1, 2].map((k) => `<rect id="${id}fc${k}" x="${x + 320 + k * 42}" y="276" width="34" height="62" fill="var(--zone)" stroke="var(--ink)"/>`).join('')}</g>`;
  const CHWP = 'M340 150 H400 V650 M340 248 H400 M400 236 H710 V218 M710 236 H1180 V218 M400 382 H1360 V396 M1124 382 V396 M400 650 H880 M620 650 V622 M860 650 V622';
  const LTP = 'M340 368 H440 M340 278 H440 M440 242 V662 M440 242 H725 V218 M725 242 H1195 V218 M440 662 H895 M640 662 V622 M875 662 V622';
  const STP = 'M340 476 H480 V248 H740 V218 M740 248 H1210 V218';
  const WTP = 'M520 700 H1350 M1110 700 V622 M1350 700 V622';
  const DRP = 'M680 622 V760 M915 622 V760 M1150 622 V760 M1385 622 V760 M1400 760 H340 V700';
  const svg = () => `<svg viewBox="0 0 1500 1280" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Connected campus: energy centre, power and foul pumping, and a lab building with two lab wings (AHU and Strobic each), smoke control, chemical store, server room, process loop, two office floors, Cat 5 lab water and rainwater harvesting, joined by chilled water, heating water, steam, mains water and drains">
 <style>.sv .bn{font-size:20px;font-weight:700}.sv .bs{font-size:16px;font-weight:500}.sv .bt{font-size:22px}</style>
 <text id="wx" x="20" y="30" class="bt" data-tip="wx"></text><text id="pwt" x="20" y="56" class="bs" data-tip="pwr"></text><text id="fat" x="1480" y="30" text-anchor="end" class="bt" data-tip="fa"></text><text id="wtt" x="1480" y="56" text-anchor="end" class="bs" data-tip="wat"></text>
 <rect x="20" y="76" width="340" height="464" rx="10" fill="none" stroke="var(--mut)" stroke-dasharray="6 5"/><text x="30" y="94" class="m bs">ENERGY CENTRE</text>
 <rect x="520" y="76" width="960" height="744" rx="10" fill="none" stroke="var(--mut)" stroke-dasharray="6 5"/><text x="530" y="94" class="m bs">LAB BUILDING · ROOF</text><line x1="520" y1="228" x2="1480" y2="228" stroke="var(--mut)" stroke-dasharray="6 5"/>
 <g fill="none" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">
  <path id="p-chw" data-tip="chw" d="${CHWP}" stroke="var(--cold)"/><path id="p-lthw" data-tip="lthw" d="${LTP}" stroke="var(--hot)"/><path id="p-stm" data-tip="stm" d="${STP}" stroke="#9aa0a6"/>
  <path id="p-wat" data-tip="wat" d="${WTP}" stroke="#1aa3a3"/><path id="p-drn" data-tip="drn" d="${DRP}" stroke="#8b6b3e" stroke-dasharray="10 6"/><path data-tip="rainp" d="M1476 228 V570 H1470" stroke="#7fb7a7" stroke-dasharray="4 5"/>
 </g>
 <g fill="none" stroke-width="2.5" stroke-dasharray="8 8" class="flow"><path id="f-chw" d="${CHWP}" stroke="#fff"/><path id="f-lthw" d="${LTP}" stroke="#fff"/><path id="f-stm" d="${STP}" stroke="#fff"/><path id="f-wat" d="${WTP}" stroke="#fff"/></g>
 <text x="372" y="118" class="m bs">CHW</text><text x="420" y="136" class="m bs">LTHW</text><text x="466" y="152" class="m bs">steam</text><text x="530" y="694" class="m bs">mains cold water</text><text x="370" y="780" class="m bs">foul drain to the pumping station</text>
 ${blk('chiller', 40, 100, 300, 100, 'Chilled water plant')}${blk('gshp', 40, 208, 300, 100, 'Heat pumps (GSHP)')}${blk('boiler', 40, 316, 300, 100, 'Heating boilers')}${blk('steam', 40, 424, 300, 100, 'Steam boiler')}
 ${blk('power', 40, 560, 300, 80, 'Power and generator')}${blk('foul', 40, 650, 300, 80, 'Foul pumping station')}
 ${blk('ahu', 540, 100, 222, 118, 'AHU-1 (Lab A)')}${blk('strobic', 777, 100, 222, 118, 'Strobic-1')}${blk('ahu2', 1013, 100, 222, 118, 'AHU-2 (Lab B)')}${blk('strobic2', 1248, 100, 222, 118, 'Strobic-2')}
 <defs><marker id="arS" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0 L10 5 L0 10z" fill="var(--air)"/></marker></defs>
 <path id="a-supA" d="M620 220 V258" stroke="var(--air)" stroke-width="5" marker-end="url(#arS)" class="flow"/><path id="a-exA" d="M888 260 V222" stroke="var(--air)" stroke-width="5" marker-end="url(#arS)" class="flow"/><path id="a-supB" d="M1093 220 V258" stroke="var(--air)" stroke-width="5" marker-end="url(#arS)" class="flow"/><path id="a-exB" d="M1360 260 V222" stroke="var(--air)" stroke-width="5" marker-end="url(#arS)" class="flow"/>
 ${lab('labA', 540, 'strobic', 'Lab A')}${lab('labB', 1013, 'strobic2', 'Lab B')}
 ${blk('smoke', 540, 396, 222, 102, 'Smoke control')}${blk('extract', 777, 396, 222, 102, 'Chemical store')}${blk('crac', 1013, 396, 222, 102, 'Server room')}${blk('process', 1248, 396, 222, 102, 'Process loop')}
 ${blk('office', 540, 520, 222, 102, 'Offices L1')}${blk('office2', 777, 520, 222, 102, 'Offices L2')}${blk('cat5', 1013, 520, 222, 102, 'Cat 5 lab water')}${blk('rain', 1248, 520, 222, 102, 'Rainwater')}
 <rect x="20" y="835" width="1460" height="160" rx="10" fill="none" stroke="var(--mut)" stroke-dasharray="6 5"/><text x="35" y="857" class="m bs">RESEARCH UTILITIES · SHARED CAMPUS SUPPLIES</text>
 ${['cleanroom','aircomp','ro','ups','coldstore'].map((id,i)=>blk(id,35+i*289,870,275,105,SHORT[id])).join('')}
 <text x="35" y="1022" class="bs">BUILDINGS C &amp; D · OFFICES, IT ROOMS AND COLD STORES</text>
 ${annex.map((id,i)=>blk(id,35+(i%5)*289,1040+Math.floor(i/5)*116,275,105,SHORT[id])).join('')}
 <g class="hl" pointer-events="none"></g>
</svg>`;

  function sev(W, id) {
    const I = W.units[id]; let s = 0;
    try { D(id).view.alarms(I).forEach((a) => { if (!a[1]) return; const k = id + ':' + a[0], x = W.since[k]; if (x && W.t - x.t0 >= a[2]) s = Math.max(s, a[3] === 'U' ? 2 : 1); }); } catch (e) {}
    return s;
  }
  const col = (s) => (s === 2 ? 'var(--red)' : s === 1 ? 'var(--amb)' : 'var(--grn)');
  const pwOf = (W, id) => id === 'power' || !!(W.units[id].r || {}).power;
  function stat(W, id) {
    const I = W.units[id], r = I.r || {}, ty = TYPE[id] || id;
    const run = (P) => P.U.filter((x) => x.st === 'run').length;
    switch (ty) {
      case 'chiller': return ['Flow ' + f1(r.Tsup) + ' · return ' + f1(r.Tret) + ' °C', 'Running ' + run(I) + ' of 2 · load ' + Math.round(r.Qtot || 0) + ' kW', 'GSHP covers ' + Math.round(r.assist || 0) + ' kW'];
      case 'boiler': return ['Flow ' + f1(r.Tsup) + ' °C (sp ' + f1(r.sp) + ')', 'Firing ' + run(I) + ' of 2 · ' + I.psys.toFixed(1) + ' bar', 'Load ' + Math.round(r.Qtot || 0) + ' kW'];
      case 'gshp': return [Math.round(r.Qh) + ' kW heat · ' + Math.round(r.Qc) + ' kW cool', 'Running ' + I.H.filter((h) => h.st === 'run').length + ' of 3' + (r.cop ? ' · COP ' + r.cop.toFixed(1) : ''), 'Loop ' + f1(I.Tl) + ' · ground ' + f1(I.Tg) + ' °C'];
      case 'power': return [I.dno ? 'Mains healthy' : 'MAINS FAILED', 'Generator: ' + (I.gst === 'onload' ? 'ON LOAD ' + Math.round(r.load) + ' kW' : I.gst === 'fault' ? 'FAULT' : I.gst === 'run' ? 'NOT ON LOAD' : I.gst === 'crank' || I.gst === 'runup' ? 'starting…' : I.gmode === 'off' ? 'OFF' : I.gst === 'cool' ? 'cooling down' : 'standby'), ''];
      case 'foul': return ['Wet well ' + Math.round(I.lvl) + ' %' + (I.spill > 0 ? ' · FLOODING' : ''), 'Pumps ' + I.P.map((p) => (p.fail ? 'FAULT' : p.en ? 'run' : 'off')).join('/') + ' · ' + f1(r.Qin) + ' L/s in', ''];
      case 'office': { const T = I.Z.map((z) => z.T); return ['Zones ' + f1(Math.min(...T)) + '–' + f1(Math.max(...T)) + ' °C', 'AHU ' + (I.fan.fail ? 'TRIPPED' : f1(r.Qt) + ' m³/s'), I.Z.some((z) => z.tray >= 99) ? 'CEILING LEAK' : 'CHW ' + Math.round(r.QC) + ' · LTHW ' + Math.round(r.QH) + ' kW']; }
      case 'steam': return [I.P.toFixed(1) + ' bar · level ' + Math.round(I.lvl) + ' %', I.dead ? 'DESTROYED' : I.lock ? 'LOCKED OUT' : r.steamOK ? 'Supplying steam' : 'NO USABLE STEAM', 'Humidifiers ' + Math.round((r.hum || 0) * 3600) + ' kg/h'];
      case 'ahu': return [I.frost ? 'STOPPED: FROST STAT' : r.stopCE ? 'STOPPED: FIRE ALARM' : I.fan.en && r.Q > 0.3 ? f1(r.Q) + ' of ' + f1(r.qsp) + ' m³/s' : I.fan.fail ? 'FAN FAILED' : 'Fan off', 'Supply ' + f1(r.T4) + ' °C', I.burst ? 'HEATING COIL BURST' : 'Preheat ' + f1(r.T1) + ' °C'];
      case 'strobic': return ['Exhaust ' + f1(Math.max(r.Qr, 0)) + ' of ' + f1(r.Qd) + ' m³/s', 'Plenum ' + Math.round(r.Pm) + ' Pa', 'Fans ' + I.F.map((f) => (f.fail ? 'FAULT' : f.en ? 'run' : 'off')).join('/')];
      case 'smoke': return [I.alarm ? 'FIRE ALARM ACTIVE' : I.fire ? 'FIRE, NOT DETECTED' : 'Normal', I.fire ? 'Fire ' + Math.round(r.HRR) + ' kW · clear ' + f1(r.z) + ' m' : 'Corridor clear', 'Extract ' + f1(r.Qx) + ' m³/s'];
      case 'extract': return ['Vapour ' + Math.round(I.L) + ' % LEL', 'Extract ' + f1(r.Q) + ' m³/s' + (I.boost ? ' (boost)' : ''), I.fire ? 'FIRE / EXPLOSION' : I.spill ? 'SPILL' : 'Fans ' + I.F.map((f) => (f.fail ? 'FAULT' : f.en ? 'run' : 'off')).join('/')];
      case 'crac': return ['Server inlet ' + f1(r.Tin) + ' °C', I.it ? 'IT load ' + Math.round(r.P || 0) + ' kW' : 'SERVERS OFF', 'CHW ' + f1(r.chwT) + ' °C · ' + Math.round(r.Q || 0) + ' kW'];
      case 'process': return ['Supply ' + f1(I.Ts) + ' °C', I.dead ? 'DAMAGED' : I.eqOn ? 'Equipment on' : 'EQUIP. TRIPPED', 'CHW ' + f1(r.chwT) + ' °C · ' + Math.round(r.Q || 0) + ' kW'];
      case 'cat5': return ['Tank ' + Math.round(I.lvl) + ' % · ' + f1(I.Tw) + ' °C', 'Lab water ' + f1(r.p) + ' bar', I.over ? 'OVERFLOWING' : 'Boosters ' + I.P.map((p) => (p.fail ? 'FAULT' : p.en ? 'run' : 'off')).join('/')];
      case 'rain': return ['Tank ' + Math.round(I.lvl) + ' % · header ' + Math.round(I.hl) + ' %', r.Qtop > 0 ? 'MAINS TOP-UP' : 'Rain ' + f1(r.rain) + ' mm/h', 'Rainwater share ' + Math.round(r.pct || 0) + ' %'];
    }
    if(SIM.RESEARCH[ty])return [f1(r.primary||0)+' '+SIM.RESEARCH[ty].metrics[0][2], f1(r.kw||0)+' kW', I.mode.toUpperCase()];
    return ['', '', ''];
  }
  function draw(W, q) {
    const u = W.units, ch = u.chiller.r, bo = u.boiler.r, st = u.steam.r;
    q('wx').textContent = 'Outside ' + f1(W.Tout) + ' °C · ' + Math.round(W.RHout) + ' %RH · rain ' + f1(W.rain) + ' mm/h · ' + (W.occ ? 'working hours' : 'night / holiday');
    q('pwt').textContent = W.mains ? 'Mains power on' : W.gen === 'on' ? 'MAINS FAILED: generator on essential supplies' : W.gen === 'starting' ? 'MAINS FAILED: generator starting…' : 'MAINS FAILED, NO GENERATOR: NO POWER';
    q('pwt').style.fill = W.mains ? 'var(--mut)' : 'var(--red)';
    const fa = u.smoke.alarm; q('fat').textContent = fa ? 'FIRE ALARM ACTIVE' : 'Fire alarm: normal'; q('fat').style.fill = fa ? 'var(--red)' : 'var(--grn)';
    q('wtt').textContent = W.water ? 'Mains water on' : 'MAINS WATER OFF'; q('wtt').style.fill = W.water ? 'var(--mut)' : 'var(--red)';
    IDS.forEach((id) => {
      const s = stat(W, id), sv = sev(W, id), p = pwOf(W, id), b = q('b-' + id);
      q('s1-' + id).textContent = p ? s[0] : 'NO POWER'; q('s2-' + id).textContent = p ? s[1] : ''; if (q('s3-' + id)) q('s3-' + id).textContent = p ? s[2] : '';
      q('s1-' + id).style.fill = !p || /STOP|FAIL|BURST|ALARM|DESTROY|LOCK|NO |FIRE|DAMAGE|TRIP|SPILL|FLOOD|LEAK|OVERFLOW/.test(s[0] + s[1] + s[2]) ? 'var(--red)' : 'var(--ink)';
      b.setAttribute('stroke', col(sv)); b.setAttribute('stroke-width', sv ? 4 : 2); b.setAttribute('opacity', p ? 1 : 0.55);
    });
    const tc = (T, lo, hi) => { const x = clamp((T - lo) / (hi - lo), 0, 1); return `rgb(${Math.round(40 + 200 * x)},${Math.round(110 - 40 * x)},${Math.round(220 - 180 * x)})`; };
    q('p-chw').setAttribute('stroke', tc(ch.Tsup, 4, 16)); q('p-lthw').setAttribute('stroke', tc(bo.Tsup, 20, 85)); q('p-stm').setAttribute('stroke', st.steamOK ? '#8d949b' : '#d0d3d6'); q('p-wat').setAttribute('stroke', W.water ? '#1aa3a3' : '#c7d6d6');
    q('f-chw').style.opacity = ch.Fs > 0.3 ? 0.9 : 0; q('f-lthw').style.opacity = bo.Fs > 0.3 ? 0.9 : 0; q('f-stm').style.opacity = st.steamOK && st.hum > 0.0005 ? 0.9 : 0; q('f-wat').style.opacity = W.water ? 0.9 : 0;
    [['A', 'ahu', 'strobic'], ['B', 'ahu2', 'strobic2']].forEach(([w, a, s]) => {
      const ah = u[a].r, sr = u[s].r, id = 'lab' + w;
      q('a-sup' + w).style.opacity = ah.Q > 0.2 ? 1 : 0.15; q('a-ex' + w).style.opacity = sr.Qr > 0.2 ? 1 : 0.15;
      q(id + '1').textContent = f1(ah.Tr) + ' °C · ' + Math.round(ah.RHr) + ' %RH · ' + f1(sr.Pr) + ' Pa';
      q(id + '2').textContent = 'Supply ' + f1(ah.Q) + ' / exhaust ' + f1(Math.max(sr.Qr, 0)) + ' m³/s';
      q(id + '3').textContent = u[s].fire >= 0 ? 'FIRE IN A FUME CUPBOARD' : 'Face velocity ' + sr.fv.toFixed(2) + ' m/s · water ' + (u.cat5.r.ok ? 'OK' : 'LOST');
      const bad = ah.Tr > 27 || ah.Tr < 17 || sr.Pr > 0 || sr.Pr < -40 || sr.fv < 0.4 || ah.RHr < 25 || ah.RHr > 70 || !u.cat5.r.ok;
      q('b-' + id).setAttribute('stroke', bad ? 'var(--red)' : 'var(--ink)'); q('b-' + id).setAttribute('stroke-width', bad ? 4 : 2);
      [0, 1, 2].forEach((k) => q(id + 'fc' + k).setAttribute('fill', u[s].fire === k ? '#ff5a1f' : sr.fv < 0.4 ? '#ffd5cc' : 'var(--zone)'));
    });
  }

  function tips(W) {
    const T = {}, u = W.units;
    IDS.forEach((id) => { T[id] = [SHORT[id] + ': ' + D(id).name, D(id).blurb + ' Click to open it, with every control and fault, while it stays connected to the site.', () => stat(W, id).filter(Boolean).join(' · ') + (pwOf(W, id) ? '' : ' · NO POWER')]; });
    T.chw = ['Chilled water (CHW)', 'From the chillers (and heat pumps) to both lab AHUs, the server room, the process loop and the office fan coils. Colour shows its temperature.', () => 'Flow ' + f1(u.chiller.r.Tsup) + ' °C, ' + f1(u.chiller.r.Fs) + ' kg/s'];
    T.lthw = ['Heating water (LTHW)', 'From the boilers (and heat pumps) to both lab AHUs, the office radiators, VAV reheat and FCUs, and the calorifier.', () => 'Flow ' + f1(u.boiler.r.Tsup) + ' °C, ' + f1(u.boiler.r.Fs) + ' kg/s · ' + u.boiler.psys.toFixed(1) + ' bar'];
    T.stm = ['Steam', 'From the steam boiler to both lab AHU humidifiers.', () => u.steam.P.toFixed(1) + ' bar · ' + (u.steam.r.steamOK ? 'available' : 'NOT AVAILABLE')];
    T.wat = ['Mains cold water', 'From the water company to the Cat 5 break tank (lab water) and the rainwater top-up.', () => (W.water ? 'On' : 'OFF')];
    T.drn = ['Foul drain', 'Lab sinks, WCs and AHU condensate drain to the foul pumping station, which pumps it to the sewer.', () => f1(u.foul.r.Qin) + ' L/s'];
    T.rainp = ['Rainwater downpipes', 'Rain off the roof to the rainwater harvesting tank.', () => f1(W.rain) + ' mm/h'];
    [['labA', 'ahu', 'strobic', 'A'], ['labB', 'ahu2', 'strobic2', 'B']].forEach(([k, a, s, w]) => { T[k] = ['Lab ' + w, 'Supplied by ' + SHORT[a] + ' and exhausted through the fume cupboards by ' + SHORT[s] + '. Lab water comes from the Cat 5 break tank. Click to open the Strobic.', () => f1(u[a].r.Tr) + ' °C, ' + Math.round(u[a].r.RHr) + ' %RH, ' + f1(u[s].r.Pr) + ' Pa']; });
    T.pwr = ['Power supply', 'Mains, with a generator for essential plant: both lab exhausts and supplies, the server room, process loop, chemical store, smoke control, heating boilers, foul pumps and the Cat 5 boosters.', () => (W.mains ? 'Mains on' : 'Mains failed · generator ' + W.gen)];
    T.wx = ['Weather', 'Outside temperature, humidity and rain drive the coils, the chillers, the heating demand and the rainwater harvesting.', () => f1(W.Tout) + ' °C (going to ' + W.Tset + ' °C), ' + Math.round(W.RHout) + ' %RH, rain ' + f1(W.rain) + ' mm/h'];
    T.fa = ['Fire alarm', 'Any fire sets it off. Cause and effect stops both lab AHUs, starts the smoke extract and pressurises the stair. The Strobics keep running.', () => (u.smoke.alarm ? 'ACTIVE (' + (u.smoke.alarmSrc || 'corridor') + ')' : 'Normal')];
    return T;
  }
  function gauges(W) {
    const u = W.units, ch = u.chiller.r, bo = u.boiler.r, cr = u.crac.r, lab = (a, s, n) => [['gL' + n, 'Lab ' + n, f1(u[a].r.Tr) + ' °C', clamp((u[a].r.Tr - 10) / 25, 0, 1), u[a].r.Tr > 27 || u[a].r.Tr < 17 ? 2 : u[a].r.Tr > 24 || u[a].r.Tr < 19 ? 1 : 0, 'Lab ' + n + ' temperature', '21 °C target.'], ['gP' + n, 'Lab ' + n + ' Pa', f1(u[s].r.Pr), clamp((u[s].r.Pr + 60) / 80, 0, 1), u[s].r.Pr > 0 || u[s].r.Pr < -40 ? 2 : u[s].r.Pr < -25 || u[s].r.Pr > -5 ? 1 : 0, 'Lab ' + n + ' room pressure', 'About −15 Pa.']];
    return [
      ['gO', 'Outside', f1(W.Tout) + ' °C', clamp((W.Tout + 10) / 48, 0, 1), W.Tout > 30 || W.Tout < -3 ? 1 : 0, 'Outside air', ''],
      ['gPw', 'Power', W.mains ? 'Mains' : W.gen === 'on' ? 'Generator' : 'NONE', W.mains ? 1 : W.gen === 'on' ? 0.5 : 0, W.mains ? 0 : W.gen === 'on' ? 1 : 2, 'Power source', ''],
      ['gC', 'CHW', f1(ch.Tsup) + ' °C', clamp((ch.Tsup - 4) / 14, 0, 1), ch.Tsup > 12 ? 2 : ch.Tsup > 9 ? 1 : 0, 'Chilled water flow temperature', 'Normally 6 °C.'],
      ['gH', 'LTHW', f1(bo.Tsup) + ' °C', clamp(bo.Tsup / 90, 0, 1), bo.Tsup < 40 || bo.Tsup > 95 ? 2 : bo.Tsup < bo.sp - 10 ? 1 : 0, 'Heating water flow temperature', ''],
      ['gS', 'Steam', u.steam.P.toFixed(1) + ' bar', u.steam.P / 10, u.steam.r.steamOK ? 0 : 2, 'Steam pressure', 'About 8 bar.'],
      ...lab('ahu', 'strobic', 'A'), ...lab('ahu2', 'strobic2', 'B'),
      ['gI', 'Server inlet', f1(cr.Tin) + ' °C', clamp((cr.Tin - 15) / 25, 0, 1), cr.Tin > 32 ? 2 : cr.Tin > 27 ? 1 : 0, 'Server inlet temperature', '18 to 27 °C.'],
      ['gW', 'Lab water', f1(u.cat5.r.p) + ' bar', u.cat5.r.p / 7, u.cat5.r.ok ? 0 : 2, 'Cat 5 lab water pressure', 'About 4 bar.'],
      ['gF', 'Fire alarm', u.smoke.alarm ? 'ACTIVE' : 'Normal', u.smoke.alarm ? 1 : 0, u.smoke.alarm ? 2 : 0, 'Fire alarm', ''],
    ];
  }
  function points(W) {
    const u = W.units, P = [['Outside', f1(W.Tout) + ' °C, ' + Math.round(W.RHout) + ' %RH, rain ' + f1(W.rain) + ' mm/h'], ['Power', W.mains ? 'Mains' : 'Generator ' + W.gen], ['Mains water', W.water ? 'On' : 'Off'], ['Fire alarm', u.smoke.alarm ? 'Active' : 'Normal']];
    IDS.forEach((id) => P.push([SHORT[id], pwOf(W, id) ? stat(W, id).filter(Boolean).join(' · ') : 'No power']));
    return P;
  }
  const ZID = { chiller: 'r36,96,308,108', gshp: 'r36,204,308,108', boiler: 'r36,312,308,108', steam: 'r36,420,308,108', power: 'r36,556,308,88', foul: 'r36,646,308,88', ahu: 'r536,96,230,126', strobic: 'r773,96,230,126', ahu2: 'r1009,96,230,126', strobic2: 'r1244,96,230,126', labA: 'r536,258,463,116', labB: 'r1009,258,463,116', smoke: 'r536,392,230,110', extract: 'r773,392,230,110', crac: 'r1009,392,230,110', process: 'r1244,392,230,110', office: 'r536,516,230,110', office2: 'r773,516,230,110', cat5: 'r1009,516,230,110', rain: 'r1244,516,230,110', pwr: 'r36,556,308,88', chw: 'r380,140,40,40', lthw: 'r420,352,40,40', stm: 'r460,460,40,40' };
  annex.forEach((id,i)=>ZID[id]='r'+(33+i%5*289)+','+(1038+Math.floor(i/5)*116)+',279,109');
  ['cleanroom','aircomp','ro','ups','coldstore'].forEach((id,i)=>ZID[id]='r'+(33+i*289)+',868,279,109');
  function alarms(W) {
    const L = [], u = W.units;
    [['A', 'ahu', 'strobic', 'labA', ''], ['B', 'ahu2', 'strobic2', 'labB', '2']].forEach(([w, a, s, z, k]) => {
      const ah = u[a].r, sr = u[s].r;
      L.push(['labT' + k, ah.Tr > 27 || ah.Tr < 17, 120, 'U', 'Lab ' + w + ' temperature ' + f1(ah.Tr) + ' °C', [z, a], 'Lab ' + w + ', fed by ' + SHORT[a] + '.', ['AHU running? CHW or LTHW at the coils?'], ['Follow the chain back: lab → AHU → chillers or boilers.'], a]);
      L.push(['labP' + k, sr.Pr > 0 || sr.Pr < -40, 30, 'U', 'Lab ' + w + ' pressure ' + f1(sr.Pr) + ' Pa', [z, s, a], 'Lab ' + w + ' pressure: AHU supply minus Strobic exhaust.', ['AHU stopped (frost, fire, belt)? Strobic exhaust low?'], ['Very negative: doors hard to open. Positive: fumes can escape, stop work.'], s]);
      L.push(['labRH' + k, ah.RHr < 25 || ah.RHr > 70, 300, 'H', 'Lab ' + w + ' humidity ' + Math.round(ah.RHr) + ' %RH', [z, 'steam'], 'Lab ' + w + '.', ['Steam for the humidifier? Cooling coil dehumidifying?'], ['Check the steam boiler and the AHU coils.'], ah.RHr < 25 ? 'steam' : a]);
    });
    IDS.forEach((id) => {
      let A = []; try { A = D(id).view.alarms(u[id]); } catch (e) {}
      A.forEach((a) => { const b = a.slice(); b[0] = id + ':' + a[0]; b[4] = SHORT[id] + ': ' + a[4]; b[5] = [id]; b[9] = id; if (!pwOf(W, id) && /power/i.test(a[4]) === false && a[3] === 'H') return; L.push(b); });
    });
    return L;
  }
  function explain(W) {
    const u = W.units, ch = u.chiller.r, bo = u.boiler.r, cr = u.crac.r, X = [];
    X.push('Outside it is <b>' + f1(W.Tout) + ' °C</b>' + (Math.abs(W.Tout - W.Tset) > 0.5 ? ', heading to ' + W.Tset + ' °C' : '') + (W.rain > 0 ? ', raining ' + f1(W.rain) + ' mm/h' : '') + '. ' + (W.mains ? 'Mains power is on.' : W.gen === 'on' ? '<b class="rd">Mains has failed.</b> The generator carries the essential plant; chillers, heat pumps, steam boiler and office plant are off.' : '<b class="rd">There is no power at all.</b>') + (W.water ? '' : ' <b class="rd">The mains water supply is off.</b>'));
    if (u.smoke.alarm) X.push('<b class="rd">Fire alarm.</b> Cause and effect stops both lab AHUs. The Strobics keep running, so both labs go very negative.');
    X.push('Chilled water leaves at <b>' + f1(ch.Tsup) + ' °C</b>' + (ch.Tsup > 9 ? ': <b class="rd">too warm</b>' : '') + '. It serves AHU-1 and AHU-2, the server room (inlet <b>' + f1(cr.Tin) + ' °C</b>), the process loop and both office floors.');
    const gr = u.gshp.r; X.push('The heat pumps lead with <b>' + Math.round(gr.Qh) + ' kW of heat</b> and <b>' + Math.round(gr.Qc) + ' kW of cooling</b>' + (gr.cop ? ' (COP ' + gr.cop.toFixed(1) + ')' : '') + '; the boilers and chillers top up. Heating water leaves at <b>' + f1(bo.Tsup) + ' °C</b>.');
    [['A', 'ahu', 'strobic'], ['B', 'ahu2', 'strobic2']].forEach(([w, a, s]) => { const ah = u[a].r, sr = u[s].r; X.push('<b>Lab ' + w + '</b>: ' + SHORT[a] + ' supplies ' + f1(ah.Q) + ' m³/s against ' + f1(Math.max(sr.Qr, 0)) + ' m³/s exhaust → ' + f1(sr.Pr) + ' Pa, ' + f1(ah.Tr) + ' °C, ' + Math.round(ah.RHr) + ' %RH.' + (u[a].frost ? ' <b class="rd">Frost stat tripped.</b>' : '') + (u[a].burst ? ' <b class="rd">Heating coil burst.</b>' : '') + (u[a].fan.fail ? ' <b class="rd">Fan failed.</b>' : '')); });
    X.push('Lab water from the Cat 5 tank: <b>' + f1(u.cat5.r.p) + ' bar</b>, tank ' + Math.round(u.cat5.lvl) + ' % at ' + f1(u.cat5.Tw) + ' °C. WC water: rainwater share ' + Math.round(u.rain.r.pct || 0) + ' %. Foul well ' + Math.round(u.foul.lvl) + ' %.');
    X.push('<span class="hint">Click any block to open that unit. Inside the office floors you can click each VAV box, fan coil unit, the CAV box and the room sensors.</span>');
    return X;
  }
  function controls(W) {
    const P = () => W.units.power;
    return [
      { label: 'Scenarios', items: [{ t: 'hint', text: 'Each scenario starts from a healthy site, then sets it up. Use 20× or 60× to see the chain reaction.' }, ...SCN.map((s) => ({ t: 'btn', label: s[1], on: () => { if(W.ticket&&!W.ticket.closed){alert('Finish or end your active operator ticket before changing campus scenarios.');return;} s[3](W); logMsg(W, 'Scenario: ' + s[1] + '. ' + s[2]); } }))] },
      { label: 'Weather', items: [{ t: 'seg', label: 'Weather', opts: Object.entries(WX).map(([k, v]) => [k, v[0].replace(' day', '')]), get: () => W.wx, set: (k) => setWx(W, k) }, { t: 'range', label: 'Outside temperature', min: -10, max: 38, get: () => W.Tset, set: (v) => { W.Tset = v; W.wx = ''; }, fmt: (v) => v + ' °C' }, { t: 'range', label: 'Outside humidity', min: 20, max: 100, get: () => W.RHset, set: (v) => (W.RHset = v), fmt: (v) => v + ' %' }, { t: 'range', label: 'Rain', min: 0, max: 30, get: () => W.rain, set: (v) => (W.rain = v), fmt: (v) => v + ' mm/h' }, { t: 'range', label: 'Wind', min: 0, max: 15, get: () => W.wind, set: (v) => (W.wind = v), fmt: (v) => v + ' m/s' }, { t: 'seg', label: 'Occupancy', opts: [[1, 'Working hours'], [0, 'Night / holiday']], get: () => W.occ, set: (v) => (W.occ = +v) }] },
      { label: 'Services', items: [{ t: 'ro', label: 'Mains power', get: () => (P().dno ? 'On' : 'FAILED') }, { t: 'ro', label: 'Generator', get: () => P().gst + (P().battF ? ' (battery faulty)' : '') }, { t: 'btn', bad: 1, label: 'Mains power cut', act: () => !P().dno, on: () => (P().dno = 0) }, { t: 'btn', label: 'Restore mains power', on: () => (P().dno = 1) }, { t: 'btn', bad: 1, label: 'Generator battery faulty', act: () => P().battF, on: () => (P().battF ^= 1) }, { t: 'h', text: 'Water' }, { t: 'btn', bad: 1, label: 'Mains water supply off', act: () => !W.water, on: () => (W.water = 0) }, { t: 'btn', label: 'Restore mains water', on: () => (W.water = 1) }] },
      { label:'Schedule',items:[{t:'hint',text:'Fictional time programme, simulated clock. Does not override safety interlocks.'},{t:'seg',label:'Occupancy schedule',opts:[[false,'Manual'],[true,'Scheduled']],get:()=>W.schedule,set:v=>W.schedule=v},{t:'range',label:'Start hour',min:0,max:23,get:()=>W.startHour,set:v=>W.startHour=v,fmt:v=>v+':00'},{t:'range',label:'End hour',min:0,max:23,get:()=>W.endHour,set:v=>W.endHour=v,fmt:v=>v+':00'},{t:'ro',label:'Campus hour',get:()=>((W.startClock+W.t/3600)%24).toFixed(2)},{t:'ro',label:'Modelled electrical demand',get:()=>f1(W.kw||0)+' kW'},{t:'ro',label:'Session energy',get:()=>f1(W.energy||0)+' kWh'}]},
      { label: 'Fire', items: [{ t: 'btn', bad: 1, label: 'Start a fire in the corridor', act: () => W.units.smoke.fire, on: () => { const s = W.units.smoke; if (!s.fire) { s.fire = 1; s.ft = 0; logMsg(s, 'Fire started in the corridor'); } } }, { t: 'btn', bad: 1, label: 'Solvent spill in the chemical store', act: () => W.units.extract.spill, on: () => (W.units.extract.spill ^= 1) }, { t: 'hint', text: 'Fires are put out and the panel is reset with the resolve steps in the alarms.' }] },
    ];
  }
  const learn = `<h3>How the site fits together</h3><p>The <b>energy centre</b> makes chilled water, heating water and steam; the <b>heat pumps</b> lead and the chillers and boilers top up. The lab building has two <b>lab wings</b>, each with its own <b>AHU</b> and <b>Strobic</b> exhaust, plus a corridor with smoke control, a chemical store, a server room, a process loop, two <b>office floors</b> (VAV, CAV, FCUs and room sensors), <b>Cat 5 lab water</b> and <b>rainwater harvesting</b>. Everything drains to the <b>foul pumping station</b>.</p><ul><li><b>CHW →</b> AHU-1, AHU-2, server room, process loop, office fan coils and office AHUs.</li><li><b>LTHW →</b> AHU-1, AHU-2, office radiators and FCUs, CAV reheat, calorifier.</li><li><b>Steam →</b> both lab humidifiers.</li><li><b>Each AHU →</b> its lab → its Strobic. Supply follows exhaust.</li><li><b>Mains water →</b> Cat 5 break tank → lab sinks; and rainwater top-up → WCs.</li><li><b>Drains →</b> foul pumping station → sewer.</li><li><b>Power →</b> essential board on the generator; chillers, heat pumps, steam boiler, offices and rainwater pumps are not.</li><li><b>Fire alarm →</b> both lab AHUs stop, smoke extract runs, Strobics keep running.</li></ul><p class="hint">Values are typical teaching values, not your site's settings.</p>`;
  const trends = [
    { lo: -10, hi: 90, fmt: (v) => v + ' °C', series: [['Outside', 'var(--mut)', (W) => W.Tout], ['CHW', 'var(--cold)', (W) => W.units.chiller.r.Tsup], ['LTHW', 'var(--hot)', (W) => W.units.boiler.r.Tsup]] },
    { lo: 10, hi: 40, fmt: (v) => v + ' °C', series: [['Lab A', 'var(--cob)', (W) => W.units.ahu.r.Tr], ['Lab B', '#8a5cf6', (W) => W.units.ahu2.r.Tr], ['Server inlet', 'var(--red)', (W) => W.units.crac.r.Tin], ['Offices L1 north', 'var(--grn)', (W) => W.units.office.Z[0].T]] },
    { lo: -80, hi: 20, fmt: (v) => v + ' Pa', series: [['Lab A', 'var(--cob)', (W) => W.units.strobic.r.Pr], ['Lab B', '#8a5cf6', (W) => W.units.strobic2.r.Pr], ['Target −15', 'var(--mut)', () => -15, 1]] },
  ];
  function fixFor(W, a) {
    const id = a[9];
    if (id && a[0].startsWith(id + ':')) { const I = W.units[id], d = D(id); return { I, steps: d.view.fix ? d.view.fix(I, a[0].slice(id.length + 1)) : [] }; }
    const { act, look } = SIM.FX, u = W.units, wing = /2$/.test(a[0]) ? ['ahu2', 'strobic2'] : ['ahu', 'strobic'];
    return { I: W, steps: [look('Trace the cause back through the plant', (W) => { const c = [], ah = u[wing[0]], ch = u.chiller.r, bo = u.boiler.r; if (!ah.fan.en) c.push(SHORT[wing[0]] + ' is not running' + (ah.frost ? ' (frost stat)' : ah.r.stopCE ? ' (fire alarm)' : ah.fan.fail ? ' (' + ah.fan.fail + ')' : ah.belt ? ' (belt)' : '')); if (!u[wing[1]].F.some((f) => f.en)) c.push(SHORT[wing[1]] + ' is not running'); if (ch.Tsup > 9) c.push('chilled water is ' + f1(ch.Tsup) + ' °C'); if (bo.Tsup < 40) c.push('heating water is ' + f1(bo.Tsup) + ' °C'); if (!u.steam.r.steamOK) c.push('no steam for the humidifiers'); if (!W.mains) c.push('mains power is off'); return c.length ? 'Causes: ' + c.join(', ') + '. Open those units and fix them first.' : 'The plant is working now: the lab will recover. Watch the trend.'; }),
      act('Wait for the lab to recover', () => 'Recovering.', (W) => !def.view.alarms(W).some((b) => b[0] === a[0] && b[1]))] };
  }
  const def = { id: 'site', name: 'Connected site', view: { wide: 1, svg, draw, tips, gauges, points, alarms, explain, controls, learn, zones: ZID, trends, fixFor, faultList: (W) => IDS.flatMap((id) => SIM.faultList(D(id), W.units[id], 'site').map((f) => ({ name: SHORT[id] + ': ' + f.name, it: f.it }))) } };
  SIM.SITE = { make, step, repair, sample, def, IDS, SCN, TYPE, defOf: D, SHORT };
  SIM.campusPower=W=>{const r=id=>W.units[id].r||{},sum=x=>Array.isArray(x)?x.reduce((a,b)=>a+(Number.isFinite(b)?b:0),0):Number.isFinite(x)?x:0;return Math.max(0,sum(r('chiller').elec)+sum(r('chiller').pumpKW)+sum(r('boiler').pumpKW)+sum(r('ahu').fanKW)+sum(r('ahu2').fanKW)+sum(r('strobic').kw)+sum(r('strobic2').kw)+sum(r('crac').P)+sum(r('cleanroom').kw)+sum(r('aircomp').kw)+sum(r('ro').kw)+sum(r('ups').kw));};
})();

