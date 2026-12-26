// Temporary: a browser over a copy of partner desks with its practice exchange, one at a time.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(process.env.ROOT ?? new URL('../package.json', import.meta.url))('@playwright/test');
export const BASE = process.env.BASE ?? 'http://127.0.0.1:4733';
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
process.on('exit', () => (process.exitCode ||= failed ? 1 : 0));
export async function open(size, label, { seat, hash, ...more } = {}) {
  mkdirSync('shots', { recursive: true });
  const phone = size === 'phone',
    b = await chromium.launch({ args: ['--disable-gpu'] }),
    ctx = await b.newContext({
      viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
      permissions: ['clipboard-read', 'clipboard-write'],
      ...more,
    }),
    p = await ctx.newPage(),
    net = [],
    errs = [],
    t0 = Date.now();
  let n = 0;
  p.setDefaultTimeout(12_000);
  p.on('pageerror', (e) => errs.push('page: ' + e.message));
  p.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/v1') && r.method() !== 'GET') net.push(`${r.method()} ${u.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id')}`);
  });
  const say = (...a) => console.log(`[${label}-${size}] ${((Date.now() - t0) / 1000).toFixed(0)}s`, ...a);
  const w = {
    b, ctx, p, net, errs, phone, say,
    btn: (t) => p.getByRole('button', { name: t, exact: typeof t === 'string' }).filter({ visible: true }).first(),
    has: (t) => p.getByText(t).filter({ visible: true }).first().isVisible().catch(() => false),
    main: () => (phone ? p.locator('.dock .main-do') : p.locator('.steps .main-do').first()),
    mainSays: () => w.main().innerText({ timeout: 700 }).catch(() => ''),
    text: async (sel = 'body') => (await p.locator(sel).filter({ visible: true }).first().innerText({ timeout: 4000 }).catch(() => '')).replace(/\s*\n\s*/g, ' / '),
    shot: async (s) => { const f = `shots/${label}-${size}-${String(++n).padStart(2, '0')}-${s}.png`; await p.screenshot({ path: f }); return f; },
    ok: (what, is, seen = '') => { if (!is) failed++; say(is ? 'PASS' : 'FAIL', what, is ? '' : String(seen).slice(0, 700)); return is; },
    until: async (what, f, s = 20) => { const t = Date.now(); while (Date.now() - t < s * 1000) { const g = await f().catch(() => false); if (g) return g; await wait(150); } throw new Error('never came: ' + what); },
    sheet: async (yes = true) => { const s = p.locator(yes ? '.sheet .main-do' : '.sheet .acts .press'); if (!(await s.isVisible().catch(() => false))) return false; await s.click(); await wait(250); return true; },
    async lead(name) {
      await p.getByLabel('Name of your group').fill(name);
      await w.btn('Make the link').click();
      await w.until('the group', async () => { await w.sheet(); return (await w.text('.hero h1')).includes(name.trim().slice(0, 6)); });
    },
    async buyReady() {
      await w.until('the press that buys', async () => { await w.sheet(); const l = await w.mainSays(); if (/^Buy \d/.test(l)) return true; if (/Join|Make the/.test(l) && (await w.main().isEnabled())) await w.main().click(); return false; }, 40);
    },
    async bought() { return p.locator('.yours .item').count(); },
    async end() { w.ok('no error in the page', errs.length === 0, errs.join(' | ')); say('calls', net.join(', ')); await b.close(); },
  };
  await p.goto(`${BASE}/${hash ?? ''}`);
  if (process.env.DOOR) await (await import(process.env.DOOR)).default(p, BASE, seat);
  await p.locator('.live').first().waitFor();
  return w;
}
export async function walk(size, label, run, more) {
  const w = await open(size, label, more);
  try { await run(w); } catch (e) { w.ok('the walk', false, `${e.stack ?? e}\nSTANDS THERE: ${(await w.text()).slice(0, 900)}`); await w.shot('error').catch(() => 0); }
  await w.end();
}
