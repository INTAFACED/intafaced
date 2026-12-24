// node again.mjs <recorded.json.gz>: the recorded page again, on the same ports, with what Mobile Safari tells about itself written to out/page.log. Scratch, never merged.
import { createServer } from 'node:http';
import { appendFileSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { WebSocketServer } from 'ws';

const all = JSON.parse(gunzipSync(readFileSync(process.argv[2])).toString('utf8')),
  main = new URL(all.origin),
  start = Date.now(),
  keys = Object.keys(all.http),
  misses = new Set();
let asked = null,
  told = null,
  id = 0;
const owner = keys.map((k) => k.match(/owner=(0x[0-9a-f]{40})/)?.[1]).find(Boolean);
/** A wallet that shows whose it is and signs nothing. */
const holds = `const w={request:async({method:m})=>{if(/accounts$/i.test(m))return['${owner}'];if(m==='eth_chainId')return'0x14a34';if(m==='net_version')return'84532';if(m==='eth_getBalance')return'0x8ac7230489e80000';if(m==='eth_call')return'0x'+'0'.repeat(56)+'05f5e100';if(m==='wallet_switchEthereumChain')return null;throw Object.assign(new Error('It signs nothing.'),{code:4001})},on(){},removeListener(){}};const tell=()=>dispatchEvent(new CustomEvent('eip6963:announceProvider',{detail:Object.freeze({info:{uuid:'7e570000-0000-4000-8000-000000000001',name:'TEST Wallet',rdns:'test.intafaced.wallet',icon:'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E'},provider:w})}));addEventListener('eip6963:requestProvider',tell);window.ethereum=w;tell();`;
const page = `<script>(()=>{${holds}const by=${all.t0 + 20000}-Date.now(),D=Date,N=D.now.bind(D);class S extends D{constructor(...a){a.length?super(...a):super(N()+by)}static now(){return N()+by}}window.Date=S;
try{const l=${all.local.replace(/</g, '\\u003c')};for(const k in l)if(localStorage.getItem(k)===null)localStorage.setItem(k,l[k])}catch{}
{const g=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(k,...a){return /webgl/.test(k)?null:g.call(this,k,...a)};const add=()=>{if(!document.head)return setTimeout(add,0);const s=document.createElement('style');s.textContent='*,*::before,*::after{-webkit-backdrop-filter:none!important;backdrop-filter:none!important}.ph .sh{background:#0b0f0e!important}';document.head.append(s)};add()}
let last='';const r=(e)=>{const b=e.getBoundingClientRect();return [b.left,b.top,b.right,b.bottom].map(Math.round).join(',')};
const say=(x)=>{try{navigator.sendBeacon('/__say',innerWidth+' '+x)}catch{}};window.__say=say;
addEventListener('error',(e)=>say('ERROR '+e.message));addEventListener('unhandledrejection',(e)=>say('REJECTED '+String(e.reason).slice(0,200)));addEventListener('pageshow',(e)=>say('pageshow kept='+e.persisted));
setInterval(()=>{const v=visualViewport,a=document.activeElement,s=[...document.querySelectorAll('.sh.on')].at(-1),hold=s&&s.querySelector('.hold,.go,.f-go button');
const x=[location.pathname+location.hash.slice(0,8),'inner '+innerWidth+'x'+innerHeight,'seen '+Math.round(v.width)+'x'+Math.round(v.height)+'+'+Math.round(v.offsetTop)+' scale '+v.scale.toFixed(2),'scrollY '+Math.round(scrollY)+' pageTop '+Math.round(v.pageTop)+' root '+document.documentElement.clientHeight+' page '+(p=>p?p.offsetHeight+'@'+Math.round(p.getBoundingClientRect().top):'none')(document.querySelector('.ph')),
'pushed '+[...document.querySelectorAll('.ph,.ph .scene,.ph .sh,.ph .sh-in')].filter((e)=>e.scrollTop||e.scrollLeft).map((e)=>e.className+':'+e.scrollLeft+','+e.scrollTop).join(';'),
a&&a.matches('input,textarea')?'field '+(a.getAttribute('aria-label')||a.name||'')+' ['+r(a)+'] says '+a.value+' picked '+a.selectionStart+'-'+a.selectionEnd:'no field',
s?'sheet '+(s.dataset.page||'')+' ['+r(s)+'] '+(hold?'button '+hold.innerText.slice(0,24)+' ['+r(hold)+']':''):'no sheet',getSelection().toString()?'SELECTED '+getSelection().toString().slice(0,30):'',matchMedia('(display-mode: standalone)').matches?'standalone':''].join(' | ');
if(x!==last){last=x;say(x)}},200);
const T0=screen.height-innerHeight-98,G=()=>{const e=document.querySelector('.ph');return e&&e.getBoundingClientRect().top<-1};const nm=(e)=>e?((e.closest('button,a,input,label,[role=button]')||e).getAttribute('aria-label')||(e.closest('button,a,label,[role=button]')||e).innerText||e.tagName).replace(/\\s+/g,' ').slice(0,40):'nothing';
for(const t of ['touchstart','touchend','touchcancel','click','contextmenu','selectstart','gesturestart'])document.addEventListener(t,(e)=>{const p=e.changedTouches?e.changedTouches[0]:e;say(t+' '+Math.round(p.clientX||0)+','+Math.round(p.clientY||0)+' on '+nm(e.target)+(e.defaultPrevented?' stopped':''))},true);
let n=0,far=0,was=performance.now();const beat=(t)=>{n++;far=Math.max(far,t-was);was=t;requestAnimationFrame(beat)};requestAnimationFrame(beat);setInterval(()=>{say('pace '+(n/6).toFixed(1)+' pictures a second, longest wait '+Math.round(far)+' ms');n=0;far=0},6000);
const find=(w)=>{const re=new RegExp('^(?:'+w+')','i'),v=visualViewport,top=T0;for(const e of [...document.querySelectorAll('input,textarea,button,a,[role=button],b,p,small,strong,h1,h2,span,.f-chart,canvas')].reverse()){const t=(e.getAttribute('aria-label')||e.placeholder||e.innerText||'').trim();if(!re.test(t)&&!(w[0]==='.'&&e.matches(w)))continue;const b=e.getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2;const seen=y-v.offsetTop+(G()?Math.min(scrollY,v.offsetTop):0);if(!b.width||seen<0||seen>v.height||x<0||x>innerWidth)continue;const h=document.elementFromPoint(x,y);if(!h||!(e.contains(h)||h.contains(e)||h.closest('label')?.contains(e)))continue;return{x:Math.round(x),y:Math.round(seen+Math.max(top,0))}}return null};
setInterval(async()=>{try{const q=await(await fetch('/__ask')).json();if(q.find)await fetch('/__told',{method:'POST',body:JSON.stringify({id:q.id,at:find(q.find)})})}catch{}},300)})()</script>`;
const html = Object.entries(all.http).find(([k, v]) => k.startsWith(`GET ${main.port}/`) && /html/.test(v.type) && v.status === 200)?.[1];
const answer = (port, q, body) => {
  // Whoever opened the door is signed in nowhere, until he opens Home.
  if (all.door && /out=1/.test(q.headers.cookie ?? '')) {
    const k = `${q.method} ${port}${q.url}`,
      x = all.door[body ? `${k} ${body.slice(0, 2000)}` : k] ?? all.door[k];
    if (x || q.url.startsWith('/api/')) return x ?? { status: 401, type: 'application/json', text: '{}' };
  }
  const u = new URL(q.url, 'http://x'),
    k = `${q.method} ${port}${u.pathname}${u.search}`,
    bare = `${q.method} ${port}${u.pathname}`;
  return (
    all.http[body ? `${k} ${body.slice(0, 2000)}` : k] ??
    all.http[k] ??
    all.http[keys.findLast((x) => x === bare || x.startsWith(`${bare}?`) || x.startsWith(`${bare} `))]
  );
};
const ports = new Set([...keys.map((k) => k.match(/^\w+ (\d+)/)?.[1]), ...all.ws.map((w) => new URL(w.url).port)].filter(Boolean));
for (const port of ports) {
  const s = createServer(async (q, a) => {
    let body = '';
    for await (const c of q) body += c;
    if (q.url === '/__ask')
      return a.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(asked ?? {}));
    if (q.url === '/__told') {
      const t = JSON.parse(body);
      if (t.at && asked?.id === t.id) ((told = t), (asked = null));
      return a.writeHead(204).end();
    }
    if (q.url.startsWith('/__wait')) {
      await new Promise((f) => setTimeout(f, Number(new URL(q.url, 'http://x').searchParams.get('ms') ?? 1000)));
      return a.writeHead(200).end('{}');
    }
    // Where something stands on the glass, as the page itself says it.
    if (q.url.startsWith('/__at')) {
      const mine = ++id,
        w = new URL(q.url, 'http://x').searchParams.get('find');
      asked = { id: mine, find: w };
      for (let i = 0; i < 120 && told?.id !== mine; i++) await new Promise((f) => setTimeout(f, 200));
      const at = told?.id === mine ? told.at : { x: 1, y: 1, gone: true };
      appendFileSync('out/page.log', `${((Date.now() - start) / 1000).toFixed(1)} -- tap ${w}: ${JSON.stringify(at)}\n`);
      return a.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(at));
    }
    if (q.url === '/__say') {
      appendFileSync('out/page.log', `${((Date.now() - start) / 1000).toFixed(1)} ${body}\n`);
      return a.writeHead(204).end();
    }
    const cors = q.headers.origin
      ? {
          'access-control-allow-origin': q.headers.origin,
          'access-control-allow-credentials': 'true',
          'access-control-allow-headers': q.headers['access-control-request-headers'] ?? '*',
          'access-control-allow-methods': '*',
        }
      : {};
    if (q.method === 'OPTIONS') return a.writeHead(204, cors).end();
    const opens = port === main.port && q.method === 'GET' && /text\/html/.test(q.headers.accept ?? ''),
      r = opens ? html : answer(port, q, body);
    if (!r) {
      const m = `${q.method} ${port}${q.url.slice(0, 140)}`;
      if (!misses.has(m)) (misses.add(m), appendFileSync('out/misses.log', `${m}\n`));
      return a.writeHead(404, cors).end('{}');
    }
    const b =
      r.text === undefined
        ? Buffer.from(r.b64, 'base64')
        : opens
          ? r.text.replace(/<meta[^>]*content-security-policy[^>]*>/i, '').replace(/<head>/i, `<head>${page}`)
          : r.text;
    if (opens) a.setHeader('set-cookie', `out=${/^\/login/.test(q.url) ? 1 : 0}; path=/`);
    a.writeHead(r.status === 206 ? 200 : r.status, {
      'content-type': r.type || 'application/octet-stream',
      'cache-control': 'no-store',
      ...cors,
    }).end(b);
  });
  new WebSocketServer({ server: s }).on('connection', (w, q) => {
    const same = all.ws.filter(
        (x) => new URL(x.url).port === port && new URL(x.url).pathname === new URL(q.url, 'http://x').pathname && x.frames.length,
      ),
      ins = same.flatMap((x) => x.frames.filter((f) => f[1] === 'in'));
    if (!ins.length) return;
    let begun = false;
    const run = () => {
      if (begun) return;
      begun = true;
      let i = 0;
      const first = ins[0]?.[0] ?? 0,
        t = setInterval(() => {
          if (w.readyState !== 1) return clearInterval(t);
          for (let n = 0; n < 40 && i < ins.length && (ins[i][0] - first < 4000 || ins[i][0] - first - 4000 < Date.now() - since); n++)
            w.send(ins[i++][2]);
          if (i >= ins.length) i = Math.max(0, ins.length - 60);
        }, 120),
        since = Date.now();
    };
    w.on('message', run);
    setTimeout(run, 1500);
  });
  s.on('error', (e) => console.log(port, e.message)).listen(Number((port === main.port && process.env.LISTEN) || port), '127.0.0.1');
}
console.log('open', `${all.origin}/home`, 'on', [...ports].join(' '), keys.length, 'answers');
