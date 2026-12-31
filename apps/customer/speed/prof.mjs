// inclusive and self time per function under the press handler
import fs from 'node:fs';
const n=Number(process.argv[2]),files=process.argv.slice(3),inc=new Map,self=new Map;
for(const f of files){const p=JSON.parse(fs.readFileSync(f)),by=new Map(p.nodes.map(x=>[x.id,x])),par=new Map;for(const x of p.nodes)for(const c of x.children??[])par.set(c,x.id);
const name=x=>`${x.callFrame.functionName||'(anon)'} ${x.callFrame.url.split('/').at(-1).replace(/-[\w-]{8}\.js/,'')}:${x.callFrame.lineNumber+1}`;
p.samples.forEach((id,i)=>{const d=(p.timeDeltas[i+1]??0)/1000/files.length;const path=[];for(let c=id;c;c=par.get(c))path.push(name(by.get(c)));if(!path.some(x=>/^go desk-way|^go .*:/.test(x)))return;self.set(path[0],(self.get(path[0])??0)+d);for(const q of new Set(path))inc.set(q,(inc.get(q)??0)+d);});}
const top=(m,t)=>{console.log('--',t);[...m].sort((a,b)=>b[1]-a[1]).slice(0,n).forEach(([k,v])=>console.log(v.toFixed(1).padStart(7),k));};
top(inc,'inclusive');top(self,'self');
