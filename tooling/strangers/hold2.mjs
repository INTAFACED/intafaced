// What stays on the real screen between two pages of different sites? Green: the page before. Dark: ours, empty. White: ours, drawn after 900 ms.
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(process.env.PW ?? path.join(process.cwd(), 'package.json'))(
  process.env.PW ? '@playwright/test' : 'playwright-core',
);

// hold2: film green, our empty page dark (#080909), blank browser white, desk BLUE. `ready` = when the files are here, `drawn` = when the desk is drawn after that.
const H = `<script>document.documentElement.style.cssText='display:none';window.go=()=>{document.documentElement.style.cssText=''}</script>`;
const MOD = `<script>const s=document.createElement('script');s.type='module';s.async=true;s.setAttribute('blocking','render');s.src='/slow.js?ms=READY';document.head.append(s)</script>`;
const CSS = `<link rel=stylesheet href="/slow.css?ms=READY">`;
const DARK = `<meta name=color-scheme content=dark>`;
const LINK = `<script>{const l=document.createElement('link');l.id='h';l.rel='stylesheet';l.setAttribute('blocking','render');l.href='/slow.css?ms=3000';document.head.append(l);window.go=()=>l.remove();setTimeout(()=>l.remove(),3000)}</script>`;
const HEADS = { link: LINK, cs: DARK, csmod: DARK + MOD, csdisplay: DARK + H, plain: '', display: H, mod: MOD, css: CSS };
const srv = http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  if (/favicon/.test(q.url)) {
    r.statusCode = 404;
    return r.end();
  }
  if (u.pathname.startsWith('/slow'))
    return void setTimeout(() => {
      r.setHeader('content-type', u.pathname.endsWith('css') ? 'text/css' : 'text/javascript');
      r.end(u.pathname.endsWith('css') ? 'a{}' : 'window.here=1');
    }, +u.searchParams.get('ms'));
  r.setHeader('content-type', 'text/html');
  if (q.headers.host.startsWith('film'))
    return r.end(
      `<!doctype html><style>html,body{margin:0;height:100%;background:#0a0}</style><script>addEventListener('click',()=>location.href='http://app.test:${srv.address().port}/?k='+location.hash.slice(1))</script>`,
    );
  r.end(
    `<!doctype html><html><head><title>a</title><style>html,body{margin:0;height:100%;background:#080909}</style>${(HEADS[u.searchParams.get('k').split(',')[0]] ?? '').replace('READY', u.searchParams.get('k').split(',')[1])}</head><body><div id=root></div><script>setTimeout(()=>{root.innerHTML='<div style="position:fixed;inset:0;background:#00c">desk stands</div>';window.go?.()},${+u.searchParams.get('k').split(',')[1] + +u.searchParams.get('k').split(',')[2]})</script></body></html>`,
  );
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const port = srv.address().port,
  disp = ':' + (100 + (process.pid % 90));
const nix = process.platform === 'linux',
  x = !nix ? null : spawn('Xvfb', [disp, '-screen', '0', '800x600x24'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1500));
const b = await chromium.launch({
  headless: false,
  ...(process.env.PW ? {} : { channel: 'chrome' }),
  env: { ...process.env, DISPLAY: disp },
  args: [`--host-resolver-rules=MAP * 127.0.0.1`, '--window-size=800,600', '--window-position=0,0', '--no-first-run'],
});
console.log(b.version());
for (const k of process.argv.slice(2)) {
  const ctx = await b.newContext({ viewport: null }),
    p = await ctx.newPage();
  await p.goto(`http://film.test:${port}/#${k}`);
  await p.waitForTimeout(700);
  const raw = path.join(os.tmpdir(), `hold2-${process.pid}.gray`);
  const f = spawn('ffmpeg', [
    '-y',
    '-loglevel',
    'error',
    ...(nix
      ? ['-f', 'x11grab', '-framerate', '50', '-video_size', '40x40', '-i', `${disp}+400,400`]
      : process.platform === 'darwin'
        ? ['-f', 'avfoundation', '-framerate', '30', '-i', `${process.env.SCREEN ?? 'Capture screen 0'}:none`]
        : ['-f', 'gdigrab', '-framerate', '50', '-offset_x', '400', '-offset_y', '400', '-video_size', '40x40', '-i', 'desktop']),
    '-t',
    '5',
    '-vf',
    process.platform === 'darwin' ? 'fps=50,crop=40:40:400:400,scale=1:1' : 'scale=1:1',
    '-pix_fmt',
    'rgb24',
    '-f',
    'rawvideo',
    raw,
  ]);
  await p.waitForTimeout(900);
  const t = Date.now();
  await p.mouse.click(300, 300);
  await new Promise((r) => f.on('close', r));
  const d = fs.readFileSync(raw),
    runs = [];
  for (let i = 0; i < d.length; i += 3) {
    const c =
      d[i + 1] > 100 && d[i] < 80
        ? 'film'
        : d[i] > 200
          ? 'WHITE'
          : d[i + 2] > 150
            ? 'desk'
            : d[i] < 40
              ? 'dark'
              : `${d[i]},${d[i + 1]},${d[i + 2]}`;
    if (i < 6) continue;
    if (runs.at(-1)?.[0] === c) runs.at(-1)[1] += 20;
    else runs.push([c, 20]);
  }
  console.log(k, runs.map(([c, n]) => `${c} ${n}ms`).join(' > '));
  await ctx.close();
}
await b.close();
x?.kill();
process.exit(0);
