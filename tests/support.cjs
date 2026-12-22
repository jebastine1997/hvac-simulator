const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const ctx=vm.createContext({SIM:{}});vm.runInContext(fs.readFileSync(path.join(__dirname,'../support.js'),'utf8'),ctx);const S=ctx.SIM.SUPPORT;
assert.equal(S.effective({8:75,16:30},0).value,75);assert.equal(S.effective({16:30},0).value,30);assert.equal(S.effective({},0).value,0);assert.equal(S.effective({8:0,16:30},0).value,0);
assert.equal(S.scale(4,0,500),0);assert.equal(S.scale(20,0,500),500);assert.equal(S.scale(12,0,500),250);
assert.equal(S.readRegister(40001,'reference',false,.1).value,6.2);assert.equal(S.readRegister(4,'offset',true,.1).value,-2.5);assert.ok(S.readRegister(40020,'reference',false,.1).error);
for(const c of S.cases){assert.equal(c.evidence.length,4);assert.ok(S.score(c,new Set([0,1,2,3]),c.answer,c.action).passed);assert.ok(!S.score(c,new Set([0,1]),c.answer,c.action).passed);assert.ok(!S.score(c,new Set([0,1,2,3]),c.answer,0).passed);}
console.log('PASS 8 support incidents, 16-slot command arbitration, signal scaling, Modbus register addressing and signed decoding');
