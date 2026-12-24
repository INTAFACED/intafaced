// node walk.mjs <udid> <out> <flow,flow>: real fingers on Mobile Safari in Apple's simulator, with directions from the page itself. Scratch, never merged.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
const [, , id, out, which] = process.argv,
  small = process.env.TYPE?.includes('SE'),
  [W, H] = small ? [375, 667] : [393, 852],
  U = 'http://127.0.0.1:3210',
  W8 = (ms) => new Promise((f) => setTimeout(f, ms)),
  t0 = Date.now(),
  say = (x) => (console.log(`[${((Date.now() - t0) / 1000).toFixed(0)} s] ${x}`), appendFileSync(`${out}/page.log`, `-- ${x}\n`)),
  axe = (...a) => {
    const b = Date.now(),
      r = spawnSync(process.env.AXE, [...a.map(String), '--udid', id], { encoding: 'utf8', timeout: 40000 });
    say(`${a[0]} took ${((Date.now() - b) / 1000).toFixed(1)} s`);
    if (r.status !== 0) say(`AXE ${a.join(' ')} -> ${r.status} ${(r.stderr || r.stdout || '').slice(0, 200)}`);
  },
  pic = (n) => {
    spawnSync('xcrun', ['simctl', 'io', id, 'screenshot', `${out}/${n}.png`], { timeout: 30000 });
    say(`picture ${n}`);
  },
  go = async (path) => {
    execFileSync('xcrun', ['simctl', 'openurl', id, U + path], { timeout: 60000 });
    say(`open ${path}`);
    await W8(8000);
  },
  ask = async (what) => (await fetch(`${U}/__at?find=${encodeURIComponent(what)}`)).json(),
  at = async (what) => {
    let r = await ask(what);
    for (let i = 0; i < 4 && !r.gone; i++) {
      const again = await ask(what);
      if (again.x === r.x && again.y === r.y) break;
      r = again;
    }
    if (r.gone) say(`NOT REACHABLE ${what}`);
    return r;
  },
  tap = async (what, wait = 1800) => {
    const p = await at(what);
    if (p.gone) return false;
    axe('tap', '-x', p.x, '-y', p.y);
    await W8(wait);
    return true;
  },
  type = async (t) => {
    axe('type', t);
    await W8(1000);
  },
  hold = async (what, s, name) => {
    const p = await at(what);
    if (p.gone) return;
    axe('touch', '-x', p.x, '-y', p.y, '--down');
    await W8(s * 1000);
    if (name) pic(name);
    axe('touch', '-x', p.x, '-y', p.y, '--up');
    await W8(700);
  },
  swipe = async (x1, y1, x2, y2, d = 0.25) => {
    axe('swipe', '--start-x', Math.round(x1 * W), '--start-y', Math.round(y1 * H), '--end-x', Math.round(x2 * W), '--end-y', Math.round(y2 * H), '--duration', d);
    await W8(1500);
  };
const flows = {
  trade: async () => {
    await go('/home');
    await tap('Markets$', 2000);
    await tap('Bitcoin', 3000);
    pic('2a-coin');
    await tap('Long$', 2500);
    pic('2b-long');
    await tap('Stop, a price', 2200);
    pic('2c-stop-touched');
    await type('57000');
    pic('2d-stop-typed');
    await tap('Target, a price', 1800);
    pic('2e-target-touched');
    await type('66000');
    await tap('(Worth|Size|Amount|Loss)', 1800);
    pic('2f-amount-touched');
    await type('200');
    pic('2g-amount-typed');
    await tap('Long Bitcoin', 1800);
    pic('2h-keyboard-gone');
    await hold('(Review|Long Bitcoin|Allow)', 1.2, '2i-held');
    pic('2j-after-the-hold');
    await swipe(0.005, 0.45, 0.85, 0.45, 0.35);
    pic('2k-swiped-from-the-edge');
  },
  close: async () => {
    await go('/coin/BTC');
    await tap('Futures$', 1200);
    pic('6b-futures');
    await tap('Close$', 2500);
    pic('6c-review');
    await hold('.hold', 0.9, '6d-held');
    await W8(2500);
    pic('6e-after');
  },
  search: async () => {
    await go('/home');
    pic('1a-home');
    await tap('Hide my amounts', 1200);
    pic('1b-eye');
    await tap('Hide my amounts', 1200);
    await swipe(0.5, 0.6, 0.5, 0.25);
    pic('1c-scrolled');
    await swipe(0.5, 0.35, 0.5, 0.75);
    await tap('Search or say', 2200);
    pic('1d-search');
    await type('long btc 200 stop 2%');
    pic('1e-typed');
    await tap('Clear$', 1200);
    pic('1f-cleared');
  },
  send: async () => {
    await go('/money');
    await tap('Send$', 2500);
    pic('3b-send');
    await tap('To$', 2000);
    pic('3c-to');
    await type('0x88df2bc15512b5e15a61c45ac6efcc13c84e5af2');
    pic('3d-to-typed');
    await tap('Amount', 2000);
    pic('3e-amount');
    await type('4.27');
    pic('3f-amount-typed');
    await swipe(0.5, 0.3, 0.5, 0.12);
    pic('3g-pushed-with-keyboard');
  },
  door: async () => {
    await go('/login?redirect=/home');
    pic('4a-door');
    await tap('Email, phone or handle', 2200);
    pic('4b-keyboard');
    await type('somebody');
    pic('4c-typed');
    await tap('Password$', 2000);
    pic('4d-password');
    await type('abc');
    await tap('Sign in$', 2000);
    pic('4e-after');
  },
  link: async () => {
    await go('/home#take=i1~BTC-PERP~long~60000~57000~66000');
    pic('5a-link');
    await tap('Loss at the stop', 2000);
    pic('5b-amount');
    await type('25');
    pic('5c-typed');
    axe('button', 'home');
    await W8(3000);
    pic('5d-away');
    execFileSync('xcrun', ['simctl', 'launch', id, 'com.apple.mobilesafari']);
    await W8(3500);
    pic('5e-back-again');
    await go('/coin/BTC');
    await hold('.f-chart', 1, '5f-held-on-the-chart');
    await hold('Buy$', 1.2, '5g-held-on-a-button');
    pic('5h-after-the-hold');
  },
};
for (const f of which.split(',')) {
  say(`== ${f}`);
  try {
    await flows[f]();
  } catch (e) {
    say(`BROKE ${f}: ${String(e).slice(0, 300)}`);
    pic(`${f}-broke`);
  }
}
