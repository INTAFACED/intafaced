// Records the screen with the feedback button's own script in real Chrome and Brave on Windows, sends it, and plays back what arrived.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pause as wait } from '../launch/stack.mjs';

const { chromium } = createRequire(path.join(process.env.RUNNER_TEMP, 'pw', 'package.json'))('playwright-core');
const PAGE = fs.readFileSync('tooling/beta/beta-tell-page.js');
fs.mkdirSync('out', { recursive: true });
let bad = 0;
const whole = (file) =>
  spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; [System.Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${file}')`,
    ],
    { stdio: 'inherit' },
  );
for (const [name, exe] of [
  ['chrome', null],
  ['brave', process.env.WINDOWS_BRAVE],
]) {
  const parts = new Map(),
    calls = [];
  let sent = null;
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'),
      chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    if (u.pathname === '/tell.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(PAGE);
    if (u.pathname === '/film') return res.writeHead(200, { 'content-type': 'video/webm' }).end(film());
    if (u.pathname.startsWith('/__beta/tell')) {
      const what = u.pathname.slice(12);
      if (req.method === 'POST') calls.push(`${what} ${u.searchParams.get('name') ?? ''} ${u.searchParams.get('n') ?? ''} ${body.length}`);
      if (what === '/part') {
        const k = u.searchParams.get('name');
        parts.set(k, parts.get(k) ?? new Map());
        parts.get(k).set(Number(u.searchParams.get('n') ?? 0), body);
      }
      if (what === '/send') sent = JSON.parse(body);
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ me: 'ann', letters: [] }));
    }
    res
      .writeHead(200, { 'content-type': 'text/html', 'permissions-policy': 'camera=(self), microphone=(self), display-capture=(self)' })
      .end(
        '<!doctype html><meta charset=utf-8><title>desk</title><body style="background:#0b0f0e;color:#fff;font:20px sans-serif"><button data-tell>Feedback</button><button id="stop" style="position:fixed;top:400px;left:400px">Stop loss price</button><h1 id="n">0</h1><script>let i=0;setInterval(()=>n.textContent=++i,50)</script><script src="/tell.js"></script>',
      );
  });
  const film = () => Buffer.concat([...[...parts].find(([k]) => k.startsWith('video-'))[1]].sort((a, b) => a[0] - b[0]).map(([, b]) => b));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch({
    ...(exe ? { executablePath: exe } : { channel: 'chrome' }),
    headless: false,
    args: ['--auto-accept-this-tab-capture', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--start-maximized'],
  });
  try {
    const ctx = await browser.newContext({ viewport: null, permissions: ['microphone'] });
    const page = await ctx.newPage(),
      errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    await wait(1500);
    const say = () =>
      page.evaluate(() => {
        const r = document.getElementById('beta-tell')?.shadowRoot;
        return r
          ? [...r.querySelectorAll('button,label,.long,p,em')]
              .filter((x) => x.getClientRects().length)
              .map((x) => (x.getAttribute('aria-label') || x.textContent).trim())
              .filter(Boolean)
          : 'closed root';
      });
    await page.keyboard.press('Alt+KeyT');
    await wait(1200);
    const ver = browser.version();
    console.log(name, ver, 'Alt+T opened:', JSON.stringify(await say()));
    await page.screenshot({ path: `out/${name}-open.png` });
    const rec = page.locator('#beta-tell [data-do=film]');
    await rec.click({ timeout: 8000 });
    await wait(3000);
    whole(`${process.cwd()}/out/${name}-whole-screen.png`);
    console.log(name, 'pressed record:', JSON.stringify(await say()));
    await page.locator('#stop').click({ timeout: 8000 });
    await wait(17000);
    console.log(
      name,
      'while recording:',
      JSON.stringify(await say()),
      'pieces so far',
      calls.filter((c) => c.startsWith('/part video')).length,
    );
    await page.screenshot({ path: `out/${name}-recording.png` });
    await page.locator('#beta-tell [data-do=cut]').click({ timeout: 8000 });
    await wait(2500);
    await page.screenshot({ path: `out/${name}-ended.png` });
    console.log(name, 'ended:', JSON.stringify(await say()));
    await page.keyboard.type('hello from Windows');
    await page.keyboard.press('Enter');
    for (let i = 0; i < 40 && !sent; i++) await wait(500);
    console.log(name, 'sent:', Boolean(sent), JSON.stringify(sent)?.slice(0, 900));
    fs.writeFileSync(`out/${name}.webm`, film());
    const look = await ctx.newPage();
    await look.goto(url);
    const played = await look.evaluate(async () => {
      const v = document.createElement('video');
      v.muted = true;
      v.src = '/film';
      document.body.append(v);
      await new Promise((r, n) => ((v.onloadeddata = r), (v.onerror = () => n(new Error(v.error?.message)))));
      v.playbackRate = 4;
      await v.play();
      await new Promise((r) => {
        v.onended = r;
        setTimeout(r, 15000);
      });
      const c = document.createElement('canvas');
      c.width = v.videoWidth;
      c.height = v.videoHeight;
      const g = c.getContext('2d');
      g.drawImage(v, 0, 0);
      return {
        w: v.videoWidth,
        h: v.videoHeight,
        seconds: v.currentTime,
        frames: v.getVideoPlaybackQuality().totalVideoFrames,
        sound: v.webkitAudioDecodedByteCount,
        png: c.toDataURL(),
      };
    });
    fs.writeFileSync(`out/${name}-frame.png`, Buffer.from(played.png.split(',')[1], 'base64'));
    delete played.png;
    console.log(name, 'played back:', JSON.stringify(played), 'bytes', film().length, 'errors', JSON.stringify(errors));
    if (!sent || played.seconds < 15 || !played.sound) bad++;
  } catch (e) {
    bad++;
    console.log(name, 'FAILED', e.message, calls.slice(-5));
  }
  await browser.close();
  server.close();
}
process.exit(bad ? 1 : 0);
