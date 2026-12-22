/* Operator consoles, training-only records, point explorer and model energy. */
(function(){
 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const fmt=(x,d=1)=>Number(x||0).toFixed(d);
 const title=(name,sub)=>'<header class="desk-head"><div><h2>'+name+'</h2><p>'+sub+'</p></div><a class="desk-link" href="#site">Campus schematic →</a></header>';
 const href=id=>id?'#s-'+id:'#site';
 function cards(W,A){return '<div class="desk-kpis"><div><small>Active alarms</small><strong>'+A.length+'</strong></div><div><small>Urgent</small><strong class="danger">'+A.filter(a=>a[3]==='U').length+'</strong></div><div><small>Unacknowledged</small><strong>'+A.filter(a=>!W.alarmState[a[0]].ack).length+'</strong></div><div><small>Shelved</small><strong>'+A.filter(a=>W.alarmState[a[0]].until>W.t).length+'</strong></div></div>';}
 // Deterministic suggestions: show upstream evidence, never issue commands.
 SIM.diagnose=(W,A)=>{
  const u=W.units,out=[];
  if(!W.mains)out.push(['Electrical supply',W.gen==='on'?'Mains lost; generator supports essential loads.':'Mains lost; generator not delivering essential power.','power']);
  if(u.chiller.r.Tsup>9||u.chiller.r.Fs<.1)out.push(['Cooling availability','CHW supply '+fmt(u.chiller.r.Tsup)+' °C; secondary flow '+fmt(u.chiller.r.Fs)+' kg/s. Compare affected loads.','chiller']);
  if(u.boiler.r.Tsup<40)out.push(['Heating availability','LTHW supply '+fmt(u.boiler.r.Tsup)+' °C. Check heating plant availability before diagnosing individual coils.','boiler']);
  if(!W.water)out.push(['Mains water','Shared feed unavailable; compare tank level and demand at RO and Cat 5.','ro']);
  if(!u.ups.r.power)out.push(['Critical electrical output','UPS output unavailable; cold storage may lose refrigeration.','ups']);
  if(u.smoke.alarm)out.push(['Fire cause and effect','Fire input active in the training model; ventilation changes can be consequential symptoms.','smoke']);
  if(!out.length&&A.length)out.push(['Local investigation','No modelled upstream dependency is clearly failed. Inspect first-raised alarms, point feedback and trends.','']);
  return out;
 };
 SIM.desk=(root,W,page)=>{
   root.innerHTML='<section class="desk">'+(page==='alarms'?title('Alarm console','Live campus alarm lifecycle · acknowledge does not clear the fault.'):page==='points'?title('Point explorer','Search virtual BMS points across the connected research campus.'):title('Energy monitoring','Modelled electricity and boiler gas input. Partial estimate, not a utility meter.'))+'<div id="desk-kpis"></div><div class="desk-filter">'+(page==='alarms'?'<input id="desk-search" aria-label="Search alarms" placeholder="Search equipment or alarm"><select id="desk-filter" aria-label="Alarm filter"><option value="all">All active</option><option value="new">Unacknowledged</option><option value="urgent">Urgent</option><option value="shelved">Shelved</option><option value="history">History</option></select><button id="desk-export">Export CSV</button>':page==='points'?'<input id="desk-search" aria-label="Search points" placeholder="Search point, value or equipment"><select id="desk-filter" aria-label="Equipment"><option value="all">All equipment</option>'+SIM.SITE.IDS.map(id=>'<option value="'+id+'">'+esc(SIM.SITE.SHORT[id])+'</option>').join('')+'</select><button id="desk-export">Export CSV</button>':'<button id="desk-export">Export energy CSV</button>')+'</div><div class="desk-table" id="desk-body"></div></section>';
   const q=id=>root.querySelector('#'+id);let last='',rows=[],head=[];
   function set(html){if(last!==html){q('desk-body').innerHTML=html;last=html;}}
   function update(){
    const A=SIM.liveAlarms(SIM.SITE.def,W),search=q('desk-search')?.value.toLowerCase()||'',filter=q('desk-filter')?.value||'all';
    if(page==='alarms'){
      q('desk-kpis').innerHTML=cards(W,A)+(A.length?'<section class="diagnostic"><h3>Dependency checks</h3><p>Rule-based hypotheses, not confirmed root causes.</p>'+SIM.diagnose(W,A).map(([n,msg,id])=>'<div><a href="'+href(id)+'">'+esc(n)+'</a> · '+esc(msg)+'</div>').join('')+'</section>':'');
      if(filter==='history'){head=['Sim time','Equipment / alarm','Event'];rows=(W.alarmHistory||[]).filter(a=>a.name.toLowerCase().includes(search)).map(a=>[SIM.clock(a.t),a.name,a.kind]);set(table(head,rows));return;}
      const selected=A.filter(a=>{const s=W.alarmState[a[0]],shelved=s.until>W.t;return a[4].toLowerCase().includes(search)&&(filter==='shelved'?shelved:!shelved&&(filter!=='urgent'||a[3]==='U')&&(filter!=='new'||!s.ack));});
      head=['Priority','Alarm','Raised','State'];rows=selected.map(a=>[a[3]==='U'?'Urgent':'High',a[4],SIM.clock(W.alarmState[a[0]].raised),W.alarmState[a[0]].ack?'Acknowledged':'New']);
      set('<table><thead><tr>'+head.map(h=>'<th>'+h+'</th>').join('')+'<th>Action</th></tr></thead><tbody>'+selected.map((a,i)=>{const s=W.alarmState[a[0]];return '<tr><td><span class="pill '+(a[3]==='U'?'urgent':'high')+'">'+rows[i][0]+'</span></td><td><a href="'+href(a[9])+'">'+esc(a[4])+'</a></td><td>'+rows[i][2]+'</td><td>'+rows[i][3]+'</td><td><button data-ack="'+esc(a[0])+'" '+(s.ack?'disabled':'')+'>Ack</button> '+(s.until>W.t?'<button data-unshelf="'+esc(a[0])+'">Unshelve</button>':a[3]==='H'?'<button data-shelf="'+esc(a[0])+'">Shelve</button>':'')+'</td></tr>';}).join('')+'</tbody></table>'+(selected.length?'':'<p class="desk-empty">No matching alarms.</p>'));
    }else if(page==='points'){
      q('desk-kpis').innerHTML='<p class="desk-muted">Values are virtual, not BACnet objects or live site data. Select equipment to access its commands and overrides.</p>';
      head=['Equipment','Point','Value'];rows=SIM.SITE.IDS.filter(id=>filter==='all'||id===filter).flatMap(id=>SIM.SITE.defOf(id).view.points(W.units[id]).map(p=>[SIM.SITE.SHORT[id],p[0],p[1],id])).filter(p=>p.slice(0,3).join(' ').toLowerCase().includes(search));
      set('<table><thead><tr>'+head.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+rows.map(p=>'<tr><td><a href="'+href(p[3])+'">'+esc(p[0])+'</a></td><td>'+esc(p[1])+'</td><td>'+esc(p[2])+'</td></tr>').join('')+'</tbody></table>'+(rows.length?'':'<p class="desk-empty">No matching points.</p>'));
    }else{
      q('desk-kpis').innerHTML='<div class="desk-kpis"><div><small>Modelled demand</small><strong>'+fmt(W.kw)+' kW</strong></div><div><small>Session electricity</small><strong>'+fmt(W.energy,2)+' kWh</strong></div><div><small>Boiler fuel input</small><strong>'+fmt(W.heatFuel,2)+' kWh</strong></div><div><small>Simulation duration</small><strong>'+SIM.clock(W.t)+'</strong></div></div>';
      head=['Equipment','Metric','Value'];const ids=SIM.SITE.IDS.filter(k=>SIM.RESEARCH[SIM.SITE.TYPE[k]||k]);rows=ids.flatMap(id=>[[SIM.SITE.SHORT[id],'Electrical kW',fmt(W.units[id].r.kw,2)],[SIM.SITE.SHORT[id],'Session kWh',fmt(W.units[id].energy,3)]]);rows.push(['Campus (partial)','Electrical kW',fmt(W.kw)],['Campus (partial)','Electrical kWh',fmt(W.energy,3)],['Boiler','Gas input kWh',fmt(W.heatFuel,3)]);set(table(head,rows)+'<p class="desk-muted">Cold storage is included through the UPS input, so it is not counted twice in the campus estimate. The aggregate excludes plant for which electrical models are incomplete, and includes the server load; do not use it for billing or sizing.</p>');
    }
   }
   function table(head,rows){return '<table><thead><tr>'+head.map(x=>'<th>'+esc(x)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.slice(0,head.length).map(x=>'<td>'+esc(x)+'</td>').join('')+'</tr>').join('')+'</tbody></table>'+(rows.length?'':'<p class="desk-empty">No records yet.</p>');}
   q('desk-search')?.addEventListener('input',update);q('desk-filter')?.addEventListener('change',update);
   q('desk-export').onclick=()=>SIM.exportCsv('training-'+page+'.csv',[head,...rows.map(r=>r.slice(0,head.length))]);
   q('desk-body').onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.ack)SIM.ackAlarm(W,b.dataset.ack);if(b.dataset.shelf)SIM.shelfAlarm(W,b.dataset.shelf);if(b.dataset.unshelf)SIM.unshelfAlarm(W,b.dataset.unshelf);update();};
   update();return {update};
 };
})();
