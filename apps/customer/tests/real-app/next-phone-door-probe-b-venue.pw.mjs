// World: book, restart
// A measurement for #21446, never to be merged: does the sign-in page stand still, or does the browser lose the walk's question?
import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
import { test, expect, devices } from './journey.mjs';
import { nextVenue } from './next-venue.mjs';

const phone = { ...devices['iPhone 15'], viewport: { width: 393, height: 852 } };
test.use({ ...phone, browserName: 'webkit', channel: '', launchOptions: {} });
nextVenue('door-probe-b');

test('the way to the password answers each time b', async ({ playwright }) => {
  test.setTimeout(420_000);
  const until = Date.now() + 240_000;
  const slow = [];
  const took = [];
  let n = 0;
  for (; Date.now() < until && slow.length < 3; n++) {
    const busy = Array.from({ length: (n % 3) * cpus().length }, () => spawn(process.execPath, ['-e', 'for(;;);']));
    const browser = await playwright.webkit.launch();
    try {
      const page = await (await browser.newContext({ ...phone, baseURL: 'http://127.0.0.1:3210' })).newPage();
      const said = [];
      page.on('pageerror', (e) => said.push('page error ' + e.message));
      page.on('crash', () => said.push('crash'));
      await page.addInitScript(() => {
        const beat = (window.__beat = { timer: [], frame: [], t: performance.now(), f: performance.now(), frames: 0 });
        setInterval(() => {
          const now = performance.now();
          if (now - beat.t > 400) beat.timer.push([Math.round(beat.t), Math.round(now - beat.t)]);
          beat.t = now;
        }, 50);
        const frame = () => {
          const now = performance.now();
          if (now - beat.f > 400) beat.frame.push([Math.round(beat.f), Math.round(now - beat.f)]);
          beat.f = now;
          beat.frames++;
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      });
      await page.goto('/login?redirect=%2Fverification');
      const began = Date.now();
      const error = await page
        .getByRole('button', { name: 'Password', exact: true })
        .click({ timeout: 30_000 })
        .then(
          () => null,
          (e) => e.message,
        );
      const ms = Date.now() - began;
      took.push(ms);
      if (error || ms > 8_000) {
        const beat = await page.evaluate(() => ({ ...window.__beat, now: performance.now() })).catch((e) => e.message);
        slow.push(n);
        console.log(`SLOW try ${n}, busy ${busy.length}, ${ms} ms\n${error}\n${JSON.stringify(beat)}\n${said.join('\n')}`);
      }
    } finally {
      for (const p of busy) p.kill('SIGKILL');
      await browser.close();
    }
  }
  took.sort((a, b) => a - b);
  console.log(`TRIED ${n}, SLOW ${slow.length}, middle ${took[took.length >> 1]} ms, longest ${took.slice(-3).join(' ')} ms`);
  expect(slow).toEqual([]);
});
