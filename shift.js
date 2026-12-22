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
function sample(s){const c=lessons[s.id];return c.read(s.i).map(Number)}
function advance(s,seconds){
 const c=lessons[s.id],d=SIM.UNITS[c.unit];
 for(let n=0;n<seconds;n++){
  for(let j=0;j<10;j++)d.step(s.i,.1,null);
  s.time++;const a=SIM.liveAlarms(d,s.i).map(x=>x[4].replace(/<[^>]+>/g,''));
  if(a.join()!==s.alarms.join()){s.alarms=a;s.events.push([s.time,a.join(' / ')||'Alarms returned to normal']);}
  if(s.time%10===0)s.rows.push([s.time,...sample(s)]);
  if(s.fixed)s.stable=c.verify(s.i,s.rows[0].slice(1))?s.stable+1:0;
 }
}
function start(id){
 const c=lessons[id],s={id,i:SIM.UNITS[c.unit].make(),time:0,events:[],rows:[],alarms:[],seen:[],stable:0,attempts:0,notes:['','','']};
 s.rows.push([0,...sample(s)]);advance(s,60);c.change(s.i,true);advance(s,c.unit==='coldstore'?650:180);return s;
}
function repair(s){if(s.fixed)return;lessons[s.id].change(s.i,false);s.fixed=s.time;s.events.push([s.time,'Specialist work simulated']);}
SIM.SHIFT={lessons,start,advance,repair,sample};
})();
(function(){
const L=SIM.SHIFT,C=L.lessons,key='shift-training-1';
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
SIM.shiftPage=root=>{
 let msg='',tab=0;
 function draw(){
 const id=data.id,c=C[id],s=data.sessions[id]??=L.start(id),d=SIM.UNITS[c.unit],v=L.sample(s),b=s.rows[0].slice(1),done=new Set(data.history.map(r=>r.id)),ready=s.fixed&&s.stable>=30,stage=s.closed?4:ready?3:s.fixed?2:s.ack?1:0;
 const steps=['Read the previous shift notes, open jobs and outstanding restrictions.','Check priority alarms, event times, stale points and affected services.','Review schedules, overrides and maintenance ownership.','Compare the approved sequence, setpoint, command and actual feedback.','Record findings, notify the responsible team and track outstanding work.','Verify recovery, document remaining risks and hand over to the next shift.'];
 const button=(k,t,disabled=false)=>'<button type="button" class="btn" data-do="'+k+'" '+(disabled?'disabled':'')+'>'+t+'</button>';
 root.innerHTML='<section class="desk sup shift"><div class="desk-head"><div><p class="eyebrow">SHIFT TRAINING / FICTIONAL CAMPUS</p><h2>Operator shift</h2><p>Work through a service call with the equipment model. Time advances when you choose. All interventions stay inside this exercise.</p></div><a class="btn" href="#support">Protocol &amp; signal labs →</a></div>'+
 '<details class="sup-panel"><summary>Daily shift checklist · '+(s.checks||[]).filter(Boolean).length+'/6</summary><p>Practise these reviews for the selected ticket. Your workplace determines permissions, escalation routes and deadlines.</p>'+steps.map((t,n)=>'<label><input type="checkbox" data-check="'+n+'" '+(s.checks?.[n]?'checked':'')+'> '+t+'</label>').join('')+'<p>Use the <a href="#alarms">campus alarm console</a>, <a href="#points">point list</a> and <a href="#energy">energy view</a> for separate practice. The ticket keeps its own model and clock.</p></details>'+
 '<div class="sh-layout"><aside><div class="sh-progress"><b>'+done.size+' of '+C.length+' tickets completed</b><progress value="'+done.size+'" max="'+C.length+'"></progress></div><details class="sh-queue" '+(window.innerWidth>760?'open':'')+'><summary>Switch ticket</summary>'+C.map((x,n)=>((n%4===0)?'<h4>'+['Air & comfort','Water & plant','Critical utilities'][n/4]+'</h4>':'')+'<button class="case-btn '+(id===n?'on':'')+'" data-ticket="'+n+'">'+(done.has(n)?'✓ ':'')+x.title+'<small>'+SIM.UNITS[x.unit].name+'</small></button>').join('')+'</details><p><a href="#learn">Equipment learning path →</a></p>'+button('report','Export shift history',!data.history.length)+'</aside>'+
 '<article><section class="sup-panel"><div class="sh-head"><b>'+d.name+'</b><span class="'+(c.critical?'urgent':'')+'">'+(c.critical?'Immediate notification':'Service call')+' · '+time(s.time)+' elapsed</span></div><h2>'+c.title+'</h2><p>'+c.brief+'</p><div class="sh-steps">'+['Triage','Investigate','Verify','Hand over','Recorded'].map((t,n)=>'<span class="'+(stage===n?'here':stage>n?'passed':'')+'">'+t+'</span>').join('')+'</div>'+
 '<p class="sh-note">'+(c.critical?'Notify the responsible owner immediately under the exercise procedure. Engineering recovery leaves any impact decision with the owner.':'Check the affected area and record the call. Acknowledgement alone does not clear a fault.')+'</p>'+
 (s.ack?'<b>Call acknowledged'+(c.critical?' · Owner notified in exercise':'')+'</b>':button('ack',c.critical?'Simulate owner notification and acknowledge':'Acknowledge service call'))+
 '<p>Equipment alarms · '+esc(s.alarms.join(' / ')||'None active')+'</p></section>'+
 '<section class="sup-panel"><div class="sh-head"><h3>Point history</h3><div>'+button('step','+ 30 sec',!s.ack||s.closed||s.time>=(s.fixed?5400:3600))+' '+button('jump','+ 3 min',!s.ack||s.closed||s.time>=(s.fixed?5400:3600))+'</div></div><p class="hint">Select two or more signals to inspect their trends. Reference readings represent simulated independent checks.</p><div class="sh-values">'+c.points.map((n,j)=>'<button data-point="'+j+'" class="'+(tab===j?'on':'')+'"><small>'+n+'</small><b>'+v[j].toFixed(2)+'</b><small>Baseline '+b[j].toFixed(2)+(s.seen.includes(j)?' ✓':'')+'</small></button>').join('')+'</div><b>'+c.points[tab]+'</b>'+plot(s.rows,tab)+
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
 else if(k==='step'||k==='jump'){L.advance(s,k==='step'?30:180);if(s.time>=(s.fixed?5400:3600)&&!s.fixed)msg='Observation window reached. Submit your diagnosis to continue.'}
 else if(k==='hint')s.hint=true;
 else if(k==='diagnose'){
 if(!s.ack||s.seen.length<2)msg='First acknowledge the call and inspect at least two point trends.';
 else if(!s.cause||!s.owner||!s.action)msg='Choose a cause, team and work request.';
 else {s.attempts++;if(s.cause!==c.cause)msg='Recheck the values against baseline and the independent evidence.';else if(s.owner!==c.owner||s.action!==c.action)msg='Cause identified. Review the responsible team and work request for this exercise.';else {s.before=L.sample(s);L.repair(s);msg='Work simulated. Advance time to verify recovery.'}}
 }
 else if(k==='close'&&ready){if(s.notes.some(n=>n.trim().length<8)){q.querySelector('#sh-feedback').textContent='Add a meaningful note to each handover field (8 characters minimum).';return}
 s.closed=true;data.history.push({id,at:new Date().toISOString(),attempts:s.attempts,hint:!!s.hint,notes:s.notes.slice(),before:s.before,after:v,elapsed:s.time});}
 else if(k==='restart'){if(!confirm('Restart this exercise? The current draft will be lost. Completed records are kept.'))return;delete data.sessions[id];tab=0}
 else if(k==='next'){const next=C.findIndex((_,n)=>!done.has(n));data.id=next<0?(id+1)%C.length:next;tab=0;window.scrollTo(0,0)}
 else if(k==='trend'){SIM.exportCsv('training-trend.csv',[['Elapsed seconds',...c.points],...s.rows]);return}
 else if(k==='report'){SIM.exportCsv('training-handover.csv',[['UTC','Exercise','Team','Cause','Work','Attempts','Hint','Simulated seconds','Before','After','Impact','Evidence','Follow-up'],...data.history.map(r=>{const x=C[r.id],values=a=>x.points.map((n,j)=>n+' '+a[j].toFixed(2)).join(' / ');return [r.at,x.title,x.owner,x.cause,x.action,r.attempts,r.hint,r.elapsed,values(r.before),values(r.after),...r.notes.map(n=>"'"+n)]})]);return}
 else return;
 save();draw();if(data.id===id){root.querySelector('.sh-queue').open=open;window.scrollTo(0,pos);if(k==='diagnose'||k==='hint')root.querySelector('.sh-message').scrollIntoView({block:'center'})}
 };
 }
 draw();
};
})();
