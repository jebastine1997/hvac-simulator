/* Reusable unit-view UI: controls, drawing, gauges, alarms, incident log, hover details, trends. */
(function () {
  const { f1 } = SIM;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const clock = (t) => Math.floor(t / 3600) ? Math.floor(t / 3600) + ':' + String(Math.floor((t % 3600) / 60)).padStart(2, '0') + ':' + String(Math.floor(t % 60)).padStart(2, '0') : Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
  SIM.clock = clock;

  /* ---------- alarms with real-BMS style delay ---------- */
  function alarmEvent(I,key,name,kind){
    I.alarmHistory=I.alarmHistory||[];
    I.alarmHistory.unshift({t:I.t,key,name,kind});
    if(I.alarmHistory.length>500)I.alarmHistory.pop();
  }
  function liveAlarms(def,I){
    const L=(def.devOf?SIM.UNITS[def.devOf]:def).view.alarms(I),A=[],seen=new Set();
    I.since=I.since||{}; I.alarmState=I.alarmState||{};
    for(const a of L){
      const [k,c,dl]=a;seen.add(k);
      if(c){
        const entry=I.since[k]||(I.since[k]={t0:I.t,real:null});
        if(I.t-entry.t0+1e-8>=dl){
          if(!I.alarmState[k]){I.alarmState[k]={raised:I.t,ack:false,until:0,name:a[4],priority:a[3]};alarmEvent(I,k,a[4],'Raised');}
          if(I.alarmState[k].until && I.alarmState[k].until<=I.t){I.alarmState[k].until=0;alarmEvent(I,k,a[4],'Shelving expired');}
          A.push(a);
        }
      }else{
        delete I.since[k];
        if(I.alarmState[k]){alarmEvent(I,k,I.alarmState[k].name,'Returned to normal');delete I.alarmState[k];}
      }
    }
    for(const k of Object.keys(I.since))if(!seen.has(k))delete I.since[k];
    for(const k of Object.keys(I.alarmState))if(!seen.has(k)){alarmEvent(I,k,I.alarmState[k].name,'Returned to normal');delete I.alarmState[k];}
    A.sort((a,b)=>(a[3]===b[3]?0:a[3]==='U'?-1:1));
    if(def.devOf){const keys=new Set(def.view.alarms(I).map(a=>a[0]));return A.filter(a=>keys.has(a[0]));}
    return A;
  }
  SIM.liveAlarms=liveAlarms;
  const alarmOwners=new WeakMap();
  SIM.linkAlarmOwner=(W)=>{for(const id of Object.keys(W.units))alarmOwners.set(W.units[id],{W,id});};
  function action(I,k,kind,propagate=true){
    const a=I.alarmState?.[k];if(!a)return;
    if(kind==='ack'&&!a.ack){a.ack=true;alarmEvent(I,k,a.name,'Acknowledged');}
    if(kind==='shelf'&&a.priority!=='U'){a.until=I.t+300;alarmEvent(I,k,a.name,'Shelved for 5 simulated minutes');}
    if(kind==='unshelf'&&a.until){a.until=0;alarmEvent(I,k,a.name,'Unshelved');}
    if(propagate){const owner=alarmOwners.get(I);if(owner)action(owner.W,owner.id+':'+k,kind,false);else if(I.units&&k.includes(':')){const [id,...rest]=k.split(':');if(I.units[id])action(I.units[id],rest.join(':'),kind,false);}}
  }
  SIM.ackAlarm=(I,k)=>action(I,k,'ack');
  SIM.shelfAlarm=(I,k)=>action(I,k,'shelf');
  SIM.unshelfAlarm=(I,k)=>action(I,k,'unshelf');
  SIM.exportCsv=(name,rows)=>{const csv=rows.map(r=>r.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  /* ---------- tooltip (shared) ---------- */
  const tip = el('div', 'tip'); tip.setAttribute('role', 'tooltip'); document.body.appendChild(tip);
  let tipSrc = null, tipK = null, tx = 0, ty = 0;
  function showTip() {
    if (!tipSrc || !tipK) { tip.style.display = 'none'; return; }
    const T = tipSrc()[tipK]; if (!T) { tip.style.display = 'none'; return; }
    let st = ''; try { st = T[2] ? T[2]() : ''; } catch (e) { st = ''; }
    tip.innerHTML = '<b>' + T[0] + '</b>' + T[1] + (st ? '<i>Now: ' + st + '</i>' : '');
    tip.style.display = 'block';
    const w = tip.offsetWidth, h = tip.offsetHeight; let x = tx + 14, y = ty + 14;
    if (x + w > innerWidth - 8) x = tx - w - 14; if (x < 8) x = 8; if (y + h > innerHeight - 8) y = ty - h - 14; if (y < 8) y = 8;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  function hoverArea(node, src) {
    node.addEventListener('pointermove', (e) => { const t = e.target.closest('[data-tip]'); tipSrc = src; tipK = t ? t.dataset.tip : null; tx = e.clientX; ty = e.clientY; showTip(); });
    node.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { tipK = null; showTip(); } });
    node.addEventListener('focusin', (e) => { const t = e.target.closest('[data-tip]'); if (!t) return; const b = t.getBoundingClientRect(); tipSrc = src; tipK = t.dataset.tip; tx = b.left; ty = b.top - 10; showTip(); });
  }
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('[data-tip]')) { tipK = null; showTip(); } });
  SIM.hideTip = () => { tipK = null; showTip(); };

  /* ---------- controls ---------- */
  function buildControls(host, tabs) {
    const sync = [];
    const nav = el('div', 'tabs'); host.appendChild(nav);
    const panes = [];
    tabs.forEach((tb, i) => {
      const b = el('button', i ? '' : 'on', esc(tb.label)); b.type = 'button'; nav.appendChild(b);
      const p = el('div', 'pane' + (i ? '' : ' on')); host.appendChild(p); panes.push(p);
      b.onclick = () => { [...nav.children].forEach((c) => c.classList.toggle('on', c === b)); panes.forEach((q) => q.classList.toggle('on', q === p)); };
      tb.items.forEach((it) => p.appendChild(item(it)));
    });
    function item(it) {
      if (it.t === 'h') return el('h3', '', esc(it.text));
      if (it.t === 'hint') return el('p', 'hint', it.text);
      if (it.t === 'ro') { const d = el('div', 'ro'); d.innerHTML = '<span>' + esc(it.label) + '</span><b></b>'; const b = d.querySelector('b'); sync.push(() => { b.textContent = it.get(); }); return d; }
      if (it.t === 'range') {
        const w = el('div'); const id = 'r' + Math.random().toString(36).slice(2, 8);
        w.innerHTML = '<label class="l" for="' + id + '">' + esc(it.label) + ' <span></span></label><input type="range" id="' + id + '" min="' + it.min + '" max="' + it.max + '" step="' + (it.step || 1) + '">';
        const inp = w.querySelector('input'), sp = w.querySelector('span'); let drag = false;
        inp.value = it.get();
        inp.addEventListener('pointerdown', () => (drag = true)); inp.addEventListener('pointerup', () => (drag = false)); inp.addEventListener('change', () => (drag = false));
        inp.addEventListener('input', () => { it.set(+inp.value); sp.textContent = it.fmt(+inp.value); });
        sync.push(() => { const v = it.get(); if (!drag && document.activeElement !== inp && +inp.value !== v) inp.value = v; sp.textContent = it.fmt(v); inp.disabled = it.dis ? it.dis() : false; });
        return w;
      }
      if (it.t === 'seg') {
        const w = el('div'); if (it.label) w.appendChild(el('label', 'l', esc(it.label)));
        const s = el('div', 'seg'); w.appendChild(s);
        it.opts.forEach(([v, l]) => { const b = el('button', '', esc(l)); b.type = 'button'; b.onclick = () => it.set(v); s.appendChild(b); sync.push(() => b.classList.toggle('on', String(it.get()) === String(v))); });
        return w;
      }
      if (it.t === 'btn') {
        const b = el('button', 'btn' + (it.bad ? ' bad' : ''), esc(it.label)); b.type = 'button'; b.onclick = it.on;
        if (it.act) sync.push(() => b.classList.toggle('on', !!it.act() && !(SIM.myst && it.bad)));
        if (it.dis) sync.push(() => (b.disabled = !!it.dis()));
        return b;
      }
      if (it.t === 'grid') { const g = el('div', 'grid2'); it.items.forEach((x) => g.appendChild(item(x))); return g; }
      if (it.t === 'box') {
        const b = el('div', 'box'); b.appendChild(el('b', '', esc(it.title))); const sm = el('small'); b.appendChild(sm);
        if (it.status) sync.push(() => { sm.textContent = it.status(); });
        (it.items || []).forEach((x) => b.appendChild(item(x)));
        return b;
      }
      return el('div');
    }
    return () => sync.forEach((f) => f());
  }
  /* auto-built Auto/Manual control boxes for actuators */
  SIM.actControls = (I, labels) => Object.keys(labels).map((k) => {
    const a = I.acts[k];
    return { t: 'box', title: labels[k], status: () => 'Command ' + Math.round(a.cmd * 100) + ' % · feedback ' + Math.round(a.pos * 100) + ' %' + (a.stuck ? ' · STUCK' : '') + (I.pwrAct ? ' · no 24 V' : ''),
      items: [{ t: 'seg', opts: [[0, 'Auto'], [1, 'Manual']], get: () => a.man, set: (v) => { a.man = +v; if (a.man) a.manV = Math.round(a.pos * 100); } },
        { t: 'range', label: 'Manual position', min: 0, max: 100, get: () => (a.man ? a.manV : Math.round(a.pos * 100)), set: (v) => (a.manV = v), fmt: (v) => v + ' %', dis: () => !a.man }] };
  });

  /* ---------- trend chart ---------- */
  function chart(svg,spec,H,span=3600,times=[],now=0) {
    const w = svg.clientWidth, h = 140, L = 46, T = 6, B = 18;
    if (!w || H.length < 2) { svg.innerHTML = ''; return; }
    const { lo, hi } = spec, x = (i) => L + ((w - L - 6) * i) / Math.max(1,span/5-1), y = (v) => T + (h - T - B) * (1 - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)), off = span/5 - H.length;
    let g = '';
    [lo, (lo + hi) / 2, hi].forEach((v) => (g += `<line x1="${L}" x2="${w - 6}" y1="${y(v)}" y2="${y(v)}" stroke="var(--ln)"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${spec.fmt(v)}</text>`));
    g += `<text x="${L}" y="${h - 3}">${span/60} min ago</text><text x="${w - 6}" y="${h - 3}" text-anchor="end">now</text>`;
    spec.series.forEach((s, si) => { g += `<polyline fill="none" stroke="${s[1]}" stroke-width="2" ${s[3] ? 'stroke-dasharray="5 4"' : ''} points="${H.map((p, i) => (times.length?L+(w-L-6)*Math.max(0,Math.min(1,1-(now-times[i])/span)):x(i+off)).toFixed(1)+','+y(p[si]).toFixed(1)).join(' ')}"/>`; });
    svg.innerHTML = g;
  }
  function seriesHistory(def,I){if(def.devOf){I.deviceHistory=I.deviceHistory||{};return I.deviceHistory[def.id]||(I.deviceHistory[def.id]={values:[],times:[]});}I.histT=I.histT||[];return {values:I.hist,times:I.histT};}
  SIM.seriesHistory=seriesHistory;
  SIM.sample=(def,I)=>{const tr=def.view.trends||[],H=seriesHistory(def,I);H.values.push(tr.map(c=>c.series.map(s=>{try{const v=s[2](I);return Number.isFinite(v)?v:null;}catch{return null;}})));H.times.push(I.t);if(H.values.length>720){H.values.shift();H.times.shift();}};
  SIM.sampleUnit=(def,I)=>{SIM.sample(def,I);if(def.id==='office')Object.values(SIM.DEV||{}).forEach(d=>SIM.sample(d,I));};
  /* ---------- highlight rings ---------- */
  function ring(z, n, o) {
    const s = z, v = s.slice(1).split(',').map(Number); let e, x, y;
    if (s[0] === 'c') { e = `<circle class="hlr" cx="${v[0]}" cy="${v[1]}" r="${v[2]}"/>`; x = v[0] + v[2] * 0.7; y = v[1] - v[2] * 0.7; }
    else { e = `<rect class="hlr" x="${v[0]}" y="${v[1]}" width="${v[2]}" height="${v[3]}" rx="6"/>`; x = v[0] + v[2]; y = v[1]; }
    x -= o * 28;
    return e + `<circle cx="${x}" cy="${y}" r="13" fill="var(--red)"/><text x="${x}" y="${y + 4}" text-anchor="middle" style="fill:#fff;font-size:13px">${n}</text>`;
  }

  /* ---------- Maintenance (PPM) and Practice tabs ---------- */
  const bads = (spec) => { const o = []; const w = (it) => { if (!it) return; if (it.t === 'btn' && it.bad) o.push(it); (it.items || []).forEach(w); }; spec.filter((t) => t.label === 'Faults').forEach((tb) => tb.items.forEach(w)); return o; };
  SIM.faultList = (def, I, mode) => (def.view.faultList ? def.view.faultList(I) : bads(def.view.controls(I, mode)).map((it) => ({ name: it.label, it })));
  function extraTabs(def, I, mode) {
    const T = [];
    if (def.view.ppm) {
      const L = def.view.ppm(I);
      T.push({ label: 'Maintenance', items: [{ t: 'hint', text: 'Planned maintenance (PPM) finds faults that give no alarm: failed safety devices, drifting sensors, seized actuators. On site these are found by testing, not by waiting for an incident.' },
        { t: 'btn', label: 'Do the PPM checks (about 30 min)', on: () => SIM.job(I, 'ppm', 1800, 'PPM checks', (I) => { I.ppmT = I.t; const f = L.filter((x) => x.bad(I)); return f.length ? 'Found ' + f.length + ': ' + f.map((x) => x.n).join(', ') : 'Nothing found. All tested devices work.'; }), dis: () => SIM.jobLeft(I, 'ppm') > 0 },
        { t: 'ro', label: 'Last PPM result', get: () => (SIM.jobLeft(I, 'ppm') ? 'In progress, ' + SIM.mins(SIM.jobLeft(I, 'ppm')) + ' left' : I.ppmT == null ? 'Not done yet' : (L.filter((x) => x.bad(I)).length || 'No') + ' fault(s) found') },
        { t: 'h', text: 'Fix what the PPM found' },
        ...L.map((x) => ({ t: 'btn', label: 'Fix: ' + x.n, on: () => { if (I.ppmT != null && x.bad(I)) x.fix.go(I); }, dis: () => !(I.ppmT != null && x.bad(I)) || (x.fix.key && SIM.jobLeft(I, x.fix.key) > 0) }))] });
    }
    const FL = SIM.faultList(def, I, mode);
    if (FL.length) T.push({ label: 'Practice', items: [
      { t: 'hint', text: 'Start a mystery fault: a random hidden fault, as on a real shift. The Faults tab will not show which one. Use the alarms, BMS points, trends, and the Maintenance checks, then fix it with the resolve steps. It is solved when the fault is fixed and there are no alarms.' },
      { t: 'btn', label: 'Start a mystery fault', on: () => { if (SIM.myst) return; const c = FL.filter((f) => !(f.it.act && f.it.act())); if (!c.length) return; const f = c[Math.floor(Math.random() * c.length)]; f.it.on(); SIM.myst = { def, I, f, t0: I.t, n: 0 }; SIM.logMsg(I, 'Practice: a mystery fault has started. Find it and fix it.'); }, dis: () => !!SIM.myst },
      { t: 'ro', label: 'Mystery', get: () => (SIM.myst ? 'Running ' + SIM.mins(I.t - SIM.myst.t0) + ' · ' + SIM.myst.n + ' actions' : SIM.lastMyst || 'None running') },
      { t: 'btn', label: 'Give up: show me the answer', on: () => { const m = SIM.myst; if (!m) return; SIM.lastMyst = 'Answer: ' + m.f.name; SIM.logMsg(m.I, 'Practice answer: the fault was "' + m.f.name + '"'); SIM.myst = null; }, dis: () => !SIM.myst },
    ] });
    return T;
  }
  /* called each tick by the app: has the mystery been solved? */
  SIM.checkMyst = () => {
    const m = SIM.myst; if (!m) return;
    if (m.f.it.act && m.f.it.act()) return;
    if (liveAlarms(m.def, m.I).length) return;
    SIM.lastMyst = 'Solved: ' + m.f.name + ' in ' + SIM.mins(m.I.t - m.t0) + ' with ' + m.n + ' actions';
    SIM.logMsg(m.I, 'PRACTICE SOLVED: it was "' + m.f.name + '". Time ' + SIM.mins(m.I.t - m.t0) + ', ' + m.n + ' actions.');
    SIM.myst = null;
  };

  /* ---------- the unit view ---------- */
  SIM.renderView = function (root, def, I, opts) {
    opts = opts || {};
    root.innerHTML = '';
    const app = el('div', 'app'); root.appendChild(app);
    const left = el('aside', 'col'); left.setAttribute('aria-label', 'Controls'); app.appendChild(left);
    const mid = el('div', 'mid' + (def.view.wide ? ' wide' : '')); app.appendChild(mid);
    const right = el('aside', 'col'); right.setAttribute('aria-label', 'Alarms'); app.appendChild(right);
    /* drawing */
    const fig = el('div', 'fig'); fig.innerHTML = (opts.banner ? '<div class="banner">' + opts.banner + '</div>' : '') + def.view.svg(I); mid.appendChild(fig);
    const svg = fig.querySelector('svg'); svg.classList.add('sv');
    // Use SVG design units at 1:1 unless the operator explicitly fits the drawing.
    const nativeWidth = svg.viewBox.baseVal.width;
    const viewport = el('div','drawing-window');
    viewport.tabIndex = 0;
    viewport.setAttribute('role','region');
    viewport.setAttribute('aria-label','Scrollable equipment drawing');
    const tools = el('div','drawing-tools','<span>Scroll or swipe to explore</span><button type="button" aria-label="Zoom out drawing">−</button><output aria-live="polite"></output><button type="button" aria-label="Zoom in drawing">+</button><button type="button">100%</button><button type="button">Fit width</button>');
    fig.append(tools,viewport);
    viewport.append(svg);
    const [minus,plus,reset,fit] = tools.querySelectorAll('button');
    function resizeDrawing(percent) {
      const old = svg.getBoundingClientRect();
      const centre = (offset,size,total) => total <= size ? .5 : (offset + size/2)/total;
      const x = centre(viewport.scrollLeft,viewport.clientWidth,old.width);
      const y = centre(viewport.scrollTop,viewport.clientHeight,old.height);
      svg.style.width = percent ? nativeWidth * percent / 100 + 'px' : '100%';
      svg.style.height = 'auto';
      const size = svg.getBoundingClientRect();
      viewport.scrollLeft = x * size.width - viewport.clientWidth/2;
      viewport.scrollTop = y * size.height - viewport.clientHeight/2;
      tools.querySelector('output').textContent = percent ? percent+'%' : 'Fit';
      minus.disabled = percent === 25;
      plus.disabled = percent === 300;
      fit.setAttribute('aria-pressed',String(!percent));
    }
    const adjust = delta => resizeDrawing(Math.max(25,Math.min(300,Math.round(svg.getBoundingClientRect().width/nativeWidth*100)+delta)));
    plus.onclick = () => adjust(25);
    minus.onclick = () => adjust(-25);
    reset.onclick = () => resizeDrawing(100);
    fit.onclick = () => resizeDrawing(0);
    resizeDrawing(100);
    viewport.scrollTo(0,0);
    const hl = svg.querySelector('.hl');
    const q = (id) => svg.querySelector('#' + id);
    const gau = el('div', 'gau'); mid.appendChild(gau);
    /* info tabs */
    const info = el('div', 'info'); mid.appendChild(info);
    const inav = el('div', 'tabs'); info.appendChild(inav);
    const panes = {};
    [['now', 'What is happening'], ['pts', 'BMS points'], ...(SIM.INSTRUMENTS?.[def.devOf||def.id] ? [['io','Field I/O']] : []), ['trd', 'Trends'], ['lrn', 'Learn']].forEach(([k, l], i) => {
      const b = el('button', i ? '' : 'on', l); b.type = 'button'; b.dataset.k = k; inav.appendChild(b);
      const p = el('div', 'pane' + (i ? '' : ' on')); info.appendChild(p); panes[k] = p;
      b.onclick = () => { [...inav.children].forEach((c) => c.classList.toggle('on', c === b)); Object.values(panes).forEach((x) => x.classList.toggle('on', x === p)); update(); };
    });
    panes.now.innerHTML = '<div class="wtxt"></div><p class="hint">Hover over, or tap, any part of the drawing or any gauge for details.</p>';
    panes.pts.innerHTML = '<div class="pt2"></div>';
    const refreshIO=panes.io?SIM.fieldPanel(panes.io,def,I):null;
    const tr = def.view.trends || [];
    panes.trd.innerHTML = '<div class="trend-tools"><label>Time range <select id="trendspan"><option value="300">5 min</option><option value="900">15 min</option><option value="3600" selected>60 min</option></select></label><button class="btn" id="trendexport">Export trend CSV</button></div>' + tr.map((c, i) => '<div class="lg">' + c.series.map((s) => '<span><i style="background:' + s[1] + '"></i>' + esc(s[0]) + '</span>').join('') + '</div><svg class="trc" data-i="' + i + '" height="140"></svg>').join('');
    panes.trd.querySelector('#trendspan').onchange=()=>update();
    panes.trd.querySelector('#trendexport').onclick=()=>{const series=tr.flatMap(c=>c.series.map(s=>s[0]));SIM.exportCsv('training-trends.csv',[['Simulation seconds',...series],...SIM.seriesHistory(def,I).values.map((p,i)=>[Math.round(SIM.seriesHistory(def,I).times[i]??0),...p.flat()])]);};
    panes.lrn.innerHTML = '<div class="learn">' + (def.view.learn || '') + '</div>';
    /* alarms column */
    right.innerHTML = '<div class="ahd"><h2>Alarms</h2><p>Tap an alarm, then use <b>Resolve it here</b> to fix it step by step. Each number is circled on the drawing.</p><p class="fxlast"></p></div><details class="lgb" open><summary>Incident log</summary><ol></ol></details><div class="als"></div>';
    const fxLast = right.querySelector('.fxlast'), fxMsg = {}; let curA = [];
    const acnt = right.querySelector('h2'), als = right.querySelector('.als'), lgS = right.querySelector('.lgb summary'), lgO = right.querySelector('.lgb ol');
    const openA = new Set(); let aSig = null, logN = -1, logTop=null;
    als.addEventListener('toggle', (e) => { const d = e.target; if (d.dataset && d.dataset.k) d.open ? openA.add(d.dataset.k) : openA.delete(d.dataset.k); }, true);
    if (opts.onAlarmClick) als.addEventListener('click', (e) => { const b = e.target.closest('[data-go]'); if (b) opts.onAlarmClick(b.dataset.go); });
    /* resolve steps: click runs the step on the right unit */
    als.addEventListener('click', (e) => {
      const action=e.target.closest('[data-alarm-action]');if(action){const k=action.closest('details').dataset.k;const what=action.dataset.alarmAction;if(what==='ack')SIM.ackAlarm(I,k);else if(what==='shelf')SIM.shelfAlarm(I,k);else SIM.unshelfAlarm(I,k);update();return;}
      const b = e.target.closest('[data-fx]'); if (!b) return;
      const k = b.closest('details').dataset.k, a = curA.find((x) => x[0] === k); if (!a) return;
      const { I: sI, steps } = SIM.stepsFor(def, I, a), st = steps[+b.dataset.fx]; if (!st) return;
      let m = ''; try { m = st.go(sI) || ''; } catch (err) { m = 'Could not do that now.'; }
      if (!st.key) SIM.logMsg(sI, 'You: ' + st.l);
      if (SIM.myst) SIM.myst.n++;
      fxMsg[k] = '<b>' + esc(st.l) + ':</b> ' + m; fxLast.innerHTML = fxMsg[k];
      update();
    });
    /* controls */
    const syncC = buildControls(left, def.view.controls(I, opts.mode || 'solo').concat(extraTabs(def, I, opts.mode || 'solo')));
    /* hover */
    const tipsSrc = () => Object.assign({}, def.view.tips(I), gTips);
    let gTips = {};
    hoverArea(svg, tipsSrc); hoverArea(gau, tipsSrc);
    if (opts.onSvgClick) svg.addEventListener('click', (e) => { const t = e.target.closest('[data-go]'); if (t) opts.onSvgClick(t.dataset.go); });

    function update() {
      def.view.draw(I, q);
      /* gauges */
      const G = def.view.gauges(I); gTips = {};
      gau.innerHTML = G.map(([k, n, v, f, l, tt, td, st]) => { gTips[k] = [tt, td, st ? st : () => v]; return `<div class="g ${['', 'w', 'd'][l]}" data-tip="${k}" tabindex="0"><small>${esc(n)}</small><b>${esc(v)}</b><div class="bar"><div style="width:${Math.min(100, Math.max(0, f * 100))}%;background:${['var(--grn)', 'var(--amb)', 'var(--red)'][l]}"></div></div></div>`; }).join('');
      /* alarms */
      const all = liveAlarms(def, I), A=all.filter(a=>!(I.alarmState[a[0]].until>I.t));
      const seen = {};
      hl.innerHTML = A.map((a, i) => (a[5] || []).map((z) => { const s = def.view.zones[z]; if (!s) return ''; const o = (seen[z] = (seen[z] || 0) + 1) - 1; return ring(s, i + 1, o); }).join('')).join('');
      const u = A.filter((a) => a[3] === 'U').length;
      acnt.textContent = A.length ? A.length + ' active alarm' + (A.length > 1 ? 's' : '') + (u ? ' · ' + u + ' urgent' : '') : 'Alarms'; if(all.length>A.length) acnt.textContent+=' · '+(all.length-A.length)+' shelved';
      const sig = A.map((a) => a[0] + a[6]+I.alarmState[a[0]].ack).join('|');
      if (sig !== aSig) {
        aSig = sig;
        als.innerHTML = A.length ? A.map((a, i) => `<details class="a${a[3] === 'H' ? ' h' : ''}" data-k="${a[0]}"${openA.has(a[0]) ? ' open' : ''}><summary><i>${i + 1}</i><span>${a[4]}</span><em>${a[3] === 'U' ? 'Urgent' : 'High'} · ${clock(I.alarmState[a[0]].raised)+' · '+(I.alarmState[a[0]].ack?'ACK':'NEW')}</em></summary><div class="bd"><p><b>Where:</b> ${a[6]}</p><p><b>What to check:</b></p><ul>${a[7].map((x) => '<li>' + x + '</li>').join('')}</ul><p><b>How to fix:</b></p><ul>${a[8].map((x) => '<li>' + x + '</li>').join('')}</ul>${a[9] ? '<button type="button" class="btn" data-go="' + a[9] + '">Open this unit</button>' : ''}<div class="alarm-actions"><button type="button" class="btn" data-alarm-action="ack" ${I.alarmState[a[0]].ack?'disabled':''}>Acknowledge</button>${a[3]==='H'?'<button type="button" class="btn" data-alarm-action="shelf">Shelve 5 min</button>':''}</div><div class="fx"></div></div></details>`).join('') : '<p class="ok">No alarms. Everything is normal.</p>';
      }
      curA = A;
      als.querySelectorAll('details.a[open]').forEach((d) => {
        const a = A.find((x) => x[0] === d.dataset.k), box = d.querySelector('.fx'); if (!a || !box) return;
        let h = '';
        try {
          const { I: sI, steps } = SIM.stepsFor(def, I, a);
          h = steps.length ? '<p class="fxh">Resolve it here, step by step</p><ol>' + steps.map((st, j) => { const left = st.key ? SIM.jobLeft(sI, st.key) : 0, ok = st.ok && st.ok(sI); const cls = ok ? 'done' : left ? 'wait' : st.look ? 'look' : ''; const tag = ok ? '✓ done' : left ? '⏳ ' + SIM.mins(left) + ' left' : st.look ? 'look' : st.key ? 'call' : ''; return '<li class="' + cls + '"><button type="button" class="btn" data-fx="' + j + '"' + (left ? ' disabled' : '') + '>' + esc(st.l) + '</button><span>' + tag + '</span></li>'; }).join('') + '</ol>' + (fxMsg[a[0]] ? '<p class="fxm">' + fxMsg[a[0]] + '</p>' : '') : '';
        } catch (err) { h = ''; }
        if (box.dataset.h !== h) { box.dataset.h = h; box.innerHTML = h; }
      });
      if (I.log.length !== logN || I.log[0]!==logTop) { logN = I.log.length; logTop=I.log[0]; lgS.textContent = 'Incident log (' + I.log.length + ')'; lgO.innerHTML = I.log.length ? I.log.map((x) => '<li><b>' + clock(x.t) + '</b> ' + x.msg + '</li>').join('') : '<li>No incidents yet.</li>'; }
      /* info panes */
      if (panes.now.classList.contains('on')) panes.now.firstChild.innerHTML = def.view.explain(I).map((x) => '<p>' + x + '</p>').join('');
      if (panes.pts.classList.contains('on')) { const P = def.view.points(I), h = Math.ceil(P.length / 2), tb = (a) => '<table>' + a.map(([k, v]) => '<tr><td>' + esc(k) + '</td><td>' + esc(v) + '</td></tr>').join('') + '</table>'; panes.pts.firstChild.innerHTML = tb(P.slice(0, h)) + tb(P.slice(h)); }
      if (panes.io?.classList.contains('on')) refreshIO();
      if (panes.trd.classList.contains('on')) panes.trd.querySelectorAll('.trc').forEach((s) => { const i = +s.dataset.i; const span=+panes.trd.querySelector('#trendspan').value; const H=SIM.seriesHistory(def,I),pts=H.values.map((p,j)=>({v:p[i],t:H.times[j]})).filter(p=>p.v&&p.t>=I.t-span);chart(s,tr[i],pts.map(p=>p.v),span,pts.map(p=>p.t),I.t); });
      syncC();
      if (tipK && tipSrc === tipsSrc) showTip();
    }
    update();
    return { update, alarms: () => liveAlarms(def, I) };
  };
})();

