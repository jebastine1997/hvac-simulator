const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),ctx=vm.createContext({console,document:{createElement(){return {setAttribute(){},style:{}}},body:{appendChild(){}},addEventListener(){}},setInterval(){},localStorage:{getItem(){return null}}});
for(const [,s] of fs.readFileSync(path.join(root,'index.html'),'utf8').matchAll(/<script src="([^"]+)"/g))if(s!=='app.js')vm.runInContext(fs.readFileSync(path.join(root,s),'utf8'),ctx,{filename:s});
const S=ctx.SIM;
const L=S.SHIFT;
const baseCampus=JSON.stringify(S.SITE.make());
for(const [id,c] of L.lessons.entries()){
 const s=L.start(id,JSON.parse(baseCampus));const fault=L.sample(s);L.repair(s);L.advance(s,600);
 console.log(c.title, fault.map(x=>x.toFixed(2)).join(' '),'stable',s.stable,L.sample(s).map(x=>x.toFixed(2)).join(' '));
 assert.ok(s.rows.flat().every(Number.isFinite));assert.ok(s.stable>=30);
}
