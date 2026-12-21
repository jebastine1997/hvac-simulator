const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const ctx=vm.createContext({console,document:{createElement(){return {setAttribute(){},style:{}}},body:{appendChild(){}},addEventListener(){}},setInterval(){},localStorage:{getItem(){return null}}});
const scripts=[...fs.readFileSync(path.join(root,'index.html'),'utf8').matchAll(/<script src="([^"]+)"/g)].map(m=>m[1]).filter(s=>s!=='app.js');
for(const script of scripts)vm.runInContext(fs.readFileSync(path.join(root,script),'utf8'),ctx,{filename:script});
const S=ctx.SIM;
let count=0;
for(const [id,D] of Object.entries(S.UNITS)){
 const snapshot=JSON.stringify(D.make());let names=[];
 for(const f of S.faultList(D,JSON.parse(snapshot),'solo')){
  const I=JSON.parse(snapshot),fault=S.faultList(D,I,'solo').find(x=>x.name===f.name);
  if(fault.it.act?.())continue;
  try{fault.it.on();for(let n=0;n<600;n++){D.step(I,.1,null);S.tickJobs(I);if(n%10===0)S.liveAlarms(D,I);}D.view.points(I);D.view.gauges(I);D.repair(I);for(let n=0;n<100;n++)D.step(I,.1,null);for(const [k,v] of Object.entries(I.r))if(typeof v==='number')assert.ok(Number.isFinite(v),id+' '+k);count++;names.push(f.name);}catch(e){throw Error(id+' / '+f.name+': '+e.stack)}
 }
 console.log('PASS',id,names.length,'fault paths');
}
console.log('PASS',count,'fault injection/recovery paths (60 simulated seconds each; not all alarms expected within this window)');
