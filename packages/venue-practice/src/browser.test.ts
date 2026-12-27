import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { VenueIntent } from '@intafaced/venue-contracts';
import { BrowserStore } from './browser-store.js';
import { a, BTC, exit, key, market, order, person, send, signed, world, type Person, type World } from './practice.testkit.js';

const HERE = dirname(fileURLToPath(import.meta.url));
/** Every file that is loaded with this one. A type is none: nothing of it is left when it runs. */
function loadedWith(file: string, seen = new Map<string, readonly string[]>()): Map<string, readonly string[]> {
  if (seen.has(file)) return seen;
  const from = [...readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s(?!type\s)(?:[^;]*?\sfrom\s)?'([^']+)';/gm)].map(
    ([, name]) => name!,
  );
  seen.set(file, from);
  for (const name of from) {
    if (name.startsWith('.')) loadedWith(join(dirname(file), name.replace(/\.js$/, '.ts')), seen);
    else if (name.startsWith('@intafaced/')) {
      const built = createRequire(file).resolve(name);
      loadedWith(built.replace('/dist/', '/src/').replace(/\.js$/, '.ts'), seen);
    }
  }
  return seen;
}

// Catches: the desk of whoever isn't signed in stays without its account, because a part that only runs on a server came along.
it('loads nothing that only runs on a server', () => {
  const all = loadedWith(join(HERE, 'browser.ts'));
  expect([...all.keys()].some((file) => file.endsWith('/venue.ts'))).toBe(true);
  expect([...all].flatMap(([file, from]) => from.filter((name) => name.startsWith('node:')).map((name) => `${file}: ${name}`))).toEqual([]);
  // The search itself finds one where there is one.
  expect([...loadedWith(join(HERE, 'store.ts')).values()].flat()).toContain('node:sqlite');
});

/** The same run for the same seed, so a failure can be played again. */
function dice(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { chance: (of: number) => next() < of, up: (to: number) => Math.floor(next() * to) };
}
const HOUR = 3_600_000;
const plain = (value: unknown): string =>
  JSON.stringify(value, (_, one) => (typeof one === 'bigint' ? `${one}` : one instanceof Map ? [...one] : one)).replace(
    /"[0-9a-f]{8}([-:]\d)/g,
    '"epoch$1',
  );
/** Everything the account says of itself. */
async function told({ venue }: World, { account }: Person): Promise<string> {
  const all = new Date(0);
  return plain([
    await venue.accountSummary(account),
    await venue.balances(account),
    await venue.positions(account),
    await venue.openOrders(account),
    await venue.fills(account, all),
    await venue.fundingPayments(account, all),
    await venue.orderHistory(account, { limit: 100 }),
    await venue.accountHistory(account, 'all'),
    await venue.liquidations(account, all),
    await venue.leverage(account, BTC),
  ]);
}

// Catches: an account in a browser that says another cent, another stop or another order than the same account on our own service, also after a reload.
describe('one browser keeps an account as our service does', () => {
  it.each([1, 2, 3, 4])('through every order, price, hour and reload of run %i', async (seed) => {
    const [file, browser, ann, roll] = [world(), world({ browser: true }), person(`browser ${seed}`), dice(seed)];
    const both = [file, browser] as const;
    let mark = 100_000;
    const go = () => both.forEach((w) => w.live('BTC', { bid: `${mark}`, ask: `${mark + 1}` }));
    const ids: string[] = [];
    go();
    let taken = 0;
    for (let step = 0; step < 60; step += 1) {
      const buys = roll.chance(0.5);
      const [side, back] = buys ? (['buy', 'sell'] as const) : (['sell', 'buy'] as const);
      const amount = `0.0${1 + roll.up(9)}`;
      const at = (by: number) => `${mark + (buys ? by : -by)}`;
      const what = roll.up(8);
      const name = key('browser');
      const intent: VenueIntent | null =
        what === 0 || what === 1
          ? {
              kind: 'place_orders',
              actionKey: name,
              orders: [
                { ...market(side, { amount, price: at(900) }), clientOrderKey: name },
                { ...exit('stop_loss', back, { amount, at: at(-1_500) }), clientOrderKey: `${name}:stop`, parentClientOrderKey: name },
              ],
            }
          : what === 2
            ? { ...order(side, { amount, price: at(-400) }), clientOrderKey: name }
            : what === 3
              ? { ...market(side, { amount, price: at(900), reduceOnly: true }), clientOrderKey: name }
              : what === 4 && ids.length > 0
                ? { kind: 'cancel_order', symbol: BTC, clientOrderKey: ids[roll.up(ids.length)]! }
                : null;
      if (intent) {
        const answers = [];
        for (const w of both) answers.push(plain(await send(w, ann, intent).catch((e: Error) => e.message)));
        expect(answers[1]).toBe(answers[0]);
        if (answers[0]!.includes('"accepted":true')) taken += 1;
        ids.push(name);
      } else {
        mark += (roll.up(9) - 4) * 300;
        if (roll.chance(0.2)) for (const w of both) w.now += HOUR;
        go();
        for (const w of both) w.venue.tick();
      }
      if (roll.chance(0.15)) {
        both.forEach((w) => w.restart());
        go();
      }
      expect(await told(browser, ann)).toBe(await told(file, ann));
    }
    expect(taken).toBeGreaterThan(10);
  });
});

// Catches: the same press taken twice, also by a page that was loaded again in between.
it('takes a signed order once, before and after a reload', async () => {
  const [w, ann] = [world({ browser: true }), person('browser twice')];
  w.live('BTC', { bid: '100000', ask: '100001' });
  const { prepared, signature } = await signed(w, ann, market('buy', { amount: '0.01', price: '101000' }));
  expect(await w.venue.submit(prepared, signature)).toMatchObject({ accepted: true });
  expect(await w.venue.submit(prepared, signature)).toEqual({ definite: false, reason: 'already_submitted' });
  w.restart();
  w.live('BTC', { bid: '100000', ask: '100001' });
  expect(await w.venue.submit(prepared, signature)).toEqual({ definite: false, reason: 'already_submitted' });
  expect((await w.venue.positions(ann.account)).value.map((p) => p.size)).toEqual([a('0.01')]);
});

// Catches: an account that somebody changed by hand, or that broke, opened as if it were whole.
it('opens no account whose entries and money differ, and writes nothing over it', async () => {
  let text: string | null = null;
  const keeps = { read: () => text, write: (next: string) => void (text = next) };
  const [w, ann] = [world({ browser: true }), person('browser broken')];
  w.live('BTC', { bid: '100000', ask: '100001' });
  const state = new BrowserStore(keeps).open(ann.account.owner.toLowerCase(), new Date(w.now));
  expect(state.no).toBe(1);
  const broken: string = text!.replaceAll('"booked":{"$n":"0"}', '"booked":{"$n":"1"}');
  expect(broken).not.toBe(text);
  text = broken;
  expect(() => new BrowserStore(keeps)).toThrow(/does not add up/);
  expect(text).toBe(broken);
});
