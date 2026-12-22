(function(){
'use strict';
const lessons=[];
function job(unit,title,brief,points,read,change,cause,action,owner,why,test,verify,critical=false){
 lessons.push({unit,title,brief,points:points.split('|'),read,change,cause,action,owner,why,test,verify,critical});
}
const close=(a,b,t=.2)=>Math.abs(a-b)<t;
const bias=(unit,key,n)=>(i,on)=>SIM.sensorFault(i,unit,key,on?'bias':'healthy',on?n:0);
const toggle=k=>(i,on)=>i[k]=on;
const air=i=>[i.r.SATm,i.sat,i.r.T4,i.acts.rv.pos*100,i.r.Q];
const temps='Supply sensor °C|Setpoint °C|Reference °C|Reheat %|Airflow m³/s';
job('ahu','Cold air complaint','A technician reports cold supply air. The dashboard temperature appears close to target.',temps,air,bias('ahu','sat',5),'Supply sensor reads high','Arrange sensor calibration','Controls','A biased high input makes the controller reduce heat. Check a reference at the same location before changing a setpoint.','Sensor and reference agree within 0.2 °C and supply returns within 1 °C of target.',i=>close(i.r.T4,i.r.SATm)&&close(i.r.T4,i.sat,1));
job('ahu','Air delivery falling','A supply system is losing airflow. Compare pressure drop with air volume and drive effort.','Filter ΔP Pa|Fan speed %|Airflow m³/s|Duct Pa|Target Pa',i=>[i.r.dpF,100*i.fan.spd,i.r.Q,i.r.ps,i.ps],(i,on)=>{i.filt=+on;if(!on)i.L=.2},'Loaded filter','Arrange filter replacement','Mechanical','Filter resistance increases the fan effort needed to maintain duct pressure. Compare pressure drop at similar flow.','Filter drop returns near baseline and duct pressure is within 15 Pa of target.',(i,b)=>i.r.dpF<b[0]*1.2&&close(i.r.ps,i.ps,15));
job('office','North office discomfort','Check whether the room controller has a trustworthy input.','Room sensor °C|Room target °C|Reference °C|Cooling request %|Heating request %',i=>[i.ioSensors['zone-0'].value,i.sp,i.Z[0].T,100*i.Z[0].cd,100*i.Z[0].hd],bias('office','zone-0',3),'Room sensor reads high','Arrange sensor calibration','Controls','The room loop uses measured temperature. Incorrect demand can persist while occupants feel cold.','Room sensor agrees with reference within 0.2 °C. Room comfort still needs follow-up.',i=>close(i.ioSensors['zone-0'].value,i.Z[0].T));
job('office','South VAV airflow','The south variable air volume box is not tracking demand.','Flow sensor m³/s|Requested m³/s|Reference m³/s|Damper %|Duct Pa',i=>[i.Z[1].meas,i.Z[1].qsp,i.r.qv[1],i.acts.v1.pos*100,i.r.Ps],(i,on)=>i.flt.vav1fs=+on,'VAV flow under-reading','Check and restore airflow measurement','Controls','The damper opens to correct an apparent shortage. Compare measured airflow with a separate reference before suspecting the actuator.','Airflow sensor and reference agree within 0.05 m³/s.',i=>close(i.Z[1].meas,i.r.qv[1],.05));
job('cat5','Booster pressure mismatch','The booster display shows a pressure discrepancy. Inspect drive speed and actual discharge.','Transmitter bar|Target bar|Gauge bar|Duty speed %|Tank level %',i=>[i.r.pm,i.sp,i.p,i.P[0].spd*100,i.lvl],bias('cat5','discharge',-1.2),'Pressure transmitter reads low','Arrange sensor calibration','Controls','An under-reading transmitter can cause excessive pump speed and real pressure.','Gauge and feedback agree within 0.1 bar and pressure is within 0.2 bar of target.',i=>close(i.p,i.r.pm,.1)&&close(i.p,i.sp));
for(const id of ['chiller','boiler'])job(id,id==='chiller'?'Chilled water distribution':'Heating water distribution','A distribution circuit is not delivering expected differential pressure. Check the feedback used by the secondary pumps.','Index reading kPa|Target kPa|Reference kPa|Pump speed %|Flow kg/s',i=>[i.ioSensors['index-dp'].value,i.dpSP,i.r.dPix,100*i.P[0].spd,i.r.Fs],bias(id,'index-dp',18),'Index pressure reads high','Arrange sensor calibration','Controls','The variable speed pump regulates measured differential pressure. An overstated reading reduces actual pressure at the index circuit.','Index reading agrees within 1 kPa and actual pressure is within 5 kPa of target.',i=>close(i.r.dPix,i.ioSensors['index-dp'].value,1)&&close(i.r.dPix,i.dpSP,5));
job('process','Process cooling pump change','Process equipment is still operating but one pump is unavailable. Check redundancy.','Duty trip 1=yes|Duty speed %|Standby speed %|Flow kg/s|Supply °C',i=>[+!!i.F[0].fail,100*i.F[0].spd,100*i.F[1].spd,i.r.flow,i.Ts],(i,on)=>{i.F[0].trip=+on;if(!on)i.F[0].fail=''},'Duty pump trip','Arrange approved drive investigation and return','Mechanical','Flow can stay normal after automatic standby takeover. Record loss of resilience even when there is no immediate service loss.','Duty pump available, standby stopped and loop flow above 3.8 kg/s.',i=>!i.F[0].fail&&i.F[1].spd<.01&&i.r.flow>3.8,true);
job('cleanroom','Suite pressure excursion','The suite owner reports an environmental excursion. Follow the fictional escalation plan immediately.','Room Pa|Target Pa|Door 1=open|Supply m³/s|Extract m³/s',i=>[i.dp,i.dpSP,+i.door,i.supply,i.extract],toggle('door'),'Door held open','Coordinate door check with suite owner','Suite operations','A change in leakage area affects differential pressure. The owner assesses impact and decides on reuse.','Door closed and room pressure within 2 Pa of the training target.',i=>!i.door&&close(i.dp,i.dpSP,2),true);
job('ups','Protected supply event','Critical instrumentation relies on this UPS. Check incoming supply, output and battery trend.','Charge %|Utility 1=on|Output kW|Stored kWh|Charging kW',i=>[i.r.charge,+i.r.utility,i.r.output,i.r.stored,i.r.charging],(i,on)=>i.localPower=!on,'Incoming supply lost','Coordinate utility restoration','Electrical','The battery can sustain the load while incoming power is lost. Confirm power, load and charging separately.','Utility restored, output serving demand and battery charging or full.',i=>i.r.utility&&i.r.output>0&&(i.r.charging>0||i.r.charge>99),true);
job('aircomp','Dry air quality warning','A utility quality warning has been reported. Review the pressure and dew point separately.','Dew point °C|Receiver bar|Demand L/min|Delivered L/min|Running units',i=>[i.dp,i.r.pressure,i.r.demand,i.r.flow,i.r.compressors],toggle('dryer'),'Dryer performance lost','Arrange dryer service and quality review','Mechanical','Adequate receiver pressure gives no assurance about the moisture content. Confirm the approved quality criteria with the utility owner.','Dew point returns below the fictional −30 °C recovery threshold.',i=>i.dp< -30,true);
job('coldstore','Freezer cooling loss','A storage owner reports rising chamber temperature. Check evidence of cooling and the sample proxy.','Air °C|Target °C|Cooling kW|Sample proxy °C|Door 1=open',i=>[i.T,i.sp,i.r.cooling,i.sample,+i.door],toggle('compressor'),'Refrigeration unavailable','Request refrigeration service and owner review','Refrigeration','Air temperature can change faster than stored material. Only the responsible owner can assess the excursion and release material.','Chamber air returns within 2 °C of target. Product disposition remains with the owner.',i=>close(i.T,i.sp,2),true);
for(const [k,cause,action,owner,why] of [
 ['drain','High condensate float','Request condensate inspection','Mechanical','A high float inhibits cooling even when the fan is running.'],
 ['trip','Outdoor unit trip','Assign outdoor unit investigation','Refrigeration','Demand is present but the outdoor unit reports a fault.'],
 ['sensor','Room sensor reads low','Arrange sensor calibration','Controls','Compare controller temperature with the independent reference.']]){
 job('dx','IT room too warm','IT staff report weak cooling. Compare demand, temperature and interlocks.','Room °C|Controller °C|Demand %|Drain high 1=yes|Trip 1=yes',i=>[i.T,i.r.measured,i.r.demand,+i.drain,+i.trip],toggle(k),cause,action,owner,why,'Cooling available and room within 2 °C of setpoint.',i=>!i.trip&&!i.drain&&close(i.r.measured,i.T,.1)&&close(i.T,i.sp,2)&&i.r.cooling>0);
}
for(const [k,cause,action,why] of [
 ['fanFail','Ventilation drive trip','Arrange approved drive investigation and return','Check drive status against measured flow.'],
 ['filter','Loaded filter','Arrange filter replacement','Low airflow and a large pressure drop suggest added resistance.'],
 ['bypass','Bypass stuck open','Arrange bypass actuator inspection','Compare outdoor and supply air temperatures when heat recovery is expected.']]){
 job('mvhr','Office ventilation complaint','Staff report uncomfortable ventilation. Check the quantity and temperature of supply air.','Air volume m³/s|Target m³/s|Filter Pa|Supply °C|Bypass 1=open',i=>[i.q,i.r.request,i.r.dp,i.r.sat,i.r.bypass],toggle(k),cause,action,'Mechanical',why,'Supply tracks demand and heat is recovered on a mild day.',i=>i.q>.1&&close(i.q,i.r.request,.03)&&i.r.heat>0);
}
for(const [k,cause,action] of [['door','Door held open','Coordinate door check with suite owner'],['seal','Gasket leak','Arrange door seal service']]){
 job('coldstore','Freezer cooling loss','The freezer owner reports warming. Check temperature, cooling and door status.','Air °C|Target °C|Cooling kW|Sample proxy °C|Door 1=open',i=>[i.T,i.sp,i.r.cooling,i.sample,+i.door],toggle(k),cause,action,k==='door'?'Suite operations':'Refrigeration','Warm air entering the cabinet can overwhelm refrigeration. Sample impact remains with the owner.','Air within 2 °C of target, door closed and seal restored.',i=>!i.door&&!i.seal&&close(i.T,i.sp,2),true);
}
job('ro','Water production interrupted','Check the feed, quality reading and product flow before drawing conclusions.','Conductivity µS/cm|Feed L/min|Product L/min|Reject L/min|Level %',i=>[i.r.conductivity,i.r.feed,i.r.product,i.r.reject,i.level],toggle('membrane'),'Poor membrane rejection','Request membrane and quality review','Mechanical','The simulated plant diverts poor quality water. Only the owner may approve return to use.','Conductivity back inside the model limit.',i=>i.r.conductivity<30,true);
job('ro','Water production interrupted','Check the feed, quality reading and product flow before drawing conclusions.','Conductivity µS/cm|Feed L/min|Product L/min|Reject L/min|Level %',i=>[i.r.conductivity,i.r.feed,i.r.product,i.r.reject,i.level],toggle('feedFail'),'Feed water unavailable','Verify and restore incoming water','Mechanical','Compare upstream availability with local flow and production demand.','Feed available and conductivity within model limits.',i=>!i.feedFail&&i.r.conductivity<30,true);
for(const key of ['fcu2fan','s2']){
 const fan=key==='fcu2fan';
 job('office','Perimeter office too warm','The occupant of perimeter office 3 reports poor temperature control. Trace its FCU command, room reading and actual fan operation.','Room sensor °C|Target °C|Reference °C|Fan stage|Heat demand %',i=>[i.ioSensors['zone-2'].value,i.sp,i.Z[2].T,i.Z[2].fs,i.Z[2].hd*100],(i,on)=>i.flt[key]=+on,fan?'FCU fan failed':'Room sensor stuck low',fan?'Arrange fan service':'Arrange sensor calibration',fan?'Mechanical':'Controls','A working fan cannot correct an incorrect temperature input. Compare air movement, heat request and an independent thermometer.','Fan running and room feedback within 0.2 °C of reference. Follow up comfort separately.',i=>i.Z[2].fs>0&&close(i.ioSensors['zone-2'].value,i.Z[2].T));
}
job('ups','Freezer cooling loss','Multiple stores report loss of cooling. Trace the common supply and compare the three connected freezer units.','Utility 1=on|Output 1=on|Stored kWh|Load kW|Charge %',i=>[+i.r.utility,+i.r.power,i.r.stored,i.r.output,i.r.charge],toggle('inverter'),'UPS inverter trip','Arrange protected output investigation','Electrical','The utility can remain available while the inverter output fails. Confirm recovery on all affected loads and follow up with each owner.','Protected output and all three freezer feeds restored. Temperature follow-up remains with owners.',i=>i.r.power&&i.r.output>0,true);
const S=SIM.SITE;
const assets=c=>S.IDS.filter(k=>(S.TYPE[k]||k)===c.unit);
const routes=lessons.flatMap((c,id)=>assets(c).map(asset=>({id,asset})));
function pick(previous,repeat=false,id=null){
 let pool=routes.filter(r=>id!==null?r.id===id:!repeat||lessons[r.id].title===lessons[previous.id].title);
 const diff=pool.filter(r=>!previous||r.id!==previous.id||r.asset!==previous.asset);
 if(diff.length)pool=diff;
 if(repeat&&pool.some(r=>r.id!==previous.id))pool=pool.filter(r=>r.id!==previous.id);
 return pool[Math.floor(Math.random()*pool.length)];
}
function bind(w){
 const s=w.ticket;if(!s)return;
 Object.defineProperties(s,{i:{value:w.units[s.asset],configurable:true},world:{value:w,configurable:true}});
}
function track(w){
 const s=w.ticket;if(!s||s.closed)return;
 const t=Math.floor(w.t+1e-6);if(t<=s.time)return;s.time=t;
 const c=lessons[s.id],a=SIM.liveAlarms(S.defOf(s.asset),s.i).map(x=>x[4].replace(/<[^>]+>/g,''));
 if(a.join()!==s.alarms.join()){s.alarms=a;s.events.push([t,a.join(' / ')||'Alarms returned to normal']);}
 if(t%10===0){s.rows.push([t,...sample(s)]);if(s.rows.length>720)s.rows.splice(1,1)}
 if(s.fixed)s.stable=c.verify(s.i,s.rows[0].slice(1))&&(s.id!==24||['coldstore','coldstore2','coldstore3'].every(k=>w.units[k].r.power))?s.stable+1:0;
}
function sample(s){return lessons[s.id].read(s.i).map(Number)}
function advance(s,seconds){
 const w=s.world;
 for(let n=0;n<seconds;n++){
  for(let j=0;j<10;j++)S.step(w,.1);
  track(w);SIM.liveAlarms(S.def,w);
  if(s.time%5===0)S.sample(w);
 }
}
function start(id,w=S.make(),asset=assets(lessons[id])[0]){
 const c=lessons[id],s=w.ticket={id,asset,time:0,events:[],rows:[],alarms:[],seen:[],stable:0,attempts:0,notes:['','','']};
 bind(w);SIM.linkAlarmOwner(w);s.rows.push([0,...sample(s)]);advance(s,30);c.change(s.i,true);
 advance(s,c.unit==='coldstore'?(id===11?610:110):c.unit==='dx'?360:110);
 return s;
}
function repair(s){if(s.fixed)return;lessons[s.id].change(s.i,false);s.fixed=s.time;s.events.push([s.time,'Specialist work simulated']);}
SIM.SHIFT={lessons,start,advance,repair,sample,track,bind,pick,routes};
})();
(function(){
const L=SIM.SHIFT,C=L.lessons,key='shift-history-campus3';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const time=t=>Math.floor(t/60)+':'+String(t%60).padStart(2,'0');
let data={sessions:{},history:[],id:0};
try{const x=JSON.parse(localStorage.getItem(key));if(x?.sessions&&Array.isArray(x.history)&&C[x.id])data=x}catch{}
let warning='';
function save(){try{localStorage.setItem(key,JSON.stringify(data));warning=''}catch{warning='Storage unavailable. Export your report before leaving.'}}
function dropdown(k,title,options,selected){return '<label>'+title+'<select data-choice="'+k+'"><option value="">Select…</option>'+[...new Set(options)].sort().map(v=>'<option '+(v===selected?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>'}
function plot(rows,j){
 const v=rows.map(r=>r[j+1]),lo=Math.min(...v),hi=Math.max(...v),end=rows.at(-1)[0];
 const pts=rows.map((r,k)=>(44+580*r[0]/end)+','+(132-108*(v[k]-lo)/(hi-lo||1))).join(' ');
 return '<svg viewBox="0 0 640 164" role="img" aria-label="Simulated trend from baseline to now"><path d="M44 24H624 M44 78H624 M44 132H624" stroke="var(--ln)" fill="none"/><g fill="currentColor" font-size="12"><text x="0" y="28">'+hi.toFixed(1)+'</text><text x="0" y="134">'+lo.toFixed(1)+'</text><text x="44" y="154">0:00</text><text x="624" text-anchor="end" y="154">'+time(end)+'</text></g><polyline fill="none" stroke="var(--cob)" stroke-width="3" points="'+pts+'"/></svg>';
}
SIM.shiftPage=(root,W,dispatch,route,checkpoint)=>{
 function launch(r){root.innerHTML='<p class="desk" role="status">Preparing the connected campus and recording baseline trends…</p>';setTimeout(()=>{if(location.hash!=='#shift')return;dispatch(r);route()},40)}
 if(!W){
 root.innerHTML='<section class="desk sup shift"><h2>Connected operator shift</h2><p>Choose a complaint or take a random call. Each ticket loads a fresh connected campus. Your free-practice campus is kept separately.</p><p>Open Connected site, inspect the affected asset and return here to assign work. Some faults have no alarm. Compare readings against independent evidence.</p><button class="btn" id="randomjob">Take a random call</button><div class="cards">'+C.map((c,n)=>C.findIndex(x=>x.title===c.title)===n?'<button class="case-btn" data-new="'+n+'"><b>'+c.title+'</b><small>'+SIM.UNITS[c.unit].name+' · '+L.routes.filter(r=>C[r.id].title===c.title).length+' possible cases</small></button>':'').join('')+'</div><a href="#site">Free practice →</a></section>';
 root.querySelector('#randomjob').onclick=()=>launch(L.pick(null));
 root.querySelectorAll('[data-new]').forEach(b=>b.onclick=()=>{const pool=L.routes.filter(r=>C[r.id].title===C[+b.dataset.new].title);launch(pool[Math.floor(Math.random()*pool.length)])});
 return;
 }
 data.id=W.ticket.id;
 
 let msg='',tab=0;
 function draw(){
 const id=data.id,c=C[id],s=W.ticket,d=SIM.UNITS[c.unit],v=L.sample(s),b=s.rows[0].slice(1),done=new Set(data.history.map(r=>r.id)),ready=s.fixed&&s.stable>=30,stage=s.closed?4:ready?3:s.fixed?2:s.ack?1:0;
 const steps=['Read the previous shift notes, open jobs and outstanding restrictions.','Check priority alarms, event times, stale points and affected services.','Review schedules, overrides and maintenance ownership.','Compare the approved sequence, setpoint, command and actual feedback.','Record findings, notify the responsible team and track outstanding work.','Verify recovery, document remaining risks and hand over to the next shift.'];
 const button=(k,t,disabled=false)=>'<button type="button" class="btn" data-do="'+k+'" '+(disabled?'disabled':'')+'>'+t+'</button>';
 root.innerHTML='<section class="desk sup shift"><div class="desk-head"><div><p class="eyebrow">SHIFT TRAINING / FICTIONAL CAMPUS</p><h2>Operator shift</h2><p>Your ticket and Connected site share one running campus. Use the time buttons here or the speed controls on the site.</p></div><a class="btn" href="#support">Protocol &amp; signal labs →</a></div>'+
 '<details class="sup-panel"><summary>Daily shift checklist · '+(s.checks||[]).filter(Boolean).length+'/6</summary><p>Practise these reviews for the selected ticket. Your workplace determines permissions, escalation routes and deadlines.</p>'+steps.map((t,n)=>'<label><input type="checkbox" data-check="'+n+'" '+(s.checks?.[n]?'checked':'')+'> '+t+'</label>').join('')+'<p>Use the <a href="#alarms">campus alarm console</a>, <a href="#points">point list</a> and <a href="#energy">energy view</a> to investigate this ticket.</p></details>'+
 '<div class="sh-layout"><aside><div class="sh-progress"><b>'+data.history.length+' calls completed · '+done.size+' of '+C.length+' exercises</b><progress value="'+done.size+'" max="'+C.length+'"></progress></div><details class="sh-queue" open><summary>Campus investigation</summary><p><a href="#site">1. Open Connected site →</a></p><p><a href="#s-'+s.asset+'">2. Inspect '+SIM.SITE.SHORT[s.asset]+' →</a></p><p><a href="#alarms">Campus alarms</a> · <a href="#points">Points</a></p><p class="hint">'+(s.visited?'Asset visited ✓':'On the asset, check Field I/O and Trends. Use Return to ticket when ready.')+'</p></details>'+button('repeat','Repeat complaint')+button('random','Random call')+button('end','Return to ticket list')+'<p><a href="#learn">Equipment learning path →</a></p>'+button('report','Export shift history',!data.history.length)+'</aside>'+
 '<article><section class="sup-panel"><div class="sh-head"><b>'+SIM.SITE.SHORT[s.asset]+'</b><span class="'+(c.critical?'urgent':'')+'">'+(c.critical?'Immediate notification':'Service call')+' · '+time(s.time)+' elapsed</span></div><h2>'+c.title+'</h2><p>'+c.brief+'</p><div class="sh-steps">'+['Triage','Investigate','Verify','Hand over','Recorded'].map((t,n)=>'<span class="'+(stage===n?'here':stage>n?'passed':'')+'">'+t+'</span>').join('')+'</div>'+
 (c.unit==='office'?'<p><a href="#s-'+s.asset+'/'+(id===3?'vav1':id===2?'vav0':'fcu2')+'">Open serving terminal →</a></p>':'')+
 (id===24?'<p>Check <a href="#s-coldstore">Freezer 1</a> · <a href="#s-coldstore2">Freezer 2</a> · <a href="#s-coldstore3">Freezer 3</a></p>':'')+
 '<p class="sh-note">'+(c.critical?'Notify the responsible owner immediately under the exercise procedure. Engineering recovery leaves any impact decision with the owner.':'Check the affected area and record the call. Acknowledgement alone does not clear a fault.')+'</p>'+
 (s.ack?'<b>Call acknowledged'+(c.critical?' · Owner notified in exercise':'')+'</b>':button('ack',c.critical?'Simulate owner notification and acknowledge':'Acknowledge service call'))+
 '<p>Equipment alarms · '+esc(s.alarms.join(' / ')||'None active')+'</p></section>'+
 '<section class="sup-panel"><div class="sh-head"><h3>Point history</h3><div>'+button('step','+ 30 sec',!s.ack||s.closed)+' '+button('jump','+ 3 min',!s.ack||s.closed)+'</div></div><p class="hint">Select two or more signals to inspect their trends. Reference readings represent simulated independent checks.</p><div class="sh-values">'+c.points.map((n,j)=>'<button data-point="'+j+'" class="'+(tab===j?'on':'')+'"><small>'+n+'</small><b>'+v[j].toFixed(2)+'</b><small>Baseline '+b[j].toFixed(2)+(s.seen.includes(j)?' ✓':'')+'</small></button>').join('')+'</div><b>'+c.points[tab]+'</b>'+plot(s.rows,tab)+
 '<details><summary>Event history and sampled data</summary><p>'+s.events.map(([t,x])=>time(t)+' · '+esc(x)).join('<br>')+'</p>'+button('trend','Export all readings')+'<div class="sup-scroll"><table class="sup-table"><tr><th>Elapsed</th>'+c.points.map(n=>'<th>'+n+'</th>').join('')+'</tr>'+s.rows.slice(-12).reverse().map(r=>'<tr><td>'+time(r[0])+'</td>'+r.slice(1).map(x=>'<td>'+x.toFixed(2)+'</td>').join('')+'</tr>').join('')+'</table></div></details></section>'+
 '<section class="sup-panel"><h3>Investigation</h3>'+(s.fixed?'<b>'+c.cause+' · '+c.owner+'</b><p>'+c.why+'</p><p>Recovery check · '+c.test+'</p><p class="sh-note">'+(ready?'Verified for at least 30 simulated seconds.':'Stable for '+s.stable+' of 30 seconds. Advance the model and inspect the response.')+'</p>':
 dropdown('cause','Likely cause',[...C.map(x=>x.cause),'Normal scheduled stop','Supervisor communication loss'],s.cause)+dropdown('owner','Team to engage',C.map(x=>x.owner),s.owner)+dropdown('action','Work request',C.map(x=>x.action),s.action)+button('diagnose','Submit diagnosis and simulate specialist work')+' '+button('hint','Show investigation hint')+(s.hint?'<p>'+c.why+'</p>':''))+
 '<div role="status" class="sh-message">'+esc(msg)+'</div></section>'+
 '<section class="sup-panel"><h3>Shift handover</h3><p class="hint">Use fictional details only. Notes are saved locally. Your wording is for self-review.</p>'+['Impact and affected service','Evidence and suspected cause','Action, recovery and remaining follow-up'].map((t,n)=>'<label>'+t+'<textarea maxlength="600" rows="2" data-note="'+n+'" '+(s.closed?'readonly':'')+'>'+esc(s.notes[n])+'</textarea></label>').join('')+
 (s.closed?'<p class="sh-note">Recorded · '+s.attempts+' diagnosis attempt(s). '+(s.hint?'Used guidance.':'Completed without hints.')+'</p>'+button('next','Next ticket'):button('close','Record verified handover',!ready))+' '+button('restart','Restart ticket')+'<p role="status" id="sh-feedback">'+esc(warning)+'</p></section></article></div></section>';
 const q=root.querySelector('.shift');
 q.oninput=e=>{const el=e.target;if(el.dataset.check!=null){(s.checks??=[])[+el.dataset.check]=el.checked;el.closest('details').querySelector('summary').textContent='Daily shift checklist · '+s.checks.filter(Boolean).length+'/6'}if(el.dataset.note!=null)s.notes[+el.dataset.note]=el.value;if(el.dataset.choice)s[el.dataset.choice]=el.value;save();q.querySelector('#sh-feedback').textContent=warning};
 q.onclick=e=>{
 const el=e.target.closest('button');if(!el)return;const k=el.dataset.do;msg='';const pos=window.scrollY,open=q.querySelector('.sh-queue').open;
 if(el.dataset.ticket!=null){data.id=+el.dataset.ticket;tab=0;window.scrollTo(0,0)}
 else if(el.dataset.point!=null){tab=+el.dataset.point;if(!s.seen.includes(tab))s.seen.push(tab)}
 else if(k==='ack'){s.ack=true;s.events.push([s.time,c.critical?'Owner notified and call acknowledged':'Call acknowledged'])}
 else if(k==='step'||k==='jump'){L.advance(s,k==='step'?30:180);}
 else if(k==='hint')s.hint=true;
 else if(k==='diagnose'){
 if(!s.ack||!s.visited||s.seen.length<2)msg='Acknowledge, visit the connected asset, then select two point trends here.';
 else if(!s.cause||!s.owner||!s.action)msg='Choose a cause, team and work request.';
 else {s.attempts++;if(s.cause!==c.cause)msg='Recheck the values against baseline and the independent evidence.';else if(s.owner!==c.owner||s.action!==c.action)msg='Cause identified. Review the responsible team and work request for this exercise.';else {s.before=L.sample(s);L.repair(s);msg='Work simulated. Advance time to verify recovery.'}}
 }
 else if(k==='close'&&ready){if(s.notes.some(n=>n.trim().length<8)){q.querySelector('#sh-feedback').textContent='Add a meaningful note to each handover field (8 characters minimum).';return}
 s.closed=true;data.history.push({id,asset:s.asset,at:new Date().toISOString(),attempts:s.attempts,hint:!!s.hint,notes:s.notes.slice(),before:s.before,after:v,elapsed:s.time});}
 else if(['restart','repeat','random','next','end'].includes(k)){
 if(!s.closed&&!confirm('End this active ticket and its campus? Unfinished notes will be discarded. Completed records remain.'))return;
 const remaining=L.routes.filter(x=>!done.has(x.id));
 launch(k==='end'?null:k==='restart'?{id,asset:s.asset}:k==='next'&&remaining.length?remaining[0]:L.pick(s,k==='repeat'));return;
 }
 else if(k==='trend'){SIM.exportCsv('training-trend.csv',[['Elapsed seconds',...c.points],...s.rows]);return}
 else if(k==='report'){SIM.exportCsv('training-handover.csv',[['UTC','Exercise','Team','Cause','Work','Attempts','Hint','Simulated seconds','Before','After','Impact','Evidence','Follow-up'],...data.history.map(r=>{const x=C[r.id],values=a=>x.points.map((n,j)=>n+' '+a[j].toFixed(2)).join(' / ');return [r.at,x.title+" / "+SIM.SITE.SHORT[r.asset],x.owner,x.cause,x.action,r.attempts,r.hint,r.elapsed,values(r.before),values(r.after),...r.notes.map(n=>"'"+n)]})]);return}
 else return;
 save();checkpoint();draw();if(data.id===id){root.querySelector('.sh-queue').open=open;window.scrollTo(0,pos);if(k==='diagnose'||k==='hint')root.querySelector('.sh-message').scrollIntoView({block:'center'})}
 };
 }
 draw();
};
})();
