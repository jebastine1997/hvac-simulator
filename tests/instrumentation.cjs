const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),ctx=vm.createContext({console,document:{createElement(){return {setAttribute(){},style:{}}},body:{appendChild(){}},addEventListener(){}},setInterval(){},localStorage:{getItem(){return null}}});
for(const [,s] of fs.readFileSync(path.join(root,'index.html'),'utf8').matchAll(/<script src="([^"]+)"/g))if(s!=='app.js')vm.runInContext(fs.readFileSync(path.join(root,s),'utf8'),ctx,{filename:s});
const S=ctx.SIM;
let count=0,linked=0;
for(const [id,list] of Object.entries(S.INSTRUMENTS)){
 const D=S.UNITS[id],I=D.make();for(const s of list){assert.ok(Number.isFinite(s.get(I)),id+' '+s.key+' has invalid actual value');count++;if(s.control)linked++;}
 assert.ok(D.view.points(I).length>=list.length);
}
console.log('PASS '+count+' live field inputs, '+linked+' control linked');
const D=S.UNITS.ahu,I=D.make();
function run(D,I,sec){for(let j=0;j<sec*10;j++){D.step(I,.1);if(j%10===0)S.liveAlarms(D,I);}}
const initial=I.r.T4;
S.sensorFault(I,'ahu','sat','bias',5);run(D,I,300);
assert.ok(Math.abs(I.r.SATm-I.r.T4-5)<1e-8);
assert.ok(I.r.T4<initial-2, 'SAT bias must drive real supply colder');
console.log('PASS AHU SAT calibration bias drives actual temperature',initial,I.r.T4);
const prior=I.r.SATm;S.sensorFault(I,'ahu','sat','frozen');run(D,I,20);assert.equal(I.r.SATm,prior);
S.sensorFault(I,'ahu','sat','open');run(D,I,5);assert.ok(S.liveAlarms(D,I).some(a=>a[0]==='io-sat'));assert.equal(I.r.SATm,prior);
S.sensorFault(I,'ahu','sat','healthy',0);run(D,I,300);assert.ok(!S.liveAlarms(D,I).some(a=>a[0]==='io-sat'));assert.equal(I.r.SATm,I.r.T4);
console.log('PASS frozen, open circuit, last-good fallback, restored');
const O=S.UNITS.office,J=O.make();S.sensorFault(J,'office','zone-0','bias',4);run(O,J,20);assert.ok(J.Z[0].cd>0);assert.ok(Math.abs(J.ioSensors['zone-0'].value-J.Z[0].T-4)<.1);
const A=S.UNITS.aircomp,K=A.make();S.sensorFault(K,'aircomp','receiver','bias',2);run(A,K,120);assert.ok(K.r.pressure<7);assert.ok(Math.abs(K.r.measured-K.r.pressure-2)<.1);console.log('PASS office room control and compressor pressure response');
