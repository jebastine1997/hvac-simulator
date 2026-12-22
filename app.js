/* Router, simulation loop and the All units page. */
(function () {
  const U = SIM.UNITS, $ = (s) => document.querySelector(s);
  const GROUPS = [['Ventilation and air', ['dx','mvhr','ahu', 'strobic', 'crac', 'extract']], ['Offices and field devices', ['office', 'office/vav0', 'office/vav1', 'office/fcu2', 'office/fcu3', 'office/cav4', 'office/sensors']], ['Energy centre and water plant', ['gshp', 'chiller', 'boiler', 'steam', 'process']], ['Water services and drainage', ['cat5', 'rain', 'foul']], ['Research utilities', ['cleanroom','aircomp','ro','ups','coldstore']], ['Power and life safety', ['power', 'smoke']]];
  const KEY='hvac-training-campus3';let saved=null;
  try {saved=JSON.parse(localStorage.getItem(KEY)||'null');if(saved?.version!==2)saved=null;}catch{}
  const solo=saved?.solo||{};let site=saved?.site||null,speed=5,cur=null,lastS=0,lastAlarm=-1;
  let exercise=saved?.exercise||null,baseline=null;
  if(exercise)SIM.SHIFT.bind(exercise);
  if(site&&!SIM.SITE.IDS.every(id=>site.units?.[id]))site=null;
  const checkpoint=()=>{const root=$('#save-status');try{const pending=[...Object.values(exercise?.units||{}),exercise,...Object.values(solo),...Object.values(site?.units||{}),site].some(i=>i?.jobs?.length);if(pending){root.textContent='Maintenance pending · save paused';return;}localStorage.setItem(KEY,JSON.stringify({version:2,solo,site,exercise},(k,v)=>['hist','histT'].includes(k)&&Array.isArray(v)?v.slice(-120):v));root.textContent='Saved locally';}catch(e){root.textContent='Local storage unavailable';}};
  window.addEventListener('pagehide',checkpoint);
  setInterval(checkpoint,15000);
  $('#save').onclick=checkpoint;
  $('#reset-session').onclick=()=>{if(!confirm('Reset this browser’s simulation session and alarm records? Learning progress is kept.'))return;try{localStorage.removeItem(KEY);}catch{} Object.keys(solo).forEach(k=>delete solo[k]);site=null;exercise=null;SIM.myst=null;SIM.lastMyst='';route();checkpoint();};
  const getSolo = (id) => solo[id] || (solo[id] = U[id].make());
  const getSite=()=>{if(exercise){SIM.linkAlarmOwner(exercise);return exercise;}if(!site)site=SIM.SITE.make();SIM.linkAlarmOwner(site);return site;};

  function dispatch(route){
    if(!route){exercise=null;checkpoint();return}
    if(!baseline)baseline=JSON.stringify(SIM.SITE.make());
    const next=JSON.parse(baseline);
    SIM.SHIFT.start(route.id,next,route.asset);exercise=next;checkpoint();
  }
  function index() {
    const card = (id) => { const d = id.includes('/') ? SIM.DEV[id.split('/')[1]] : U[id]; if (!d) return ''; let st = 'Open simulator →', bad = '';
      if (solo[id]) { const n = SIM.liveAlarms(d, solo[id]).length; if (n) { st = n + ' active alarm' + (n > 1 ? 's' : '') + ' · open →'; bad = ' bad'; } }
      return `<a class="card" href="#${id}"><b>${d.name}</b><span>${d.blurb}</span><em class="${bad}">${st}</em></a>`; };
    $('#root').innerHTML = `<section class="idx"><div class="idx-heading"><div><p class="eyebrow">RESEARCH CAMPUS / TRAINING</p><h2>Campus equipment library</h2></div><span class="training-tag">Offline engineering sandbox</span></div><p>Each unit runs on its own with simplified engineering physics: fan and pump curves, heat transfer, psychrometrics, control loops, start sequences, safety devices and what happens when they fail. Supplies that would come from other plant, like chilled water or steam, are set by you on each unit's Supplies tab.</p>
<div class="hero"><div><b style="font-size:19px">Operator shift</b><p>Investigate recurring faults on the connected campus, verify the response and write a handover.</p></div><a href="#shift">Start a shift →</a></div>
<div class="hero"><div><b style="font-size:19px">Connected site</b><p>Explore a fictional pharmaceutical research campus: energy centre, chilled water, heating, steam, the lab building, power and fire alarm. One change ripples through the rest.</p></div><a href="#site">Open the connected site →</a></div>
<div class="hero" style="background:#0f6b4f"><div><b style="font-size:19px">Learning path</b><p>What a BMS support engineer on a lab campus needs to learn, in order, with a place to practise each item here.</p></div><a href="#learn" style="color:#0f6b4f">Open the learning path →</a></div>
<div class="hero"><div><b style="font-size:19px">BMS Support Lab</b><p>Work through realistic support tickets, controller data, communications, scaling and handover exercises.</p></div><a href="#support">Open Support Lab →</a></div>
${GROUPS.map(([g, ids]) => `<h3>${g}</h3><div class="cards">${ids.map(card).join('')}</div>`).join('')}
<p class="hint" style="margin-top:20px">Fictional engineering training model; no affiliation with any pharmaceutical company. Values are illustrative, not validated site or GMP settings. Your site's procedures, permits and sequences of operation always come first.</p></section>`;
  }

  /* learning path page: progress is kept in this browser only */
  const LKEY = 'bms-learn-v1';
  const lget = () => { try { return JSON.parse(localStorage.getItem(LKEY) || '{}'); } catch (e) { return {}; } };
  const lset = (o) => { try { localStorage.setItem(LKEY, JSON.stringify(o)); } catch (e) {} };
  function learnPage() {
    const done = lget(), all = SIM.LEARN.reduce((a, s) => a + s[2].length, 0), n = Object.values(done).filter(Boolean).length;
    $('#root').innerHTML = `<section class="idx"><h2>Learning path for a BMS support engineer</h2><p>Work down the list. Tick each item when you can explain it and have practised it here. Your ticks are saved in this browser only.</p><p class="lp-prog"><b>${n} of ${all}</b> done</p>
${SIM.LEARN.map((sec, si) => `<h3>${sec[0]}</h3><p class="hint">${sec[1]}</p><div class="lp">${sec[2].map((it, ii) => { const k = si + '.' + ii; return `<label class="lpi${done[k] ? ' on' : ''}"><input type="checkbox" data-k="${k}"${done[k] ? ' checked' : ''}><span><b>${it[0]}</b><em>${it[1]}</em>${it[2] ? `<a href="#${it[2]}">Practise: ${it[3]} →</a>` : it[3] ? `<i>${it[3]}</i>` : ''}</span></label>`; }).join('')}</div>`).join('')}
<p class="hint" style="margin-top:20px">Based on common BMS engineer skill lists and UK guidance (HSE HSG274 for Legionella, the Water Supply (Water Fittings) Regulations for fluid categories). Your site's procedures always come first.</p></section>`;
    $('#root').querySelectorAll('input[data-k]').forEach((c) => c.addEventListener('change', () => { const o = lget(); o[c.dataset.k] = c.checked; lset(o); c.closest('label').classList.toggle('on', c.checked); const m = Object.values(o).filter(Boolean).length; $('#root').querySelector('.lp-prog').innerHTML = '<b>' + m + ' of ' + all + '</b> done'; }));
  }

  function route() {
    SIM.hideTip && SIM.hideTip();
    const h = location.hash.slice(1) || 'units';
    $('#navU').classList.toggle('on', !(h === 'site' || h.startsWith('s-') || ['learn','alarms','points','energy','support','shift'].includes(h)));
    ['alarms','points','energy'].forEach(k=>$('#nav-'+k).classList.toggle('on',h===k));
    $('#navS').classList.toggle('on', h === 'site' || h.startsWith('s-'));
    $('#navL').classList.toggle('on', h === 'learn');
    $('#nav-support').classList.toggle('on', h === 'support');
    const dm = h.match(/^(s-)?([a-z0-9]+)\/([a-z0-9]+)$/);
    const devClick = (baseHash) => (id) => { if (SIM.DEV[id]) location.hash = baseHash + '/' + id; };
    window.scrollTo(0, 0);
    $('#nav-shift').classList.toggle('on',h==='shift');
    const banner=$('#ticketbar'),ticket=exercise?.ticket;
    banner.hidden=!ticket||h==='shift';
    if(ticket){banner.innerHTML='<a href="#shift">← Return to ticket</a> · '+SIM.SHIFT.lessons[ticket.id].title+' · '+SIM.SITE.SHORT[ticket.asset]+' · <a href="#site">Connected site</a> · <a href="#s-'+ticket.asset+'">Inspect asset</a> · <a href="#alarms">Alarms</a>';if(h==='s-'+ticket.asset||h.startsWith('s-'+ticket.asset+'/'))ticket.visited=true;}
    $('#rep').disabled=!!ticket&&!ticket.closed&&(h==='site'||h.startsWith('s-')||['points','alarms','energy'].includes(h));
    if(h==='shift'){cur=null;SIM.shiftPage($('#root'),exercise,dispatch,route,checkpoint);return;}
    if (h === 'support') { cur = null; SIM.supportPage($('#root')); lastS = 0; return; }
    if (h === 'learn') { cur = null; learnPage(); lastS = 0; return; }
    if(['alarms','points','energy'].includes(h)){const W=getSite(),def=SIM.SITE.def;cur={I:W,def,view:SIM.desk($('#root'),W,h),step:dt=>SIM.SITE.step(W,dt),repair:()=>SIM.SITE.repair(W),sample:()=>SIM.SITE.sample(W),campus:W};lastS=W.t;lastAlarm=-1;return;}
    if (dm && SIM.DEV[dm[3]] && (dm[1]?SIM.SITE.IDS.includes(dm[2])&&((SIM.SITE.TYPE[dm[2]]||dm[2])==='office'):dm[2]==='office')) {
      const inSite = !!dm[1], inst = dm[2], dev = dm[3], def = SIM.DEV[dev];
      const W = inSite ? getSite() : null, I = inSite ? W.units[inst] : getSolo(inst);
      if (!I) { cur = null; index(); return; }
      const back = (inSite ? 's-' : '') + inst;
      const view = SIM.renderView($('#root'), def, I, { mode: inSite ? 'site' : 'solo', banner: def.name + ' on ' + (inSite ? SIM.SITE.SHORT[inst] + ' of the connected site' : 'the office floor') + '. It is part of the same simulation. <a href="#' + back + '">← Back to the office floor</a>', onSvgClick: devClick(back) });
      const d0 = U[(inSite && SIM.SITE.TYPE[inst]) || inst];
      cur = inSite ? { I, def, view, campus:W, step: (dt) => SIM.SITE.step(W, dt), repair: () => d0.repair(I), sample: () => SIM.SITE.sample(W) } : { I, def, view, step: (dt) => { d0.step(I, dt, null); SIM.tickJobs(I); }, repair: () => d0.repair(I), sample: () => SIM.sampleUnit(d0,I) };
      lastS = I.t; return;
    }
    if (h === 'site') {
      const W = getSite(), def = SIM.SITE.def;
      const view = SIM.renderView($('#root'), def, W, { mode: 'site', onSvgClick: (id) => (location.hash = 's-' + id), onAlarmClick: (id) => (location.hash = 's-' + id) });
      cur = { I: W, def, view, campus:W, step: (dt) => SIM.SITE.step(W, dt), repair: () => SIM.SITE.repair(W), sample: () => SIM.SITE.sample(W) };
    } else if (h.startsWith('s-') && SIM.SITE.IDS.includes(h.slice(2))) {
      const W = getSite(), id = h.slice(2), def = SIM.SITE.defOf(id), I = W.units[id];
      const view = SIM.renderView($('#root'), def, I, { mode: 'site', banner: 'Connected site: ' + SIM.SITE.SHORT[id] + ' gets its supplies from the other units, and its changes affect them. <a href="#site">← Back to the site</a>', onSvgClick: devClick('s-' + id) });
      cur = { I, def, view, campus:W, step: (dt) => SIM.SITE.step(W, dt), repair: () => def.repair(I), sample: () => SIM.SITE.sample(W) };
    } else if (U[h]) {
      const I = getSolo(h), def = U[h];
      const view = SIM.renderView($('#root'), def, I, { mode: 'solo', onSvgClick: devClick(h) });
      cur = { I, def, view, step: (dt) => { def.step(I, dt, null); SIM.tickJobs(I); }, repair: () => def.repair(I), sample: () => SIM.sampleUnit(def,I) };
    } else { cur = null; index(); }
    lastS = cur ? cur.I.t : 0; lastAlarm=-1;
  }
  window.addEventListener('hashchange', route);
  $('#simbar').addEventListener('click', (e) => { const b = e.target.closest('[data-sp]'); if (!b) return; speed = +b.dataset.sp; document.querySelectorAll('[data-sp]').forEach((x) => x.classList.toggle('on', x === b)); });
  $('#rep').addEventListener('click',()=>{if(cur){cur.repair();checkpoint();}});
  route();
  setInterval(() => {
    if (!cur) return;
    for (let i=0;i<speed;i++){cur.step(.1);const sec=Math.floor(cur.I.t+1e-7);
      if(sec!==lastAlarm){lastAlarm=sec;if(cur.campus){SIM.SHIFT.track(cur.campus);SIM.SITE.IDS.forEach(id=>SIM.liveAlarms(SIM.SITE.defOf(id),cur.campus.units[id]));SIM.liveAlarms(SIM.SITE.def,cur.campus);}else SIM.liveAlarms(cur.def,cur.I);}
      if(cur.I.t-lastS>=5-1e-7){lastS=cur.I.t;cur.sample();}
    }
    SIM.checkMyst();
    cur.view.update();
    $('#clk').textContent = SIM.clock(cur.I.t);
  }, 100);
})();

