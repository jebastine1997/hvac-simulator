/* Virtual field instrumentation. Illustrative ranges and signal types, not installed-device specifications. */
(function(){
 const specs={}, clamp=SIM.clamp;
 const ai=(key,tag,name,unit,lo,hi,get,control=false,signal='4–20 mA')=>({key,tag,name,unit,lo,hi,get,control,signal});
 const r=k=>I=>I.r?.[k], p=k=>I=>I[k], a=(k)=>I=>I.r?.Ts?.[k];
 const t=(k,tag,n,g,c=false,lo=-20,hi=80)=>ai(k,tag,n,'°C',lo,hi,g,c,'Pt1000');
 const dp=(k,tag,n,g,c=false,lo=0,hi=1000)=>ai(k,tag,n,'Pa',lo,hi,g,c);
 const flow=(k,tag,n,g,hi=10,unit='m³/s')=>ai(k,tag,n,unit,0,hi,g);
 const pct=(k,tag,n,g,c=false)=>ai(k,tag,n,'%',0,100,g,c);
 const press=(k,tag,n,g,c=false,hi=16,unit='bar(g)')=>ai(k,tag,n,unit,0,hi,g,c);
 const di=(k,tag,n,g)=>ai(k,tag,n,'',0,1,I=>+!!g(I),false,'Dry contact');
 specs.ahu=[t('oat','TT-01','Outside air',r('T0')),t('pre','TT-02','Preheat leaving air',r('T1'),true),t('cool','TT-03','Cooling coil leaving air',r('T2')),t('sat','TT-04','Supply air',r('T4'),true),dp('static','DPT-01','Supply duct static',r('ps'),true),dp('filter','DPT-02','Filter differential',r('dpF')),flow('air','FT-01','Supply airflow',r('Q')),t('room','TT-05','Room air',r('Tr')),pct('rh','HT-01','Room relative humidity',r('RHr'),true),pct('sat-rh','HT-02','Supply humidity',r('RHs')),flow('chw','FT-02','CHW coil flow',r('flowC'),10,'kg/s'),flow('lthw','FT-03','LTHW coil flow',r('flowH'),10,'kg/s'),di('frost','FS-01','Hardwired frost trip',p('frost')),di('fan','DI-01','Supply fan run proof',I=>I.fan?.run),pct('tray','LT-01','Condensate tray',p('tray'))];
 specs.strobic=[dp('plenum','DPT-01','Extract manifold pressure',r('Pm'),true,-2000,0),dp('room','DPT-02','Room pressure',r('Pr'),false,-100,100),flow('extract','FT-01','Extract airflow',I=>I.r.Q.reduce((a,b)=>a+b,0),30),flow('bypass','FT-02','Bypass airflow',r('Qb'),30),ai('velocity','VT-01','Discharge velocity','m/s',0,50,r('v'),true)];
 for(const id of ['chiller','boiler']) specs[id]=[t('header','TT-01','Common supply header',r('Tsup'),false,-10,120),t('return','TT-02','Common return header',r('Tret'),false,-10,120),ai('index-dp','DPT-01','Index circuit differential','kPa',0,300,r('dPix'),true),flow('primary','FT-01','Primary water flow',r('Fp'),100,'kg/s'),flow('secondary','FT-02','Secondary water flow',r('Fs'),100,'kg/s'),...Array.from({length:2},(_,i)=>t('outlet-'+i,'TT-0'+(i+3),'Unit '+(i+1)+' leaving water',I=>I.U[i].Tl,true,-10,120))];
 specs.office=[t('sat','TT-01','AHU supply air',r('Tsa'),true),t('mixed','TT-02','Mixed air',r('Tmix')),dp('static','DPT-01','Supply duct static',r('Ps'),true),flow('total','FT-01','Total airflow',r('Qt')), ...Array.from({length:5},(_,i)=>t('zone-'+i,'TT-'+(11+i),'Zone '+(i+1)+' room temperature',I=>I.Z[i].T,true)),...Array.from({length:2},(_,i)=>ai('vav-'+i,'FT-0'+(i+2),'VAV '+(i+1)+' airflow','m³/s',0,3,I=>I.r?.qv?.[i],true))];
 specs.cat5=[press('discharge','PT-01','Booster discharge',r('p'),true,10),pct('level','LT-01','Break tank level',p('lvl')),t('water','TT-01','Tank water',p('Tw')),flow('delivery','FT-01','Distribution flow',r('Qd'),20,'L/s'),di('mains','DI-01','Incoming water available',r('mainsOn'))];
 specs.crac=[t('room','TT-01','Server room air',r('Tin')),t('sat-0','TT-02','CRAC 1 supply air',a(0),true),t('sat-1','TT-03','CRAC 2 supply air',a(1),true),t('chw','TT-04','CHW supply',r('chwT')),flow('air','FT-01','Combined air flow',I=>Array.isArray(I.r.Qair)?I.r.Qair.reduce((x,y)=>x+y,0):I.r.Qair,20)];
 specs.extract=[flow('extract','FT-01','Extract airflow',r('Q'),10),ai('gas','GT-01','Flammable vapour reading','% LEL',0,200,p('L')),di('power','DI-01','Power available',r('power'))];
 specs.foul=[pct('level','LT-01','Wet well level',p('lvl'),true),di('hh','LSHH-01','Independent high float',r('hiFloat')),di('ll','LSLL-01','Independent low float',r('loFloat')),flow('inlet','FT-01','Inlet flow',r('Qin'),30,'L/s'),flow('outlet','FT-02','Discharge flow',r('Qout'),30,'L/s')];
 specs.gshp=[flow('loop','FT-01','Ground loop flow',r('loopF'),100,'kg/s'),t('hot-return','TT-01','Heating return',r('Thr')),t('cold-return','TT-02','Cooling return',r('Tcr')),t('ambient','TT-03','Outside air',r('Tout')),ai('power','EM-01','Electrical demand','kW',0,1000,r('W'))];
 specs.power=[di('mains','DI-01','Mains healthy',r('mains')),di('generator','DI-02','Generator running',r('running')),di('essential','DI-03','Essential supply available',r('ess')),ai('battery','VT-01','Starter battery','V',0,32,p('battV')),ai('load','EM-01','Electrical load','kW',0,2000,r('load'))];
 specs.process=[t('supply','TT-01','Process supply water',p('Ts'),true),t('return','TT-02','Process return water',p('Tr')),t('equipment','TT-03','Equipment temperature',p('Teq')),t('chw','TT-04','CHW entering',r('chwT')),flow('loop','FT-01','Process flow',r('flow'),20,'kg/s'),flow('chw-flow','FT-02','Primary CHW flow',r('fchw'),20,'kg/s')];
 specs.rain=[pct('tank','LT-01','Underground tank',p('lvl')),pct('header','LT-02','Header tank level',p('hl'),true),flow('roof','FT-01','Roof collection',r('Qroof'),20,'L/s'),flow('pump','FT-02','Pump delivery',r('Qpump'),20,'L/s'),flow('topup','FT-03','Mains top-up',r('Qtop'),20,'L/s')];
 specs.smoke=[dp('lobby','DPT-01','Lobby differential',r('dP'),false,-100,150),flow('extract','FT-01','Smoke extract flow',r('Qx'),40),flow('press','FT-02','Pressurisation airflow',r('Qp'),40),di('ahu','DI-01','Normal AHU running',r('ahuRun')),di('door','DI-02','Door open',r('door'))];
 specs.steam=[press('pressure','PT-01','Steam drum pressure',p('P')),pct('level','LT-01','Drum level',p('lvl')),t('tube','TT-01','Tube temperature',p('tubeT'),false,0,300),flow('steam','FT-01','Steam generation',r('gen'),10,'kg/s'),di('lockout','DI-01','Burner lockout',p('lock')),di('ready','DI-02','Steam available',r('steamOK'))];
 specs.cleanroom=[dp('pressure','DPT-01','Room pressure cascade',r('pressure'),true,-100,100),t('room','TT-01','Room air',r('temperature'),true),t('sat','TT-02','Supply air',r('sat')),dp('hepa','DPT-02','HEPA differential',r('filterDP')),flow('supply','FT-01','Supply airflow',r('flow'),3),flow('extract','FT-02','Extract airflow',r('extract'),3),di('door','DI-01','Door open',p('door'))];
 specs.aircomp=[press('receiver','PT-01','Receiver pressure',r('pressure'),true,12),t('dew','DPT-01','Pressure dew point',r('dewpoint'),false,-80,40),flow('flow','FT-01','Delivered free air',r('flow'),6000,'L/min'),di('run-a','DI-01','Compressor A running',I=>I.on[0]),di('run-b','DI-02','Compressor B running',I=>I.on[1])];
 specs.ro=[pct('level','LT-01','Storage tank level',r('level'),true),ai('quality','CT-01','Permeate conductivity','µS/cm',0,200,r('conductivity')),flow('feed','FT-01','Feed flow',r('feed'),100,'L/min'),flow('product','FT-02','Permeate flow',r('product'),100,'L/min'),flow('delivery','FT-03','Distribution flow',r('delivered'),100,'L/min')];
 specs.ups=[pct('charge','BAT-01','Battery state of charge',r('charge')),ai('output','EM-01','UPS output load','kW',0,200,r('output')),di('utility','DI-01','Utility supply healthy',r('utility')),di('output-on','DI-02','UPS output available',r('power'))];
 specs.coldstore=[t('air','TT-01','Freezer air',r('temperature'),true,-100,30),t('sample','TT-02','Sample thermal proxy',r('sample'),false,-100,30),di('door','DI-01','Door contact',p('door')),di('run','DI-02','Refrigeration run proof',r('running')),di('power','DI-03','Power available',r('power'))];
 specs.dx=[t('room','TT-01','Room sensor',r('primary'),true),pct('speed','ST-01','Compressor capacity',r('capacity')),di('float','LS-01','Drain float high',p('drain')),di('trip','DI-01','Outdoor unit trip',p('trip'))];
 specs.mvhr=[t('oa','TT-01','Outside air',r('oa')),t('sat','TT-02','Supply air',r('sat')),flow('flow','FT-01','Supply airflow',r('primary'),1.5),dp('filter','DPT-01','Filter drop',r('dp'),false,0,1500),di('bypass','DI-01','Bypass open',r('bypass'))];
 SIM.INSTRUMENTS=specs;
 const state=(I,k)=>((I.ioSensors??={})[k]??={mode:'healthy',bias:0});
 function measure(I,s,actual){
   if(!Number.isFinite(actual))return {value:null,quality:'Unavailable',raw:'—'};
   const st=state(I,s.key),bad=['open','short','offline'].includes(st.mode);
   let value=actual;
   if(st.mode==='bias')value=actual+st.bias;
   if(st.mode==='frozen')value=st.hold??actual;
   if(bad)value=st.last??actual;else st.last=value;
   st.value=value;
   return encode(s,st,value);
 }
 function encode(s,st,value){
   const bad=['open','short','offline'].includes(st.mode);
   const frac=clamp((value-s.lo)/(s.hi-s.lo),0,1);
   let raw=s.signal==='Dry contact'?(value?'Closed':'Open'):s.signal==='Pt1000'?(1000*(1+.00385*value)).toFixed(1)+' Ω':(4+16*frac).toFixed(2)+' mA';
   if(st.mode==='open')raw=s.signal==='4–20 mA'?'0.00 mA':'Open circuit';
   if(st.mode==='short')raw=s.signal==='4–20 mA'?'22.00 mA (sim.)':'Short circuit';
   if(st.mode==='offline')raw='No update';
   return {value,quality:bad?'BAD · hold last':'Good',raw};
 }
 SIM.sensorRead=(I,id,key,actual)=>{const s=specs[id]?.find(x=>x.key===key);return s?measure(I,s,actual).value??actual:actual;};
 SIM.sensorFault=(I,id,key,mode,bias)=>{const s=specs[id]?.find(x=>x.key===key);if(!s)return;const st=state(I,key);if(mode==='frozen'&&st.mode!=='frozen')st.hold=st.last??s.get(I);if(mode==='healthy')delete st.hold;st.mode=mode;st.bias=Number.isFinite(bias)?bias:st.bias;if(mode==='healthy')delete st.value;};
 const typ=d=>d.devOf||d.id;
 function snapshot(I,s){const actual=s.get(I),st=state(I,s.key);
   const m=s.control&&Number.isFinite(st.value)?encode(s,st,st.value):measure(I,s,actual);
   return {actual,...m};
 }
 const fmt=(v,s)=>Number.isFinite(v)?(s.signal==='Dry contact'?(v?'On':'Off'):v.toFixed(1)+' '+s.unit):'—';
 SIM.fieldPanel=(host,def,I)=>{
   const id=typ(def),list=specs[id]||[],h=SIM.esc||((x)=>String(x));
   host.innerHTML='<p class="hint">Virtual field wiring · AI analogue input, DI digital input, AO analogue output. Linked inputs drive control loops; monitoring inputs do not. Actual process values are available for training. Invalid signals use a simulated last-good fallback, not a site safety strategy.</p><div class="io-scroll"><table class="io-table"><thead><tr><th>Point / function</th><th>Range / signal</th><th>Actual</th><th>BMS reading</th><th>Raw / quality</th><th>Fault injection</th></tr></thead><tbody>'+list.map(s=>'<tr data-io="'+s.key+'"><td><b>'+s.tag+'</b> '+s.name+'<small>'+(s.control?'AI · control linked':s.signal==='Dry contact'?'DI · monitoring':'AI · monitoring')+'</small></td><td>'+s.lo+'…'+s.hi+' '+s.unit+'<small>'+s.signal+'</small></td><td data-val="actual"></td><td data-val="read"></td><td data-val="raw"></td><td>'+(s.signal==='Dry contact'?'<small>Independent status</small>':'<select aria-label="'+s.name+' fault"><option value="healthy">Healthy</option><option value="bias">Calibration bias</option><option value="frozen">Frozen reading</option><option value="open">Open circuit</option><option value="short">Short circuit</option><option value="offline">Comms lost</option></select><input aria-label="'+s.name+' bias" type="number" step="0.1" min="'+(-(s.hi-s.lo))+'" max="'+(s.hi-s.lo)+'" title="Bias in engineering units" hidden>')+'</td></tr>').join('')+'</tbody></table></div><h3>Actuator command and feedback</h3><p class="hint">Existing equipment controls set manual overrides. The controller command and physical feedback may differ during travel or a fault.</p><div class="io-scroll"><table class="io-table"><tbody data-outputs></tbody></table></div><button class="btn" data-reset-io>Restore instrumentation</button>';
   for(const s of list){const row=host.querySelector('[data-io="'+s.key+'"]'),sel=row.querySelector('select'),inp=row.querySelector('input');if(!sel)continue;const st=state(I,s.key);sel.value=st.mode;inp.value=st.bias;inp.hidden=st.mode!=='bias';sel.onchange=()=>{if(sel.value==='bias'&&!+inp.value)inp.value=((s.hi-s.lo)*.05).toFixed(1);SIM.sensorFault(I,id,s.key,sel.value,+inp.value);inp.hidden=sel.value!=='bias';refresh();};inp.onchange=()=>{SIM.sensorFault(I,id,s.key,sel.value,clamp(+inp.value,-(s.hi-s.lo),s.hi-s.lo));refresh();};}
   host.querySelector('[data-reset-io]').onclick=()=>{for(const s of list)SIM.sensorFault(I,id,s.key,'healthy',0);for(const sel of host.querySelectorAll('select'))sel.value='healthy';for(const inp of host.querySelectorAll('input')){inp.hidden=true;inp.value=0;}refresh();};
   function refresh(){for(const s of list){const row=host.querySelector('[data-io="'+s.key+'"]'),m=snapshot(I,s);row.querySelector('[data-val="actual"]').textContent=fmt(m.actual,s);row.querySelector('[data-val="read"]').textContent=fmt(m.value,s);row.querySelector('[data-val="raw"]').textContent=m.raw+' · '+m.quality;}
     const outputNames={fa:'Outside-air damper',hv:'LTHW preheat valve',cv:'CHW cooling valve',rv:'LTHW reheat valve',hum:'Steam humidifier valve',byp:'Bypass damper',ris:'Riser damper',ac:'AHU cooling valve',ah:'AHU heating valve',v:'Plate heat exchanger valve',v0:id==='office'?'VAV 1 damper':'Unit 1 valve',v1:id==='office'?'VAV 2 damper':'Unit 2 valve',r0:'Zone 1 radiator valve',r1:'Zone 2 radiator valve',tv:'Mixing valve'};
   const out=Object.entries(I.acts||{}).filter(([,a])=>Number.isFinite(a.pos));const drives=[...(['fan','P','F','GP'].flatMap(k=>{const d=I[k];return Array.isArray(d)?d.map((v,i)=>[k+'-'+(i+1),v]):d?[[k,d]]:[];}))].filter(([,d])=>Number.isFinite(d.spd));
     host.querySelector('[data-outputs]').innerHTML='<tr><th>Output</th><th>Command</th><th>Feedback</th><th>Mode / status</th></tr>'+out.map(([k,a])=>'<tr><td>AO '+(outputNames[k]||k)+'</td><td>'+Math.round((a.man?a.manV/100:a.cmd)*100)+'% · '+((a.man?a.manV/100:a.cmd)*10).toFixed(1)+' V</td><td>'+Math.round(a.pos*100)+'%</td><td>'+(a.stuck?'Stuck':a.man?'Manual':'Auto')+'</td></tr>').join('')+drives.map(([k,d])=>'<tr><td>VSD '+k+'</td><td>'+(d.en?'Enable':'Stop')+'</td><td>'+Math.round(d.spd*100)+'% speed</td><td>'+(d.fail?'Trip':'Available')+'</td></tr>').join('')+(!out.length&&!drives.length?'<tr><td colspan="4">Equipment states are shown in the input table and existing controls.</td></tr>':'');}
   return refresh;
 };
 for(const def of [...Object.values(SIM.UNITS),...Object.values(SIM.DEV||{})]){
   const list=specs[typ(def)];if(!list)continue;
   const orig=def.view.points,alarms=def.view.alarms,repair=def.repair;
   def.view.points=I=>orig(I).concat(list.map(s=>{const m=snapshot(I,s);return [s.tag+' '+s.name,fmt(m.value,s)+' · '+m.quality];}));
   def.view.alarms=I=>alarms(I).concat(list.filter(s=>['open','short','offline'].includes(I.ioSensors?.[s.key]?.mode)).map(s=>['io-'+s.key,true,2,'H',s.tag+' input signal invalid',[],s.name+' · virtual input channel',['Check terminal wiring, transmitter supply and input configuration.','Compare against an independent reference.'],['Restore the virtual sensor in Field I/O and verify normal readings.']]));
   if(repair)def.repair=I=>{const result=repair(I);delete I.ioSensors;return result;};
 }
})();
