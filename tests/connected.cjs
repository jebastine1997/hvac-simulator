const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),ctx=vm.createContext({console,document:{createElement(){return {setAttribute(){},style:{}}},body:{appendChild(){}},addEventListener(){}},setInterval(){},localStorage:{getItem(){return null}}});
for(const [,s] of fs.readFileSync(path.join(root,'index.html'),'utf8').matchAll(/<script src="([^"]+)"/g))if(s!=='app.js')vm.runInContext(fs.readFileSync(path.join(root,s),'utf8'),ctx,{filename:s});
const S=ctx.SIM;
const L=S.SHIFT,W=S.SITE.make(),raw=JSON.stringify(W);
console.log(S.SITE.IDS.length,L.routes.length,S.liveAlarms(S.SITE.def,W).map(a=>a[0]));
let errors=[];
for(const r of L.routes){
 const candidates=L.routes.filter(x=>L.lessons[x.id].title===L.lessons[r.id].title);
 const other=L.pick(r,true);assert.equal(L.lessons[other.id].title,L.lessons[r.id].title);
 if(candidates.some(x=>x.id!==r.id))assert.notEqual(other.id,r.id);
 else if(candidates.length>1)assert.notEqual(other.asset,r.asset);
}
for(const {id,asset} of L.routes){
 if(process.env.EXTRA&&id<22)continue;
 const w=JSON.parse(raw),s=L.start(id,w,asset),c=L.lessons[id];
 assert.equal(s.i,w.units[asset]);assert.ok(s.i.hist.length>0);
 if(id===24)assert.ok(['coldstore','coldstore2','coldstore3'].every(k=>!w.units[k].r.power));const fault=L.sample(s);const alarms=S.liveAlarms(S.SITE.def,w).map(a=>a[0]);const copy=JSON.parse(JSON.stringify(w));L.bind(copy);assert.equal(copy.ticket.i,copy.units[asset]);
 L.repair(s);for(let n=0;n<40&&s.stable<30;n++)L.advance(s,30);
 if(s.stable<30)errors.push([id,asset,L.sample(s)]);
 console.log(id,asset,'fault',fault.map(v=>v.toFixed(1)).join(' '),alarms.join(','),'stable',s.stable);
 assert.ok(s.rows.flat().every(Number.isFinite));
}
console.log('errors',errors);assert.equal(errors.length,0);
