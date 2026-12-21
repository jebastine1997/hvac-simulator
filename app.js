/* Router, simulation loop and the All units page. */
(function () {
  const U = SIM.UNITS, $ = (s) => document.querySelector(s);
  const GROUPS = [['Ventilation and air', ['ahu', 'strobic', 'crac', 'extract']], ['Offices and field devices', ['office', 'office/vav0', 'office/fcu2', 'office/cav4', 'office/sensors']], ['Energy centre and water plant', ['gshp', 'chiller', 'boiler', 'steam', 'process']], ['Water services and drainage', ['cat5', 'rain', 'foul']], ['Power and life safety', ['power', 'smoke']]];
  const solo = {}; let site = null, speed = 5, cur = null, lastS = 0;
  const getSolo = (id) => solo[id] || (solo[id] = U[id].make());
  const getSite = () => site || (site = SIM.SITE.make());

  function index() {
    const card = (id) => { const d = id.includes('/') ? SIM.DEV[id.split('/')[1]] : U[id]; if (!d) return ''; let st = 'Open simulator →', bad = '';
      if (solo[id]) { const n = SIM.liveAlarms(d, solo[id]).length; if (n) { st = n + ' active alarm' + (n > 1 ? 's' : '') + ' · open →'; bad = ' bad'; } }
      return `<a class="card" href="#${id}"><b>${d.name}</b><span>${d.blurb}</span><em class="${bad}">${st}</em></a>`; };
    $('#root').innerHTML = `<section class="idx"><h2>Every HVAC unit, one at a time</h2><p>Each unit runs on its own with real physics: fan and pump curves, heat transfer, psychrometrics, control loops, start sequences, safety devices and what happens when they fail. Supplies that would come from other plant, like chilled water or steam, are set by you on each unit's Supplies tab.</p>
<div class="hero"><div><b style="font-size:19px">Connected site</b><p>All units wired together as on a real campus: energy centre, chilled water, heating, steam, the lab building, power and fire alarm. One change ripples through the rest.</p></div><a href="#site">Open the connected site →</a></div>
<div class="hero" style="background:#0f6b4f"><div><b style="font-size:19px">Learning path</b><p>What a BMS support engineer on a lab campus needs to learn, in order, with a place to practise each item here.</p></div><a href="#learn" style="color:#0f6b4f">Open the learning path →</a></div>
${GROUPS.map(([g, ids]) => `<h3>${g}</h3><div class="cards">${ids.map(card).join('')}</div>`).join('')}
<p class="hint" style="margin-top:20px">Values are typical design values for teaching, not your site's settings. Your site's procedures, permits and sequences of operation always come first.</p></section>`;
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
    $('#navU').classList.toggle('on', !(h === 'site' || h.startsWith('s-') || h === 'learn'));
    $('#navS').classList.toggle('on', h === 'site' || h.startsWith('s-'));
    $('#navL').classList.toggle('on', h === 'learn');
    const dm = h.match(/^(s-)?([a-z0-9]+)\/([a-z0-9]+)$/);
    const devClick = (baseHash) => (id) => { if (SIM.DEV[id]) location.hash = baseHash + '/' + id; };
    window.scrollTo(0, 0);
    if (h === 'learn') { cur = null; learnPage(); lastS = 0; return; }
    if (dm && SIM.DEV[dm[3]]) {
      const inSite = !!dm[1], inst = dm[2], dev = dm[3], def = SIM.DEV[dev];
      const W = inSite ? getSite() : null, I = inSite ? W.units[inst] : getSolo(inst);
      if (!I) { cur = null; index(); return; }
      const back = (inSite ? 's-' : '') + inst;
      const view = SIM.renderView($('#root'), def, I, { mode: inSite ? 'site' : 'solo', banner: def.name + ' on ' + (inSite ? SIM.SITE.SHORT[inst] + ' of the connected site' : 'the office floor') + '. It is part of the same simulation. <a href="#' + back + '">← Back to the office floor</a>', onSvgClick: devClick(back) });
      const d0 = U[(inSite && SIM.SITE.TYPE[inst]) || inst];
      cur = inSite ? { I, def, view, step: (dt) => SIM.SITE.step(W, dt), repair: () => d0.repair(I), sample: () => SIM.SITE.sample(W) } : { I, def, view, step: (dt) => { d0.step(I, dt, null); SIM.tickJobs(I); }, repair: () => d0.repair(I), sample: () => SIM.sample(def, I) };
      lastS = I.t; return;
    }
    if (h === 'site') {
      const W = getSite(), def = SIM.SITE.def;
      const view = SIM.renderView($('#root'), def, W, { mode: 'site', onSvgClick: (id) => (location.hash = 's-' + id), onAlarmClick: (id) => (location.hash = 's-' + id) });
      cur = { I: W, def, view, step: (dt) => SIM.SITE.step(W, dt), repair: () => SIM.SITE.repair(W), sample: () => SIM.SITE.sample(W) };
    } else if (h.startsWith('s-') && SIM.SITE.IDS.includes(h.slice(2))) {
      const W = getSite(), id = h.slice(2), def = SIM.SITE.defOf(id), I = W.units[id];
      const view = SIM.renderView($('#root'), def, I, { mode: 'site', banner: 'Connected site: ' + SIM.SITE.SHORT[id] + ' gets its supplies from the other units, and its changes affect them. <a href="#site">← Back to the site</a>', onSvgClick: devClick('s-' + id) });
      cur = { I, def, view, step: (dt) => SIM.SITE.step(W, dt), repair: () => def.repair(I), sample: () => SIM.SITE.sample(W) };
    } else if (U[h]) {
      const I = getSolo(h), def = U[h];
      const view = SIM.renderView($('#root'), def, I, { mode: 'solo', onSvgClick: devClick(h) });
      cur = { I, def, view, step: (dt) => { def.step(I, dt, null); SIM.tickJobs(I); }, repair: () => def.repair(I), sample: () => SIM.sample(def, I) };
    } else { cur = null; index(); }
    lastS = cur ? cur.I.t : 0;
  }
  window.addEventListener('hashchange', route);
  $('#simbar').addEventListener('click', (e) => { const b = e.target.closest('[data-sp]'); if (!b) return; speed = +b.dataset.sp; document.querySelectorAll('[data-sp]').forEach((x) => x.classList.toggle('on', x === b)); });
  $('#rep').addEventListener('click', () => { if (cur) cur.repair(); });
  route();
  setInterval(() => {
    if (!cur) return;
    for (let i = 0; i < speed; i++) { cur.step(0.1); if (cur.I.t - lastS >= 1) { lastS = cur.I.t; cur.sample(); } }
    SIM.checkMyst();
    cur.view.update();
    $('#clk').textContent = SIM.clock(cur.I.t);
  }, 100);
})();
