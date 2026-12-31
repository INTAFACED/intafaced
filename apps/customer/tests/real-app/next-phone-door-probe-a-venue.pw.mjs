// World: book, restart
// A measurement for #21446, never to be merged: does the sign-in page stand still, or does the browser lose the walk's question?
import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
import { test, expect, devices } from './journey.mjs';
import { nextVenue } from './next-venue.mjs';

const phone = { ...devices['iPhone 15'], viewport: { width: 393, height: 852 } };
delete phone.defaultBrowserType;
test.use({ ...phone, browserName: 'webkit', channel: '', launchOptions: {} });
nextVenue('door-probe-a');
const FRESH = false;

/** One step with its own limit and name, so that a step that never comes back says which it was. */
const within = (what, ms, act) => test.step(what, act, { timeout: ms });
const beats = () => {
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
};

test('the way to the password answers each time a', async ({ browser: shared }) => {
  test.setTimeout(400_000);
  const until = Date.now() + 200_000;
  const bad = [];
  const took = [];
  let n = 0;
  for (; Date.now() < until && bad.length < 3; n++) {
    const busy = Array.from({ length: (n % 3) * cpus().length }, () => spawn(process.execPath, ['-e', 'for(;;);']));
    let browser = null;
    let context = null;
    let page = null;
    const said = [];
    const began = Date.now();
    try {
      browser = FRESH ? await within('launch', 30_000, () => shared.browserType().launch({ headless: true })) : shared;
      context = await within('context', 20_000, () => browser.newContext({ ...phone, baseURL: 'http://127.0.0.1:3210' }));
      page = await within('page', 20_000, () => context.newPage());
      page.on('pageerror', (e) => said.push('page error ' + e.message));
      page.on('crash', () => said.push('crash'));
      await within('script', 20_000, () => page.addInitScript(beats));
      await within('goto', 45_000, () => page.goto('/login?redirect=%2Fverification', { timeout: 40_000 }));
      const pressed = Date.now();
      await within('click', 35_000, () => page.getByRole('button', { name: 'Password', exact: true }).click({ timeout: 30_000 }));
      took.push(Date.now() - pressed);
      if (took.at(-1) > 8_000) throw new Error('slow click ' + took.at(-1));
    } catch (e) {
      bad.push(n);
      const beat = await within('beats', 10_000, async () => page?.evaluate(() => ({ ...window.__beat, now: performance.now() }))).catch(
        (x) => x.message,
      );
      console.log(`BAD try ${n}, busy ${busy.length}, after ${Date.now() - began} ms: ${e.message}\nBEATS ${JSON.stringify(beat)}\nSAID ${said.join(' | ')}`);
    } finally {
      for (const p of busy) p.kill('SIGKILL');
      await within('close', 20_000, async () => (FRESH ? browser?.close() : context?.close())).catch((e) => console.log(`CLOSE try ${n}: ${e.message}`));
    }
    if (n % 10 === 0) console.log(`at try ${n}, ${Date.now() - began} ms`);
  }
  took.sort((a, b) => a - b);
  console.log(`TRIED ${n}, BAD ${bad.length}, middle ${took[took.length >> 1]} ms, longest ${took.slice(-3).join(' ')} ms`);
  expect(bad).toEqual([]);
});
