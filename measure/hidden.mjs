// Whether a tab that really is out of sight can still draw its picture: Chrome itself, no emulation, two tabs in one window.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
const [bin, ...more] = process.argv.slice(2);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hid-'));
const page = `<!doctype html><title>a</title><body><p>hello</p><canvas id=c width=600 height=300></canvas><script>
window.log=[];const t0=performance.now();const say=(x)=>log.push([Math.round(performance.now()-t0),document.visibilityState,x]);
const c=document.getElementById('c').getContext('2d');c.fillStyle='red';c.fillRect(0,0,600,300);say('start');
async function shot(){const t=performance.now();
 const blob=await new Promise(g=>document.getElementById('c').toBlob(g));say('canvas '+Math.round(performance.now()-t));
 const i=new Image();i.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><foreignObject width="1200" height="800"><div xmlns="http://www.w3.org/1999/xhtml" style="color:red">'+'word '.repeat(3000)+'</div></foreignObject></svg>');
 await i.decode();say('decoded '+Math.round(performance.now()-t));
 const o=new OffscreenCanvas(1200,800);o.getContext('2d').drawImage(i,0,0);const b=await o.convertToBlob({type:'image/webp',quality:1});say('packed '+b.size+' '+Math.round(performance.now()-t));
 await (await caches.open('x')).put('/y',new Response(b));say('kept '+Math.round(performance.now()-t));}
document.addEventListener('visibilitychange',()=>{say('change');if(document.visibilityState==='hidden')shot().catch(e=>say('no '+e))});
</script>`;
const server = http.createServer((_, res) => (console.log('asked'), res).setHeader('content-type', 'text/html').end(page)).listen(0, '127.0.0.1'); await new Promise((r) => server.once('listening', r));
const at = `http://127.0.0.1:${server.address().port}/`;
const chrome = spawn(bin, ['--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--window-size=1300,900', ...more, at], { stdio: ['ignore', 'ignore', 'pipe'] });
const ws = await new Promise((r) => { let all = ''; chrome.stderr.on('data', (d) => { all += d; const m = /ws:\/\/[^\s]+/.exec(all); if (m) r(m[0]); }); });
const socket = new WebSocket(ws); await new Promise((r) => (socket.onopen = r));
let id = 0; const waits = new Map(); socket.onmessage = (m) => { const d = JSON.parse(m.data); waits.get(d.id)?.(d.result ?? d.error); };
const ask = (method, params = {}, sessionId) => new Promise((r) => { waits.set(++id, r); socket.send(JSON.stringify({ id, method, params, sessionId })); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await sleep(4000);
const first = (await ask('Target.getTargets')).targetInfos.find((x) => x.type === 'page' && x.url === at);
for (let n = 0; n < 40; n++) { const all = (await ask('Target.getTargets')).targetInfos; if (all.some((x) => x.title === 'a')) break; await sleep(500); }
await ask('Target.createTarget', { url: 'about:blank' });
await sleep(25000);
const { sessionId } = await ask('Target.attachToTarget', { targetId: first.targetId, flatten: true });
const said = await ask('Runtime.evaluate', { expression: 'JSON.stringify([document.visibilityState, log])', returnByValue: true }, sessionId);
console.log(said.result?.value ?? JSON.stringify(said));
chrome.kill(); server.close(); await sleep(500); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
process.exit(0);
