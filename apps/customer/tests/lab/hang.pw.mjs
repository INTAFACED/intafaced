import { test as base, devices } from '@playwright/test';
import { appendFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { installTestWallet } from '../real-app/test-wallet.mjs';
const test = base.extend({ context: async ({ context }, use) => { context.on('request', (r) => r.postData()); await use(context); } });
test.use({ ...devices['iPhone 15'], viewport: { width: 393, height: 852 }, browserName: 'webkit', channel: '', launchOptions: {} });
const say = (s) => appendFileSync('/tmp/hang.log', s + '\n');
const race = (p, ms) => Promise.race([Promise.resolve(p).then((v) => v ?? 'ok', (e) => 'ERR ' + String(e.message).split('\n')[0]), new Promise((r) => setTimeout(r, ms, 'NOTHING'))]);
const wire = (w) => execSync(`ss -tnp 2>/dev/null | grep ':3210' | head -12 | awk '{print "LAB  ${w} " $1 " " $4 " " $5 " " $6}'`).toString().trim();
async function visit(context, page, which, id) {
  const t = Date.now(); const ev = [];
  page.on('request', (r) => ev.push(new URL(r.url()).pathname.slice(0, 30) + '+' + (Date.now() - t)));
  page.on('framenavigated', () => ev.push('COMMIT+' + (Date.now() - t))); page.on('crash', () => ev.push('CRASH'));
  const goto = (p) => p.goto('/login?redirect=%2Fverification', { timeout: 60_000 }).then(() => 'ok');
  const r = await race(goto(page), 15000);
  say(`N ${which} ${Date.now() - t}`);
  if (r === 'ok') return true;
  say(`LAB hang ${which} ${id} ${r} url=${page.url()} events=[${ev.join(' ')}]`); say(wire('wire'));
  say('LAB  evaluate ' + await race(page.evaluate(() => document.readyState + ' ' + location.href), 5000));
  const p2 = await race(context.newPage(), 5000);
  say('LAB  new page in the same context: ' + (typeof p2 === 'object' ? await race(goto(p2), 10000) : p2));
  say('LAB  same page asked again: ' + await race(goto(page), 10000));
  const c2 = await race(context.browser().newContext(), 5000); const p3 = typeof c2 === 'object' ? await race(c2.newPage(), 5000) : c2;
  say('LAB  new context: ' + (typeof p3 === 'object' ? await race(p3.goto('http://127.0.0.1:3210/login').then(() => 'ok'), 10000) : p3));
  say(execSync("ps -eo pid,ppid,etimes,stat,wchan:24,args | grep -iE 'webkit|minibrowser|WPE' | grep -v 'grep\\|node ' | cut -c1-140 | sed 's/^/LAB  ps /' | head -24").toString());
  return false;
}
// Three ways in turn on the same machine: as today, the page opened on a tiny file of the site before anything is put into it, and no wallet at all.
const WAYS = ['now', 'warm', 'bare'];
async function ready(page, way, which) {
  if (way !== 'warm') return;
  const t = Date.now();
  const r = await race(page.goto('/brand/mark-micro.svg', { timeout: 60_000 }).then(() => 'ok'), 15000);
  say(`N ${way} ${which}-ready ${Date.now() - t}`);
  if (r !== 'ok') { say(`LAB hang ${way} ${which}-ready ${r} url=${page.url()}`); say('LAB  again: ' + await race(page.goto('/brand/mark-micro.svg').then(() => 'ok'), 10000)); }
}
test('first pages', async ({ page, context, browser }, info) => {
  const way = WAYS[info.repeatEachIndex % 3];
  await ready(page, way, 'first');
  if (way !== 'bare') await installTestWallet(page, { chainId: 998 });
  if (!(await visit(context, page, way + ' first', info.repeatEachIndex))) return;
  const next = await context.newPage();
  await ready(next, way, 'second');
  if (way !== 'bare') {
    await next.exposeFunction('previousPersonShown', () => {});
    await next.addInitScript(() => { new MutationObserver(() => {}).observe(document, { childList: true, subtree: true, characterData: true }); });
    await installTestWallet(next, { chainId: 998 });
  }
  await visit(context, next, way + ' second', info.repeatEachIndex);
  await next.close();
  if (process.env.FRESH === '1') await browser.close();
});
