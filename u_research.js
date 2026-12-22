/* Fictional research-campus utilities. SI units; equipment-specific parameters are illustrative,
   not a validated GMP, containment, electrical or site control specification. */
(function(){
 const {base,clamp,lag,PI,piStep,f1,logMsg,eqpc,hx}=SIM;
 const pct=x=>Math.round(x*100)+' %', num=(x,u)=>Number.isFinite(x)?f1(x)+' '+u:'—';
 const field=(I,k,label,min,max,step,unit)=>({t:'range',label,min,max,step,get:()=>I[k],set:v=>I[k]=v,fmt:v=>num(v,unit)});
 const seg=(I,k,label,opts)=>({t:'seg',label,opts,get:()=>I[k],set:v=>I[k]=v});
 const sw=(I,k,label)=>({t:'btn',label,bad:1,act:()=>!!I[k],on:()=>{I[k]=!I[k];logMsg(I,label+': '+(I[k]?'injected':'cleared'));}});
 const mode=I=>seg(I,'mode','Operating mode',[['auto','Auto'],['hand','Hand'],['off','Off']]);
 const common=()=>({mode:'auto',hand:70,localPower:true,energy:0});
 // Signed orifice equation, Q = Cd A sqrt(2 |dP| / rho).
 SIM.orificePressure=(q,area)=>Math.sign(q)*.6*(q/Math.max(.001,.65*area))**2;
 // Isothermal receiver: d(p_abs/bar)/dt ~ free air flow / receiver volume, at 1 bar reference.
 SIM.receiverStep=(p,qIn,qOut,V,dt)=>Math.max(1,p+(qIn-qOut)*dt/V);
 // Stored-energy integration: kW * seconds / 3600 = kWh.
 SIM.integrateKwh=(kwh,kw,dt)=>kwh+kw*dt/3600;
 const tags={
 dx:{name:'DX split air conditioner',short:'DX split',blurb:'Direct expansion cooling for a communications room with inverter capacity control and condensate protection.',stages:['Room sensor','Indoor fan','Compressor','Cooling delivered'],desc:'The indoor fan moves room air over the evaporator. Cooling demand increases with sensed temperature. Condensate high level inhibits cooling. The room stores heat from equipment and exchanges heat with outdoors.',
 init:()=>({...common(),T:23,sp:22,load:3,outside:22,speed:0,drain:false,trip:false,sensor:false}),
 fields:[['sp','Cooling target',18,27,.5,'°C'],['load','Equipment heat',1,6,.5,'kW'],['hand','Hand capacity',0,100,5,'%']],supplies:[['outside','Outdoor temperature',0,40,1,'°C']],
 faults:{drain:'Condensate float high',trip:'Outdoor unit trip',sensor:'Temperature offset'},
 tick(i,dt,e){const power=e.power!==false,fan=power&&i.mode!=='off'&&!e.fire,ambient=e.outside??i.outside,measured=SIM.sensorRead(i,'dx','room',i.T-(i.sensor?4:0)),demand=i.mode==='hand'?i.hand/100:clamp((measured-i.sp)*.6,0,1);
 const enabled=fan&&!i.drain&&!i.trip;i.speed=enabled?lag(i.speed,demand,dt,12):0;
 const cooling=6*i.speed*clamp(1-.012*(ambient-25),.65,1.1),kw=(fan?.14:0)+cooling/3.2;
 i.T+=dt*((power?i.load:0)+.06*(ambient-i.T)+(fan?.14:0)-cooling)/570;
 return {power,kw,primary:i.T,measured,fan:+fan,capacity:i.speed*100,cooling,demand:demand*100,level:+i.drain}},
 metrics:[['primary','Room','°C',0,50],['measured','Controller input','°C',0,50],['capacity','Compressor','%',0,100],['cooling','Cooling','kW',0,8],['demand','Requested','%',0,100],['level','Drain high','',0,1]],
 alarms:i=>[['high',i.T>i.sp+4,60,'H','Room cooling deviation','sensor'],['float',i.drain,5,'H','Drain high level','drain'],['trip',i.trip,2,'H','Outdoor unit unavailable','trip']]},
 mvhr:{name:'Heat recovery ventilation',short:'MVHR',blurb:'Balanced outside air and extract with a plate heat exchanger, summer bypass and filter monitoring.',stages:['Outside air','Plate exchanger','Supply air','Occupied zone'],desc:'The plate transfers sensible heat between separate air streams. Bypass reduces heat recovery. A loaded filter reduces flow and raises resistance. Zone temperature here is maintained by a separate ideal terminal.',
 init:()=>({...common(),flow:.6,T:22,outside:10,bypass:false,filter:false,fanFail:false,q:.6}),
 fields:[['flow','Normal air volume',.2,1,.05,'m³/s'],['T','Zone temperature',18,26,.5,'°C'],['hand','Hand speed',0,100,5,'%']],supplies:[['outside','Outdoor temperature',-5,38,1,'°C']],
 faults:{bypass:'Bypass jammed open',filter:'Supply filter loaded',fanFail:'Fan drive tripped'},
 tick(i,dt,e){const power=e.power!==false,run=power&&!e.fire&&i.mode!=='off'&&!i.fanFail,oa=e.outside??i.outside,request=i.mode==='hand'?i.hand/100:i.flow*(e.occ===0?.4:1);
 i.q=lag(i.q,run?request*(i.filter?.55:1):0,dt,4);
 const bypass=i.bypass||(oa>17&&oa<i.T),eff=bypass?0:.73,dp=(i.filter?1250:115)*(i.q/.6)**2,sat=oa+eff*(i.T-oa),kw=i.q*(dp+420*(i.q/.6)**2)/620;
 return {power,kw,primary:i.q,request,oa,sat,dp,bypass:+bypass,heat:1.207*i.q*(sat-oa)}},
 metrics:[['primary','Supply flow','m³/s',0,1.1],['request','Target flow','m³/s',0,1.1],['dp','Filter differential','Pa',0,1100],['sat','Supply temperature','°C',-10,45],['oa','Outside air','°C',-10,45],['heat','Heat transfer','kW',-20,30],['bypass','Bypass open','',0,1]],
 alarms:i=>[['flow',i.mode!=='off'&&i.r.primary<i.r.request*.75,25,'H','Ventilation below target','filter'],['drive',i.fanFail,2,'H','Fan drive unavailable','fanFail'],['recovery',i.r.oa<15&&i.r.primary>.1&&i.r.sat-i.r.oa<1,45,'H','Low heat recovery','bypass']]},

 cleanroom:{name:'Controlled environment AHU',short:'Controlled suite',blurb:'HEPA supply, pressure cascade, thermal loads, doors and sensor feedback. Fictional positive-pressure research suite, not a cleanroom classification.',stages:['Supply fan','HEPA filter','Controlled suite','Extract fan'],desc:'Supply minus extract must leave through the room envelope. Pressure depends on leakage area and flow; particles are a relative tracer, not a certified particle count.',init:()=>({...common(),sp:22,dpSP:15,flowSP:1.2,occupancy:1,outside:14,chw:6,lthw:60,door:false,filter:false,fanFail:false,extractFail:false,dpBias:false,coilFail:false,T:22,dp:15,particles:1,supply:1.2,extract:1.135,pi:PI(.55),valve:.1}),
 fields:[['sp','Room temperature target',18,26,.5,'°C'],['dpSP','Pressure target',5,25,1,'Pa'],['flowSP','Supply airflow target',.5,1.8,.05,'m³/s'],['hand','Hand fan command',0,100,5,'%'],['occupancy','Internal load multiplier',0,2,.1,'×']],
 supplies:[['outside','Outside air',-10,35,1,'°C'],['chw','CHW temperature',4,24,1,'°C'],['lthw','LTHW temperature',20,80,1,'°C']],
 faults:{door:'Door held open',filter:'HEPA filter loaded',fanFail:'Supply VSD trip',extractFail:'Extract fan trip',dpBias:'Pressure sensor offset',coilFail:'Coil valve unresponsive'},
 tick(I,dt,E){const power=E.power!==false,run=power&&I.mode!=='off'&&!E.fire, area=I.door?.18:.02, pMeas=SIM.sensorRead(I,"cleanroom","pressure",I.dp+(I.dpBias?12:0));
   const target=run&&!I.fanFail?(I.mode==='hand'?1.8*I.hand/100:I.flowSP):0;
   I.supply=lag(I.supply,target*(I.filter?.67:1),dt,5);
   const offset=.65*.02*Math.sqrt(2*I.dpSP/1.2), request=run&&!I.extractFail?clamp(I.supply-offset+(pMeas-I.dpSP)*.003,0,1.8):0;
   I.extract=lag(I.extract,request,dt,5);
   I.dp=lag(I.dp,clamp(SIM.orificePressure(I.supply-I.extract,area),-150,150),dt,1.5);
   const Tmix=.25*(E.outside??I.outside)+.75*I.T, ca=1.2*1.006*I.supply;
   I.valve=lag(I.valve,run&&!I.coilFail?clamp((I.sp-SIM.sensorRead(I,"cleanroom","room",I.T))*.3,-1,1):0,dt,20);
   const kvC=.26*eqpc(Math.max(0,-I.valve)),kvH=.16*eqpc(Math.max(0,I.valve));
   const cw=E.cw??kvC*Math.sqrt(60),hw=E.hw??kvH*Math.sqrt(60);
   const QC=hx(5,ca,4.18*cw,Tmix,E.chw??I.chw), QH=hx(4,ca,4.18*hw,E.lthw??I.lthw,Tmix);
   const kw=(I.supply**3+I.extract**3)*.8+(I.filter?I.supply*.4:0);
   const Ts=Tmix+(QH-QC+kw*.3)/Math.max(.1,ca);
   I.T+=dt*(ca*(Ts-I.T)+1.6*I.occupancy+.15*((E.outside??I.outside)-I.T))/2200;
   I.particles=clamp(I.particles+dt*((.012*I.occupancy)+(.3*(I.door||I.dp<0?1:0))-(I.supply/150)*I.particles*.97),0,999);
   return {power,kw,kvC,kvH,QC,QH,primary:I.dp,secondary:I.T,tertiary:I.supply,pressure:I.dp,measured:pMeas,temperature:I.T,flow:I.supply,extract:I.extract,filterDP:(I.filter?550:180)*(I.supply/1.2)**2,particles:I.particles,sat:Ts};
 },
 metrics:[['pressure','Room differential','Pa',-50,50],['measured','BMS pressure','Pa',-50,50],['temperature','Room temperature','°C',10,35],['flow','Supply airflow','m³/s',0,2],['extract','Extract airflow','m³/s',0,2],['filterDP','HEPA pressure drop','Pa',0,800],['particles','Relative particle tracer','index',0,50],['sat','Supply air','°C',5,40]],
 alarms:I=>[['pressure',I.r.pressure<5||I.r.pressure>35,15,'U','Pressure cascade lost','door'],['temp',Math.abs(I.T-I.sp)>2,120,'H','Room temperature deviation','coilFail'],['hepa',I.r.filterDP>230&&I.filter,20,'H','HEPA pressure drop high','filter'],['supply',I.fanFail,0,'U','Supply fan trip','fanFail'],['extract',I.extractFail,0,'U','Extract fan trip','extractFail'],['offset',I.dpBias,30,'H','Pressure sensor disagreement','dpBias']]},
 aircomp:{name:'Instrument air compressors',short:'Instrument air',blurb:'Duty/standby compressors, receiver, dryer, demand and leakage.',stages:['Compressor A','Compressor B','Dryer + receiver','Instrument users'],desc:'Receiver pressure follows an isothermal free-air mass balance; compression power is ideal isothermal work divided by assumed overall efficiency. It is not a pressure vessel design tool.',init:()=>({...common(),sp:7,deadband:.6,demand:1600,lead:0,leak:false,tripA:false,tripB:false,dryer:false,sensor:false,p:8,dp:-35,on:[false,false],timer:0}),
 fields:[['sp','Header pressure target',5,8,.1,'bar(g)'],['deadband','Control differential',.3,1,.1,'bar'],['demand','Free-air demand',300,3600,100,'L/min'],['hand','Hand capacity',0,100,5,'%']],
 extra:I=>[seg(I,'lead','Duty compressor',[[0,'A'],[1,'B']])], faults:{leak:'Distribution air leak',tripA:'Compressor A trip',tripB:'Compressor B trip',dryer:'Dryer failure',sensor:'Pressure transmitter bias'},
 tick(I,dt,E){const power=E.power!==false,pm=SIM.sensorRead(I,"aircomp","receiver",I.p-1+(I.sensor?1:0)),fail=[I.tripA,I.tripB],d=I.demand*(E.occ===0?.45:1)/60000,leak=I.leak?.04*Math.sqrt(Math.max(0,(I.p-1)/7)):0;
    I.on=I.on.map((on,j)=>{if(!power||I.mode==='off'||fail[j])return false;if(I.mode==='hand')return j===I.lead;const lower=j===I.lead?I.sp-I.deadband/2:I.sp-I.deadband;if(pm<lower)return true;if(pm>I.sp+I.deadband/2)return false;return on;});
    if(I.p>=10)I.on=[false,false];const delivered=I.on.filter(Boolean).length*.045*(I.mode==='hand'?I.hand/100:1);
    I.p=clamp(SIM.receiverStep(I.p,delivered,d+leak+Math.max(0,I.p-10)*.08,2.5,dt),1,10.5);
    const kw=100*delivered*Math.log(I.p)/.63;
    I.dp=lag(I.dp,power&&!I.dryer?-40:10,dt,90);
    return {power,kw,primary:I.p-1,secondary:I.dp,tertiary:delivered*60000,pressure:I.p-1,measured:pm,dewpoint:I.dp,flow:delivered*60000,demand:(d+leak)*60000,compressors:I.on.filter(Boolean).length};
 },
 metrics:[['pressure','Receiver pressure','bar(g)',0,10],['measured','BMS pressure','bar(g)',0,10],['dewpoint','Pressure dewpoint','°C',-50,20],['flow','Generated free air','L/min',0,6000],['demand','Demand incl. leaks','L/min',0,6000],['compressors','Running units','',0,2]],
 alarms:I=>[['low',I.r.pressure<5.5,15,'U','Instrument air pressure low','leak'],['high',I.r.pressure>9,5,'U','Receiver pressure high','sensor'],['dew',I.dp>-20,60,'H','Dryer dewpoint high','dryer'],['a',I.tripA,0,'H','Compressor A trip','tripA'],['b',I.tripB,0,'H','Compressor B trip','tripB'],['sensor',I.sensor,20,'H','Pressure sensor inaccurate','sensor']]},
 ro:{name:'Laboratory RO water plant',short:'RO water',blurb:'Feed water, membrane, storage and distribution with low-level and quality interlocks.',stages:['Feed + filter','RO membrane','Storage tank','Lab distribution'],desc:'Water mass balance uses feed × recovery minus delivered flow. Conductivity is a simplified rejection and mixing tracer; it is not a release test for pharmaceutical water.',init:()=>({...common(),demand:10,recovery:70,feed:23,conductivity:350,sp:75,level:70,quality:7,membrane:false,pumpFail:false,filter:false,feedFail:false,sensor:false,run:false}),
 fields:[['demand','Lab demand',0,25,1,'L/min'],['recovery','Membrane recovery',40,80,5,'%'],['feed','Feed flow',10,35,1,'L/min'],['sp','Tank level target',40,85,5,'%'],['hand','Hand feed command',0,100,5,'%']],
 supplies:[['conductivity','Feed conductivity',100,800,25,'µS/cm']],
 faults:{membrane:'Membrane rejection degraded',pumpFail:'Distribution pump trip',filter:'Feed filter blocked',feedFail:'Feed water isolated',sensor:'Level transmitter bias'},
 tick(I,dt,E){const power=E.power!==false,water=E.water!==false&&!I.feedFail,meas=SIM.sensorRead(I,"ro","level",I.level+(I.sensor?15:0));if(!power||!water||I.mode==='off')I.run=false;else if(I.mode==='hand')I.run=true;else if(meas<I.sp-8)I.run=true;else if(meas>I.sp||I.level>98)I.run=false;
    const feed=I.run?I.feed*(I.filter?.35:1)*(I.mode==='hand'?I.hand/100:1):0, raw=feed*I.recovery/100, cq=I.conductivity*(I.membrane?.20:.02), product=cq>30?0:raw;
    const demand=I.demand*(E.occ===0?.2:1),delivered=power&&!I.pumpFail&&I.level>2?demand:0;
    const V=I.level*10;I.quality=clamp(I.quality+dt*(product/60)*(cq-I.quality)/Math.max(10,V),0,1000);
    I.level=clamp(I.level+(product-delivered)*dt/600,0,100);
    return {power,kw:feed*.075+delivered*.025,primary:I.level,secondary:cq,tertiary:delivered,level:I.level,measured:meas,conductivity:cq,tankQuality:I.quality,feed,product,delivered,reject:feed-product};
 },
 metrics:[['level','Tank level','%',0,100],['measured','BMS level','%',0,120],['conductivity','Permeate conductivity','µS/cm',0,100],['tankQuality','Tank conductivity','µS/cm',0,40],['feed','Feed flow','L/min',0,35],['product','Accepted product','L/min',0,30],['delivered','Distribution','L/min',0,25],['reject','Reject / diverted','L/min',0,35]],
 alarms:I=>[['level',I.level<20,30,'U','RO storage low','feedFail'],['quality',I.r.conductivity>30,10,'U','Permeate diverted: quality deviation','membrane'],['pump',I.pumpFail,0,'U','RO distribution pump trip','pumpFail'],['filter',I.filter,30,'H','RO feed filter obstructed','filter'],['water',I.feedFail,0,'H','Feed water unavailable','feedFail'],['sensor',I.sensor,20,'H','Level sensor disagreement','sensor']]},
 ups:{name:'Critical loads UPS',short:'Critical UPS',blurb:'Utility supply, battery energy, inverter and protected loads including critical cold storage.',stages:['AC supply','Rectifier / battery','Inverter','Protected loads'],desc:'Battery energy is integrated from charging and discharging power. A basic inverter efficiency and finite battery capacity determine ride-through, not a certified UPS runtime.',init:()=>({...common(),capacity:15,load:4,charge:100,energyStored:15,charger:false,battery:false,inverter:false,localPower:true}),
 fields:[['capacity','Usable battery capacity',5,25,1,'kWh'],['load','Critical instrumentation load',1,12,.5,'kW']],
 faults:{charger:'Charger failed',battery:'Battery capacity degraded',inverter:'Inverter trip'},
 tick(I,dt,E){const power=E.power!==false&&I.localPower,cap=I.capacity*(I.battery?.35:1),load=I.load+(E.extraLoad??0);I.energyStored=clamp(I.energyStored,0,cap);
   const enabled=I.mode!=='off'&&!I.inverter,output=enabled&&(power||I.energyStored>0),draw=output?load:0,charge=power&&enabled&&!I.charger?Math.min(3,(cap-I.energyStored)*3600/dt):0;
   I.energyStored=clamp(I.energyStored+(charge*.9-(output&&!power?draw/.92:0))*dt/3600,0,cap);
   const kw=power&&enabled?draw/.94+charge:0;return {power:output,utility:power,kw,primary:100*I.energyStored/cap,secondary:draw,tertiary:I.energyStored,charge:100*I.energyStored/cap,output:draw,stored:I.energyStored,remaining:draw>0?60*I.energyStored*.92/draw:0,charging:charge};
 },
 metrics:[['charge','Battery state of charge','%',0,100],['output','Protected load','kW',0,20],['stored','Stored energy','kWh',0,25],['remaining','Estimated ride-through','min',0,240],['charging','Charging power','kW',0,3]],
 alarms:I=>[['mains',!I.r.utility,0,'H','UPS on battery',''],['low',I.r.charge<20,5,'U','UPS battery low','battery'],['out',!I.r.power,0,'U','Critical UPS output lost','inverter'],['charge',I.charger,0,'H','UPS charger failed','charger'],['battery',I.battery,10,'H','UPS usable capacity degraded','battery']]},
 coldstore:{name:'Research cold storage',short:'Cold storage',blurb:'Sample freezer, compressor, door openings, thermal mass and UPS dependency.',stages:['Power / UPS','Refrigeration','Insulated chamber','Sample thermal mass'],desc:'Temperature follows first-law heat balance of envelope, air exchange and refrigeration. A second thermal mass represents stored sample temperature; no sample-release or stability claims.',init:()=>({...common(),sp:-20,ambient:22,load:70,door:false,compressor:false,sensor:false,seal:false,T:-20,sample:-20,run:false,offFor:300}),
 fields:[['sp','Chamber setpoint',-30,-10,1,'°C'],['load','Sample thermal mass',20,150,5,'kg'],['hand','Hand capacity',0,100,5,'%']],
 supplies:[['ambient','Plant room ambient',12,40,1,'°C']],
 faults:{door:'Door held open',compressor:'Refrigeration compressor failed',sensor:'Air temperature sensor bias',seal:'Door gasket damaged'},
 tick(I,dt,E){const power=E.power!==false,ambient=E.ambient??I.ambient,meas=SIM.sensorRead(I,"coldstore","air",I.T+(I.sensor?5:0));if(!power||I.mode==='off'||I.compressor)I.run=false;else if(I.mode==='hand'||(meas>I.sp+1&&I.offFor>=90))I.run=true;else if(meas<I.sp-1)I.run=false;
    I.offFor=I.run?0:I.offFor+dt;const gain=(.022+(I.seal?.04:0)+(I.door?.17:0))*(ambient-I.T),cool=I.run?2.6*(I.mode==='hand'?I.hand/100:1):0,exchange=.035*(I.sample-I.T);
    I.T+=dt*(gain+exchange-cool)/120;I.sample+=dt*(-exchange)/(I.load*2.1);const kw=cool/1.2+(power?.05:0);
    return {power,kw,primary:I.T,secondary:I.sample,tertiary:kw,temperature:I.T,measured:meas,sample:I.sample,cooling:cool,heatGain:gain,running:I.run?1:0};
 },
 metrics:[['temperature','Chamber air','°C',-40,30],['measured','BMS reading','°C',-40,30],['sample','Sample thermal proxy','°C',-40,30],['cooling','Cooling output','kW',0,3],['heatGain','Heat gain','kW',0,10],['running','Compressor status','',0,1]],
 alarms:I=>[['warm',I.T>I.sp+5,60,'U','Cold storage warm excursion','door'],['sample',I.sample>I.sp+3,120,'U','Sample thermal proxy warm','compressor'],['door',I.door,30,'H','Freezer door open','door'],['fail',I.compressor,0,'U','Compressor failed','compressor'],['seal',I.seal,60,'H','Door seal degradation','seal'],['sensor',I.sensor,20,'H','Temperature sensor disagreement','sensor']]}
 };
 Object.entries(tags).forEach(([id,c])=>{
   function step(I,dt,ext){I.t+=dt;const E=ext||{power:I.localPower,occ:1,water:true};I.r=c.tick(I,dt,E);I.energy=SIM.integrateKwh(I.energy,I.r.kw,dt);}
   function clearHistory(I){I.t=0;I.hist=[];I.log=[];I.flags={};I.since={};I.energy=0;I.alarmState={};I.alarmHistory=[];}
   function make(){const I=base(c.init());for(let i=0;i<6000;i++)step(I,.1);clearHistory(I);return I;}
   function repair(I){Object.keys(c.faults).forEach(k=>I[k]=false);I.localPower=true;I.mode='auto';I.jobs=[];logMsg(I,'Training reset: faults cleared; process values recover over time.');}
   const metric=(I,m)=>num(I.r[m[0]]??0,m[2]);
   const alarms=I=>{const L=c.alarms(I).map(([k,b,d,p,n,f])=>[k,!!b,d,p,n,['plant'],c.name,['Compare indicated value with independent measurement and check upstream availability.'],['Use the training controls or simulated maintenance job; follow approved site procedures in reality.'],null,f]);if(id!=='ups')L.push(['power',!I.r.power,0,'U','Unit power unavailable',['plant'],c.name,['Check upstream electrical supply.'],['Restore simulated supply after identifying the cause.']]);return L;};
   const controls=(I,m)=>[{label:'Controls',items:[mode(I),...c.fields.map(x=>field(I,...x)),...(c.extra?c.extra(I):[]),{t:'ro',label:'Power consumption',get:()=>num(I.r.kw,'kW')}]},{label:'Supplies',items:m==='site'?[{t:'hint',text:'Shared power, water or thermal supply is controlled on the connected campus.'}]:[seg(I,'localPower','Local electrical supply',[[true,'Available'],[false,'Lost']]),...(c.supplies||[]).map(x=>field(I,...x))]},{label:'Faults',items:Object.entries(c.faults).map(([k,n])=>sw(I,k,n)).concat({t:'btn',label:'Clear training faults',on:()=>repair(I)})}];
   const svg=()=>'<svg viewBox="0 0 840 410" role="img" aria-label="'+c.name+' process schematic"><text x="30" y="36" style="font-size:23px">'+c.name+'</text><text x="30" y="62" class="m">Live training process · connected supply and demand</text>'+c.stages.map((n,i)=>{const x=28+i*202;return '<rect x="'+x+'" y="110" width="178" height="125" rx="10" fill="var(--bg)" stroke="var(--ln)" stroke-width="2"/><circle id="lamp'+i+'" cx="'+(x+24)+'" cy="132" r="7" fill="var(--grn)"/><text x="'+(x+14)+'" y="169" style="font-size:14px">'+n+'</text><text id="val'+i+'" x="'+(x+14)+'" y="203" style="font-size:18px"></text>'+(i<3?'<path id="pipe'+i+'" d="M'+(x+178)+' 181 H'+(x+202)+'" stroke="var(--cob)" stroke-width="5" class="flow"/>':'')}).join('')+'<rect x="28" y="270" width="784" height="95" rx="10" fill="var(--zone)" stroke="var(--ln)"/><text x="48" y="301" class="m">Energy consumption · this session</text><text id="kwh" x="48" y="337" style="font-size:23px"></text><text id="st" x="780" y="337" text-anchor="end"></text><g class="hl"/></svg>';
   const draw=(I,q)=>{const r=I.r,stage={
 dx:[num(r.measured,'°C'),r.fan?'Running':'Off',num(r.capacity,'%'),num(r.cooling,'kW')],
 mvhr:[num(r.oa,'°C'),num(r.heat,'kW'),num(r.sat,'°C'),num(r.primary,'m³/s')],
 cleanroom:[num(r.flow,'m³/s'),num(r.filterDP,'Pa'),num(r.pressure,'Pa'),num(r.extract,'m³/s')],
 aircomp:[I.on?.[0]?'Running':'Standby',I.on?.[1]?'Running':'Standby',num(r.pressure,'bar(g)'),num(r.demand,'L/min')],
 ro:[num(r.feed,'L/min'),num(r.conductivity,'µS/cm'),num(r.level,'%'),num(r.delivered,'L/min')],
 ups:[r.utility?'Available':'Lost',num(r.charge,'%'),r.power?'Output on':'Output lost',num(r.output,'kW')],
 coldstore:[r.power?'Available':'Lost',num(r.cooling,'kW'),num(r.temperature,'°C'),num(r.sample,'°C')]
 }[id];c.stages.forEach((_,i)=>{q('val'+i).textContent=stage[i];q('lamp'+i).setAttribute('fill',I.r.power?'var(--grn)':'var(--red)');if(i<3)q('pipe'+i).style.opacity=I.r.power?1:.2;});q('kwh').textContent=num(I.energy,'kWh');q('st').textContent=I.mode.toUpperCase()+' · '+num(I.r.kw,'kW');};
   const gauges=I=>c.metrics.map(m=>[m[0],m[1],metric(I,m),clamp(((I.r[m[0]]??0)-m[3])/(m[4]-m[3]),0,1),0,m[1],c.desc]).concat([['energy','Energy',num(I.energy,'kWh'),0,0,'Session electricity','Integrated model power only.']]);
   const points=I=>[['DI Power available',I.r.power?'Yes':'No'],['DO Mode',I.mode],...c.metrics.map(m=>['AI '+m[1],metric(I,m)]),['AI Electrical demand',num(I.r.kw,'kW')],['AV Session energy',num(I.energy,'kWh')]];
   const fix=(I,key)=>{const a=alarms(I).find(a=>a[0]===key),k=a?.[10];return [SIM.FX.look('Inspect measured values and upstream supplies',()=>c.metrics.slice(0,3).map(m=>m[1]+': '+metric(I,m)).join(' · ')),...(k&&c.faults[k]?[SIM.FX.job('Simulate approved maintenance: '+c.faults[k], 'repair-'+k,120,I=>{I[k]=false;return 'Fault cleared; monitor recovery.'},I=>!I[k])]:[])];};
   const trends=c.metrics.slice(0,4).map((m,i)=>({lo:m[3],hi:m[4],fmt:v=>num(v,m[2]),series:[[m[1],['var(--cob)','var(--hot)','var(--grn)','#8a5cf6'][i],I=>I.r[m[0]]??0]]}));
   SIM.UNITS[id]={id,name:c.name,blurb:c.blurb,make,step,repair,clearHistory,view:{svg,draw,controls,gauges,points,alarms,explain:I=>[c.desc,'Mode: '+I.mode+'. Power: '+num(I.r.kw,'kW')+'. '+c.metrics.slice(0,3).map(m=>m[1]+': '+metric(I,m)).join(' · ')+'.'],tips:()=>({}),zones:{plant:'r25,105,790,140'},learn:'<p>'+c.desc+'</p><p>Exercise: inject one fault and inspect the resulting process values, alarms and trends. Restore the fault and observe recovery. Values are fictional training settings.</p>',trends,fix,ppm:I=>Object.entries(c.faults).map(([k,n])=>({n,bad:()=>!!I[k],fix:SIM.FX.job('Simulate maintenance: '+n,'ppm-'+k,120,I=>{I[k]=false;},I=>!I[k])}))}};
 });
 SIM.RESEARCH=tags;
})();
