// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountChanged, accountStanding, accountTurn, ofStandingAccount } from '../../../shared/account-stands';
import type { ApiResult } from '../../../shared/api';
import { attachRead, forgetLastAnswers, readAhead, readFreshAnswer, readSnapshot, reloadAccountReads, type Load } from './shared-read';

type Answer = { venueId: string; account?: string; asOf: string; value: readonly string[] };
const OWNER = `0x${'a1'.repeat(20)}`;
const OTHER = `0x${'b2'.repeat(20)}`;
const EVERY_MS = 2_000;
const SELDOM_MS = 600_000;

/** An exchange that keeps an account and its copy under one address. `hold`: what it answers from here on stays on its way until `letGo`. */
function exchange() {
  const rows: Record<string, readonly string[]> = { '1': ['1:xrp', '1:sol'], '2': ['2:btc'] };
  let stands = '1';
  let held = Promise.resolve();
  let letGo = (): void => undefined;
  const answer = (account = stands): Answer => ({ venueId: 'v', account, asOf: new Date().toISOString(), value: rows[account]! });
  const load =
    (owner: string): Load<Answer> =>
    (signal) =>
      ofStandingAccount(
        owner,
        async (): Promise<ApiResult<Answer>> => {
          const made = owner === OWNER ? answer() : { ...answer(), account: undefined, value: ['other'] };
          await held;
          return { ok: true, data: made };
        },
        signal,
      );
  return {
    load,
    answer,
    stand: (account: string) => void (stands = account),
    trade: (row: string) => void (rows[stands] = [...rows[stands]!, `${stands}:${row}`]),
    hold: () => void (held = new Promise((go) => (letGo = go))),
    letGo: () => letGo(),
    quick: () => void (held = Promise.resolve()),
  };
}

const stops: (() => void)[] = [];
/** Follows a read as a page does, and writes down every state it was ever in. */
function follow(key: string, load: Load<Answer>, everyMs: number, changed: () => void = () => undefined): void {
  const current = { load, everyMs, retryMs: everyMs, live: undefined, keepsLastAnswer: true };
  stops.push(attachRead(key, { current }, changed));
}
const rowsOf = (key: string) => (readSnapshot(key).data as Answer | null)?.value ?? null;
/** What one page shows as one sum: the whole list, which is read seldom, and its newest days, which are read all the time. */
const [WHOLE, NEWEST] = [`next-fills-all:${OWNER}`, `f:${OWNER}:origins`];
const both = (): readonly string[] => [...(rowsOf(WHOLE) ?? []), ...(rowsOf(NEWEST) ?? [])];
const accountsIn = (rows: readonly string[]) => [...new Set(rows.map((one) => one.split(':')[0]))];

/** The exchange's clock never goes back, also not between two of these. */
let hours = 0;
beforeEach(() => void vi.useFakeTimers({ now: Date.parse('2026-12-25T00:00:00Z') + 3_600_000 * (hours += 1) }));
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  forgetLastAnswers();
  vi.useRealTimers();
});

describe('another account comes to stand behind an address', () => {
  // Catches: after a copy was made or cleared in another tab, the trades and fees of both accounts added up for minutes.
  it('and all that was read about the one before is gone at once, both ways, whatever is read seldom', async () => {
    const there = exchange();
    const seen: string[][] = [];
    const look = () => void seen.push(accountsIn(both()) as string[]);
    follow(WHOLE, there.load(OWNER), SELDOM_MS, look);
    follow(NEWEST, there.load(OWNER), EVERY_MS, look);
    follow(`f:${OTHER}:origins`, there.load(OTHER), SELDOM_MS);
    await vi.advanceTimersByTimeAsync(10);
    expect(both()).toEqual(['1:xrp', '1:sol', '1:xrp', '1:sol']);
    const turn = accountTurn(OWNER);
    for (const [at, account] of ['2', '1', '2'].entries()) {
      // the other tab
      there.stand(account);
      there.trade(`new ${at}`);
      await vi.advanceTimersByTimeAsync(EVERY_MS + 10);
      expect(accountsIn(both())).toEqual([account]);
      expect(rowsOf(WHOLE)).toEqual(rowsOf(NEWEST));
      expect(accountTurn(OWNER)).toBe(turn + at + 1);
    }
    expect(seen.every((accounts) => accounts.length <= 1)).toBe(true);
    // somebody else's was never asked again
    expect([rowsOf(`f:${OTHER}:origins`), accountTurn(OTHER)]).toEqual([['other'], 0]);
  });

  // Catches: an answer that left the exchange before the change and arrives after it, which brings the old account back for a moment.
  it('and an answer about the one before that arrives late, or was kept somewhere, is never shown', async () => {
    const there = exchange();
    const seen: string[][] = [];
    follow(WHOLE, there.load(OWNER), SELDOM_MS, () => void seen.push(accountsIn(both()) as string[]));
    await vi.advanceTimersByTimeAsync(10);
    there.hold();
    follow(NEWEST, there.load(OWNER), EVERY_MS);
    await vi.advanceTimersByTimeAsync(100);
    const before = there.answer();
    there.quick();
    there.stand('2');
    follow(`p:${OWNER}:true`, there.load(OWNER), EVERY_MS);
    await vi.advanceTimersByTimeAsync(1_000);
    there.letGo();
    await vi.advanceTimersByTimeAsync(3_000);
    expect([rowsOf(WHOLE), rowsOf(NEWEST)]).toEqual([['2:btc'], ['2:btc']]);
    const kept = [before, before, there.answer()];
    const asked = ofStandingAccount(OWNER, async () => ({ ok: true as const, data: kept.shift()! }));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await asked).toMatchObject({ ok: true, data: { account: '2' } });
    const never = ofStandingAccount(OWNER, async () => ({ ok: true as const, data: before }));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await never).toMatchObject({ ok: false });
    expect(seen.every((accounts) => accounts.length <= 1)).toBe(true);
  });

  // Catches: the total of a copy standing as the person's own for a second after they cleared it.
  it('and the tab that changed it empties everything before the next answer is there', async () => {
    const there = exchange();
    follow(NEWEST, there.load(OWNER), EVERY_MS);
    await vi.advanceTimersByTimeAsync(10);
    const turn = accountTurn(OWNER);
    there.stand('2');
    there.hold();
    accountChanged(OWNER.toUpperCase(), '2');
    expect([rowsOf(NEWEST), accountStanding(OWNER), accountTurn(OWNER)]).toEqual([null, '2', turn + 1]);
    there.letGo();
    await vi.advanceTimersByTimeAsync(EVERY_MS);
    expect([rowsOf(NEWEST), accountTurn(OWNER)]).toEqual([['2:btc'], turn + 1]);
    // the same once more, and an address nobody has heard of, change nothing
    accountChanged(OWNER, '2');
    accountChanged(OTHER, '7');
    expect([rowsOf(NEWEST), accountTurn(OWNER), accountTurn(OTHER)]).toEqual([['2:btc'], turn + 1, 0]);
  });

  it('and nothing of it waits for whoever comes back to a page', async () => {
    const there = exchange();
    // the page knows which one stands there
    await ofStandingAccount(OWNER, async () => ({ ok: true as const, data: there.answer() }));
    readAhead(WHOLE, there.load(OWNER));
    await vi.advanceTimersByTimeAsync(10);
    expect(readFreshAnswer<Answer>(WHOLE, SELDOM_MS)?.account).toBe('1');
    there.stand('2');
    follow(NEWEST, there.load(OWNER), EVERY_MS);
    await vi.advanceTimersByTimeAsync(10);
    expect(readFreshAnswer(WHOLE, SELDOM_MS)).toBeNull();
  });

  // Catches: a copied account's own figures waiting behind the whole market list and the person's sign-in devices, which no copy changes (25 Dec 2026).
  it('and what is about it is read again at once, and nothing else', async () => {
    const there = exchange();
    const asked: string[] = [];
    const counted =
      (key: string): Load<Answer> =>
      (signal) => {
        asked.push(key);
        return there.load(OWNER)(signal);
      };
    // a person's own rules name who they are first
    const about = [WHOLE, `next-day-loss:ann:${OWNER}`];
    for (const key of [...about, 'venue-markets', 'next-devices:ann', `f:${OTHER}`]) follow(key, counted(key), SELDOM_MS);
    await vi.advanceTimersByTimeAsync(10);
    asked.length = 0;
    there.trade('late');
    reloadAccountReads(OWNER.toUpperCase());
    // what stands on the page stays until the answer is there
    expect(rowsOf(WHOLE)).toEqual(['1:xrp', '1:sol']);
    await vi.advanceTimersByTimeAsync(10);
    expect([asked, rowsOf(WHOLE)]).toEqual([about, ['1:xrp', '1:sol', '1:late']]);
  });

  it('never happens where an exchange has one account for each address', async () => {
    const load: Load<Answer> = (signal) =>
      ofStandingAccount(OTHER, async () => ({ ok: true, data: { venueId: 'v', asOf: new Date().toISOString(), value: ['one'] } }), signal);
    follow(`f:${OTHER}`, load, EVERY_MS);
    await vi.advanceTimersByTimeAsync(EVERY_MS * 3);
    expect([rowsOf(`f:${OTHER}`), accountTurn(OTHER)]).toEqual([['one'], 0]);
  });
});
