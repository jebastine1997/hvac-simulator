const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const ctx=vm.createContext({console,document:{createElement(){return {setAttribute(){},style:{}}},body:{appendChild(){}},addEventListener(){}},setInterval(){},localStorage:{getItem(){return null}}});
const scripts=[...fs.readFileSync(path.join(root,'index.html'),'utf8').matchAll(/<script src="([^"]+)"/g)].map(m=>m[1]).filter(s=>s!=='app.js');
for(const script of scripts)vm.runInContext(fs.readFileSync(path.join(root,script),'utf8'),ctx,{filename:script});
const S=ctx.SIM;
function finite(o,p=''){if(typeof o==='number')assert.ok(Number.isFinite(o),p+' is '+o);else if(o&&typeof o==='object')for(const [k,v] of Object.entries(o))if(!['hist','log','snap'].includes(k))finite(v,p+'.'+k);}
function loop(I,D,seconds,ext=null){for(let n=0;n<seconds*10;n++){D.step(I,.1,ext);if(n%10===0)S.liveAlarms(D,I);}finite(I);}
function isAlarm(D,I,k){return S.liveAlarms(D,I).some(a=>a[0]===k);}
function near(a,b,eps=1e-7){assert.ok(Math.abs(a-b)<eps,a+' != '+b);}
near(S.orificePressure(.065,.02),15);near(S.orificePressure(-.065,.02),-15);
near(S.receiverStep(8,.04,.02,2,10),8.1);
near(S.integrateKwh(0,10,360),1);
near(S.hx(0,1,1,30,10),0);
assert.ok(S.hx(4,3,2,60,20)<=80);
console.log('PASS physical helper identities');
for(const [id,D] of Object.entries(S.UNITS)){
 const I=D.make();loop(I,D,600);const a=S.liveAlarms(D,I);console.log('BASE',id,a.map(a=>a[0]).join(',')||'normal');
 assert.equal(a.length,0,id+' unexpected normal alarm');
}
const clean=S.UNITS.cleanroom,I=clean.make();I.door=true;loop(I,clean,40);assert.ok(isAlarm(clean,I,'pressure'));I.door=false;loop(I,clean,60);assert.ok(!isAlarm(clean,I,'pressure'));
const cmp=S.UNITS.aircomp,J=cmp.make();J.tripA=J.tripB=true;loop(J,cmp,300);assert.ok(isAlarm(cmp,J,'low'));assert.ok(J.r.pressure<5.5);
const ro=S.UNITS.ro,R=ro.make();R.membrane=true;loop(R,ro,30);assert.ok(isAlarm(ro,R,'quality'));assert.equal(R.r.product,0);
const ups=S.UNITS.ups,U=ups.make();const e=U.energyStored;loop(U,ups,120,{power:false});assert.ok(U.r.power&&U.energyStored<e);
const cold=S.UNITS.coldstore,C=cold.make();const t=C.T;loop(C,cold,600,{power:false,ambient:22});assert.ok(C.T>t);assert.ok(isAlarm(cold,C,'power'));
const ahu=S.UNITS.ahu,H=ahu.make();H.acts.fa.man=1;H.acts.fa.manV=100;loop(H,ahu,60,{power:false,fire:true,Tout:5,RHout:50,occ:1,qsp:2,steamOK:false,lthw:{T:60,flow:0,flowR:0},chw:{T:6,flow:0}});assert.equal(H.fan.en,0);assert.ok(H.acts.fa.pos<.01);
console.log('PASS targeted fault and hard-interlock tests');
const fake={view:{alarms:i=>[['test',i.alarm,10,'H','Test alarm',[],'',[],[]]]}},A=S.base({alarm:true});S.liveAlarms(fake,A);A.t=9;assert.equal(S.liveAlarms(fake,A).length,0);A.t=10;assert.equal(S.liveAlarms(fake,A).length,1);S.ackAlarm(A,'test');assert.equal(A.alarmState.test.ack,true);S.shelfAlarm(A,'test');assert.equal(A.alarmState.test.until,310);A.alarm=false;S.liveAlarms(fake,A);assert.equal(A.alarmState.test,undefined);assert.equal(A.alarmHistory[0].kind,'Returned to normal');
console.log('PASS alarm lifecycle');
const W=S.SITE.make();loop(W,S.SITE.def===undefined?null:{step:S.SITE.step,view:S.SITE.def.view},600);console.log('SITE baseline',S.liveAlarms(S.SITE.def,W).map(a=>a[4]));assert.equal(S.liveAlarms(S.SITE.def,W).length,0);
for(const [id,name,desc,apply] of S.SITE.SCN){apply(W);for(let n=0;n<12000;n++){S.SITE.step(W,.1);if(n%10===0)S.liveAlarms(S.SITE.def,W);}finite(W);let a=S.liveAlarms(S.SITE.def,W);console.log('SCENARIO',id,a.length,'alarms');if(id==='normal')assert.equal(a.length,0);if(id==='clean')assert.ok(a.some(x=>x[0]==='cleanroom:pressure'));if(id==='ro')assert.ok(a.some(x=>x[0]==='ro:quality'));if(id==='cold')assert.ok(a.some(x=>x[0]==='ups:out'));}
console.log('PASS',Object.keys(S.UNITS).length,'unit baselines;',S.SITE.IDS.length,'connected instances;',S.SITE.SCN.length,'scenarios');
