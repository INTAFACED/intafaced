// The built app and nothing behind it: whoever is signed out needs no service for the recorded trade.
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
const root = process.argv[2],
  port = Number(process.argv[3] ?? 4173);
const answers = JSON.parse(readFileSync(new URL('./answers.json', import.meta.url), 'utf8'));
const same = (a, b) => {
  try {
    const { visitor: _, ...x } = JSON.parse(a || '{}');
    return JSON.stringify(x) === JSON.stringify(JSON.parse(b || '{}'));
  } catch {
    return false;
  }
};
const kinds = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};
// A bare page with one difference at a time: p pushes a step instead of loading a page, o shuts the overscroll, y only up and down, f fixes the body, t touch-action.
const bare = (k) =>
  `<!doctype html><meta name=viewport content="width=device-width"><style>html{${k.includes('o') ? 'overscroll-behavior:none;' : ''}${k.includes('y') ? 'overscroll-behavior:auto none;' : ''}${k.includes('t') ? 'touch-action:manipulation;' : ''}font:20px sans-serif}body{height:90vh;${k.includes('f') ? 'position:fixed;inset:0;margin:0;height:auto;' : ''}${k.includes('o') ? 'overscroll-behavior:none;' : ''}}</style><p id=s>first page</p>${k.includes('p') ? `<a href="#" onclick="history.pushState(1,'','/v2?${k}');s.textContent='second page';return false">on</a><script>onpopstate=()=>s.textContent='first page'</script>` : `<a href="/v2?${k}">on</a>`}`;
// What the page says of itself, each time it changes. `old`: the ruler tells nothing but the window's height and stands at 0, which is the measurement from before the repair.
const LOOK = (old) => `<script>${old ? `{const ruler=(e)=>e.tagName==='I'&&e.style.zIndex==='-1'&&e.style.visibility==='hidden',h=Object.getOwnPropertyDescriptor(HTMLElement.prototype,'offsetHeight'),b=Element.prototype.getBoundingClientRect;Object.defineProperty(HTMLElement.prototype,'offsetHeight',{configurable:true,get(){return ruler(this)?innerHeight:h.get.call(this)}});Element.prototype.getBoundingClientRect=function(){return ruler(this)?new DOMRect(0,0,innerWidth,innerHeight):b.call(this)}}` : ''}{let last='';const r=(e)=>{const x=e.getBoundingClientRect();return [x.left,x.top,x.right,x.bottom].map(Math.round).join(',')};setInterval(()=>{const v=visualViewport,a=document.activeElement,s=[...document.querySelectorAll('.sh.on')].at(-1),x=['${old ? 'OLD' : 'NOW'}','inner '+innerWidth+'x'+innerHeight,'seen '+Math.round(v.width)+'x'+Math.round(v.height)+'+'+Math.round(v.offsetTop),'scrollY '+Math.round(scrollY),a&&a.matches('input')?'field '+a.getAttribute('aria-label')+' ['+r(a)+'] says '+a.value:'no field',s?'sheet '+s.dataset.page+' ['+r(s)+']':'no sheet'].join(' | ');if(x!==last){last=x;navigator.sendBeacon('/said',x)}},250)}</script>`;
const serve = (open) =>
  createServer((req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    if (/^\/(api|ws)\b/.test(path)) {
      let body = '';
      req
        .on('data', (d) => (body += d))
        .on('end', () => {
          const it = answers.find((x) => x.path === path && (!path.endsWith('replay.run') || same(body, x.body)));
          if (!it) console.log('nobody answers', path, body.slice(0, 160));
          res.writeHead(it ? it.status : 503, { 'content-type': it?.type ?? 'application/json' }).end(it?.text ?? '{}');
        });
      return;
    }
    if (!extname(path)) console.log('asked for', path);
    if (path === '/button')
      return void res
        .writeHead(200, { 'content-type': 'text/html' })
        .end(
          `<!doctype html><meta name=viewport content="width=device-width"><p id=s>pressed 0</p><script>for(const k of ['pointerdown','pointerup','pointercancel','click'])addEventListener(k,e=>navigator.sendBeacon('/touched?B+'+k+'+'+Math.round(performance.now())),true)</script><button style="width:300px;height:60px;font-size:18px;-webkit-user-select:none;-webkit-touch-callout:none" onclick="s.textContent='pressed '+(++n)">Press</button><script>n=0</script>`,
        );
    if (path === '/v')
      return void res.writeHead(200, { 'content-type': 'text/html' }).end(bare(new URL(req.url, 'http://x').search.slice(1)));
    if (path === '/v2')
      return void res
        .writeHead(200, { 'content-type': 'text/html' })
        .end(bare(new URL(req.url, 'http://x').search.slice(1)).replace('first page', 'second page'));
    if (path === '/plain' || path === '/plain2')
      return void res
        .writeHead(200, { 'content-type': 'text/html' })
        .end(
          `<meta name=viewport content="width=device-width"><body style="height:90vh;font:20px sans-serif"><p>${path === '/plain' ? 'first page' : 'second page'}</p><a href=/plain2>on</a>`,
        );
    if (path === '/said') {
      let body = '';
      return void req.on('data', (d) => (body += d)).on('end', () => (console.log('SAID', body), res.writeHead(204).end()));
    }
    if (path === '/touched') {
      console.log('touched', Date.now() % 1e6, new URL(req.url, 'http://x').search.slice(1));
      return void res.writeHead(204).end();
    }
    let file = join(root, path);
    if (!existsSync(file) || statSync(file).isDirectory()) {
      if (extname(path)) return void res.writeHead(404).end();
      file = join(root, 'index.html');
    }
    res.writeHead(200, { 'content-type': kinds[extname(file)] ?? 'application/octet-stream' });
    // Every touch that reaches the page is written down, so a lost one can be told from an unanswered one.
    if (file.endsWith('index.html'))
      return void res.end(
        readFileSync(file, 'utf8').replace(
          '</head>',
          `${LOOK(open)}<script>for(const k of ['pointerdown','pointerup','pointercancel','click','popstate'])addEventListener(k,e=>navigator.sendBeacon('/touched?A+'+k+'+'+Math.round(performance.now())+'+'+Math.round(e.clientX||0)+','+Math.round(e.clientY||0)+'+'+encodeURIComponent((e.target.closest?.('button')?.innerText||'').split('\\n')[0])),true)</script></head>`,
        ),
      );
    createReadStream(file).pipe(res);
  });
serve(false).listen(port, '127.0.0.1', () => console.log('serving', root, port));
serve(true).listen(port + 1, '127.0.0.1');
