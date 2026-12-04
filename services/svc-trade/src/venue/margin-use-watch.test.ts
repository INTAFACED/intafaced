import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { compare, formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { type UserVenueAccount, type VenueIntent } from '@intafaced/venue-contracts';
import { TEST_VENUE_MARKETS, TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { marginUseOf } from './desk-snapshot.js';
import { InMemoryMarginUseStore } from './margin-use-store.js';
import {
  MARGIN_USE_LEVELS_UNSET,
  MarginUseLevelsUnsetError,
  MarginUseWatch,
  marginUseLevels,
  type MarginUseWarning,
} from './margin-use-watch.js';

// The margin-use warning on by default: every account a person's own wallet signed for on the TEST venue is
// watched, cross and isolated alike, with nothing turned on; crossing an owner-set level sends one warning per crossing
// to the in-app inbox, and Home's work list carries it while the account is past the level. Every figure is TEST, read
// from the TEST venue simulator itself.

const a = parseAmount;
const PERSON = '11111111-1111-4111-8111-1111111111d1';
const OTHER = '11111111-1111-4111-8111-1111111111d2';
const LEVELS = marginUseLevels('80,90');

function wallet(name: string) {
  const key = privateKeyToAccount(keccak256(toHex(`intafaced TEST margin use ${name}`)));
  const owner = key.address.toLowerCase();
  return {
    owner,
    async run(sim: TestVenueSimulator, account: UserVenueAccount, intent: VenueIntent) {
      const prepared = await sim.prepare(account, { role: 'owner', address: owner }, intent);
      const t = prepared.typedData as TestVenueTypedData;
      const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      return sim.submit(prepared, { digest: prepared.digest, signature, signedBy: owner });
    },
  };
}

const order = (symbol: string, side: 'buy' | 'sell', amount: string, price: string, key: string): VenueIntent => ({
  kind: 'place_order',
  symbol,
  side,
  type: 'limit',
  amount: a(amount),
  price: a(price),
  timeInForce: key.startsWith('maker') ? 'GTC' : 'IOC',
  reduceOnly: false,
  clientOrderKey: key,
  builderFee: null,
});

async function world(levels: readonly Amount[] | null = LEVELS) {
  let now = Date.UTC(2026, 11, 2, 6, 0, 0);
  const sim = new TestVenueSimulator({ clock: () => new Date((now += 1000)), markets: TEST_VENUE_MARKETS, chainId: 84532 });
  const maker = wallet('maker');
  const makerAccount: UserVenueAccount = { venueId: sim.venue.id, owner: maker.owner, subAccount: null };
  sim.deposit(makerAccount, 'USDC', a('1000000'), 'chain:margin-use:maker');

  /** A person with TEST 1000 USDC and a long of 50 at 100 on `symbol`, at 20x, in the market's margin mode. */
  const person = async (name: string, symbol: string, marginMode: 'cross' | 'isolated') => {
    const who = wallet(name);
    const account: UserVenueAccount = { venueId: sim.venue.id, owner: who.owner, subAccount: null };
    sim.deposit(account, 'USDC', a('1000'), `chain:margin-use:${name}`);
    const leverage: VenueIntent = { kind: 'update_leverage', symbol, leverageBps: 200_000, marginMode };
    await maker.run(sim, makerAccount, leverage);
    await who.run(sim, account, leverage);
    sim.setMark(symbol, a('100'));
    expect(await maker.run(sim, makerAccount, order(symbol, 'sell', '50', '100', `maker:${name}:ask`))).toMatchObject({ accepted: true });
    expect(await who.run(sim, account, order(symbol, 'buy', '50', '100', `order:${name}:open`))).toMatchObject({ accepted: true });
    const position = async () => (await sim.positions(account)).value.find((p) => p.symbol === symbol) ?? null;
    expect(await position()).toMatchObject({ marginMode });
    /** The account's margin use as the venue reports it: used margin over equity, in percent (the desk's own reading). */
    const use = async () => {
      const s = (await sim.accountSummary(account)).value;
      return marginUseOf(s.usedMargin, s.equity);
    };
    /** Moves the mark down until the venue's margin use is at or past `level`, with the position still open. */
    const pushPast = async (level: string) => {
      for (let p = 100; p > 1; p -= 0.25) {
        sim.setMark(symbol, a(p.toFixed(2)));
        const u = await use();
        if (u !== null && compare(a(u), a(level)) >= 0) {
          expect(await position(), `the position is still open at ${u}%`).not.toBeNull();
          return u;
        }
      }
      throw new Error(`margin use never reached ${level}%`);
    };
    const backToStart = async () => {
      sim.setMark(symbol, a('100'));
      return use();
    };
    return { account, use, pushPast, backToStart };
  };

  const signed: { userId: string; owner: string; subAccount: string | null }[] = [];
  const warnings: MarginUseWarning[] = [];
  const store = new InMemoryMarginUseStore();
  const kept: { owner: string; equity: string }[] = [];
  const watch = new MarginUseWatch({
    venue: async () => sim,
    accounts: async () => signed,
    store,
    keepForMarginHistory: async (account, read) => {
      kept.push({ owner: account.owner, equity: formatAmount(read.value.equity) });
    },
    publish: async (w) => {
      warnings.push(w);
    },
    levels,
    now: () => new Date(now),
  });
  const link = (userId: string, account: UserVenueAccount) => signed.push({ userId, owner: account.owner, subAccount: account.subAccount });
  return { sim, person, watch, warnings, kept, link };
}

describe('the margin-use warning, on by default', () => {
  it('warns a cross-margin trader who turned nothing on, once per crossing, and Home carries it while past the level', async () => {
    const w = await world();
    const p = await w.person('cross', 'XCRS-PERP', 'cross');
    w.link(PERSON, p.account);
    const start = await p.use();
    expect(start !== null && compare(a(start), a('80')) < 0, `starts below 80% (at ${start}%)`).toBe(true);

    await w.watch.tick();
    expect(w.warnings).toEqual([]);
    expect(await w.watch.workItems(PERSON)).toEqual([]);

    const at = await p.pushPast('80');
    await w.watch.tick();
    const first = w.warnings.filter((x) => x.level === '80');
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      userId: PERSON,
      owner: p.account.owner,
      subAccount: null,
      level: '80',
      marginUse: at,
      asset: 'USDC',
      test: true,
      alertKey: `margin-use:${PERSON}:${p.account.venueId}:${p.account.owner}:-:80:0`,
    });
    // Still past it: the same crossing, nothing more.
    await w.watch.tick();
    expect(w.warnings.filter((x) => x.level === '80')).toHaveLength(1);

    const items = await w.watch.workItems(PERSON);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: `margin_use:${p.account.venueId}:${p.account.owner}:-`,
      kind: 'margin_use',
      source: 'trade',
      severity: 'warning',
      titleKey: 'trade.margin_use.high',
      link: '/trade/positions',
    });
    // The ratio is the venue's margin use, where 1 is 100%.
    expect(compare(a(items[0]!.ratio!), a('0.8'))).toBeGreaterThanOrEqual(0);
    expect(await w.watch.workItems(OTHER)).toEqual([]);

    // Back below: Home drops it and the level re-arms; the next crossing is a second warning under a new key.
    await p.backToStart();
    await w.watch.tick();
    expect(await w.watch.workItems(PERSON)).toEqual([]);
    await p.pushPast('80');
    await w.watch.tick();
    const again = w.warnings.filter((x) => x.level === '80');
    expect(again.map((x) => x.alertKey)).toEqual([
      `margin-use:${PERSON}:${p.account.venueId}:${p.account.owner}:-:80:0`,
      `margin-use:${PERSON}:${p.account.venueId}:${p.account.owner}:-:80:1`,
    ]);
  });

  it('keeps each reading for the founders’ margin history, with no desk reading through our door (#12857)', async () => {
    const w = await world();
    const p = await w.person('history', 'XCRS-PERP', 'cross');
    w.link(PERSON, p.account);
    await w.watch.tick();
    const { equity } = (await w.sim.accountSummary(p.account)).value;
    expect(w.kept).toEqual([{ owner: p.account.owner, equity: formatAmount(equity) }]);
  });

  it('warns on an isolated position too, with nothing turned on', async () => {
    const w = await world();
    const p = await w.person('isolated', 'BTC-PERP', 'isolated');
    w.link(PERSON, p.account);
    await w.watch.tick();
    expect(w.warnings).toEqual([]);
    const at = await p.pushPast('80');
    await w.watch.tick();
    expect(w.warnings.filter((x) => x.level === '80')).toMatchObject([{ userId: PERSON, marginUse: at }]);
    expect(await w.watch.workItems(PERSON)).toHaveLength(1);
  });

  it('with the owner levels blank, sends nothing and refuses Home with its typed code', async () => {
    expect(() => marginUseLevels('')).toThrow(MarginUseLevelsUnsetError);
    expect(() => marginUseLevels('  ')).toThrow(expect.objectContaining({ code: MARGIN_USE_LEVELS_UNSET }));
    expect(() => marginUseLevels('80,abc')).toThrow(/margin-use level/);
    expect(() => marginUseLevels('0')).toThrow(/margin-use level/);
    expect(marginUseLevels(' 90, 80 ').map(String)).toEqual([a('80'), a('90')].map(String));

    const w = await world(null);
    const p = await w.person('blank', 'XCRS-PERP', 'cross');
    w.link(PERSON, p.account);
    await p.pushPast('80');
    expect(await w.watch.tick()).toMatchObject({ read: 0 });
    expect(w.warnings).toEqual([]);
    await expect(w.watch.workItems(PERSON)).rejects.toMatchObject({ code: MARGIN_USE_LEVELS_UNSET });
  });
});
