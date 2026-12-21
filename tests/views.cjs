const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const ctx=vm.createContext({console,document:{createElement(){return {setAttribute(){},style:{}}},body:{appendChild(){}},addEventListener(){}},setInterval(){},localStorage:{getItem(){return null}}});
const scripts=[...fs.readFileSync(path.join(root,'index.html'),'utf8').matchAll(/<script src="([^"]+)"/g)].map(m=>m[1]).filter(s=>s!=='app.js');
for(const script of scripts)vm.runInContext(fs.readFileSync(path.join(root,script),'utf8'),ctx,{filename:script});
const S=ctx.SIM;
const fakeNode=()=>({style:{},textContent:'',innerHTML:'',setAttribute(){},getAttribute(){return '0'},querySelector(){return fakeNode()},querySelectorAll(){return Array.from({length:12},fakeNode)},firstChild:{textContent:'',setAttribute(){},style:{}},ownerSVGElement:{querySelectorAll(){return Array.from({length:20},fakeNode)}}});
function check(D,I,label,mode){
 const v=D.view,svg=v.svg(I),nodes=new Map([...svg.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],fakeNode()]));
 const q=id=>nodes.get(id)||null;
 try{v.draw(I,q);}catch(e){throw Error(label+' draw: '+e.stack)}
 for(const method of ['gauges','points','alarms','explain','tips'])assert.ok(v[method](I)!=null,label+' '+method);
 const walk=xs=>xs.forEach(x=>{if(x.get)x.get();if(x.act)x.act();if(x.status)x.status();if(x.dis)x.dis();if(x.items)walk(x.items)});
 walk(v.controls(I,mode).flatMap(t=>t.items));S.sample(D,I);
 console.log('PASS view',label,mode);
}
for(const [id,D] of Object.entries(S.UNITS))check(D,D.make(),id,'solo');
const W=S.SITE.make();check(S.SITE.def,W,'site','site');
for(const id of S.SITE.IDS)check(S.SITE.defOf(id),W.units[id],id,'site');
for(const [id,D] of Object.entries(S.DEV)){check(D,W.units.office,id,'site');check(D,S.UNITS.office.make(),id,'solo');}
console.log('PASS all unit, campus, and device view definitions');
