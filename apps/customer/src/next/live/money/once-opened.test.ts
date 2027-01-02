import { afterEach, describe, expect, it } from 'vitest';
import type { Where } from '../../plug/money';
import { asksNext, createOnce, type Lying, type Way } from './once';

const real = Date.now;
afterEach(() => void (Date.now = real));

const T = 1_800_000_000_000;
/** 500 dollars with a fee of 1 on top, out of 9,765.98 (the beta, 1 Jan 2027). In cents, so that nothing here is rounded. */
const [HAD, TAKES, LANDS] = [976_598, 50_100, 50_000];
const RIGHT = HAD - (TAKES - LANDS);
const dollars = (cents: number) => (cents / 100).toFixed(2);

interface Move {
  readonly from: Where;
  readonly to: Where;
  /** When it reached its new place, in seconds after it left the old one at 0, and when its own list says so. */
  readonly came: number;
  readonly said: number;
  /** When its own list first tells of it at all. Until then the wallet's list does, and this browser where it sent it. */
  readonly told?: number;
  readonly sent?: true;
  /** So long after it left its old place says that it began to send it, and not yet that it sent it. */
  readonly begins?: number;
}
const MOVES: Record<string, Move> = {
  'trading to the wallet': { from: 'trading', to: 'wallet', came: 8, said: 20 },
  'trading to the wallet, told the moment it came': { from: 'trading', to: 'wallet', came: 8, said: 8 },
  'the wallet to trading': { from: 'wallet', to: 'trading', came: 9, said: 9 },
  'trading to Spending': { from: 'trading', to: 'spending', came: 8, said: 8 },
  'trading to protected money': { from: 'trading', to: 'protected', came: 8, said: 8 },
  'trading to protected money, and the exchange says so later': { from: 'trading', to: 'protected', came: 8, said: 20 },
  'trading to protected money, and the exchange takes long to say so': { from: 'trading', to: 'protected', came: 8, said: 50 },
  'the wallet to Spending': { from: 'wallet', to: 'spending', came: 8, said: 8 },
  'Spending to the wallet': { from: 'spending', to: 'wallet', came: 7, said: Infinity },
  'Spending to the wallet, at once': { from: 'spending', to: 'wallet', came: 1, said: Infinity },
  'Spending to the wallet, and Spending takes long to say that it sent it': {
    from: 'spending',
    to: 'wallet',
    came: 9,
    said: Infinity,
    begins: 5,
  },
  'Spending to the wallet, sent by this browser and there at once': {
    from: 'spending',
    to: 'wallet',
    came: 3,
    said: Infinity,
    told: 2,
    sent: true,
  },
  'Spending to the wallet, sent by this browser and listed late': {
    from: 'spending',
    to: 'wallet',
    came: 20,
    said: Infinity,
    told: 4,
    sent: true,
  },
  'the wallet to trading, sent by this browser and listed late': {
    from: 'wallet',
    to: 'trading',
    came: 30,
    said: 30,
    told: 12,
    sent: true,
  },
  'the wallet to trading, sent by another device and listed late': { from: 'wallet', to: 'trading', came: 30, said: 30, told: 12 },
};
/** How often each is read while nobody asks for it sooner. */
const EVERY: Partial<Record<Where | 'list' | 'wallet’s list', number>> = { trading: 2, wallet: 10, spending: 15, protected: 8 };
const LIST_S = 15;
/** So many seconds before it left this browser wrote down that it was asked for. */
const PRESSED = 2;
/** One block every second, and the block of a second is its number after this. */
const BLOCK = 1_000;

interface Phase {
  /** When the page was opened. */
  readonly opens: number;
  /** How long after that each first answer came: the two places, the move's list and the wallet's own list. */
  readonly after: readonly [old: number, next: number, list: number, own: number];
  /** So many seconds the wallet's own list is behind the network. Null: nobody reads it. */
  readonly behind: number | null;
}

/** Every sum the page says from when it is opened, second by second in halves, and whether it says beside it that something isn't known. */
function saysOf(move: Move, { opens, after, behind }: Phase) {
  const once = createOnce();
  const { from, to, came, said, told = 0, sent = false, begins = 0 } = move;
  const lies = (where: Where, at: number) => (where === from ? (at >= 0 ? HAD - TAKES : HAD) : at >= came ? LANDS : 0);
  const list = (at: number): Partial<Way> | null => (at < told ? null : at < begins ? { unsaid: true } : at < said ? {} : { there: true });
  const reads = { old: -Infinity, next: -Infinity, list: -Infinity, own: -Infinity };
  const every = { old: EVERY[from]!, next: EVERY[to]!, list: LIST_S, own: 20 };
  const first = { old: after[0], next: after[1], list: after[2], own: after[3] };
  const all: { readonly t: number; readonly sum: number; readonly unknown: boolean }[] = [];
  let asks: { readonly from?: number | undefined } | null = null;
  let askedAt = -1e6;
  for (let t = opens; t <= opens + 50; t += 0.5) {
    const again = asks !== null && T + t * 1000 >= asksNext(T + askedAt * 1000, asks.from);
    if (again) askedAt = t;
    for (const one of ['old', 'next', 'list', 'own'] as const) {
      const due = reads[one] === -Infinity ? t >= opens + first[one] : t - reads[one] >= every[one] || again;
      if (due) reads[one] = t;
    }
    if ([reads.old, reads.next, reads.list].includes(-Infinity)) continue;
    Date.now = () => T + t * 1000;
    const place = (where: Where, at: number): Lying => ({
      id: where === 'wallet' ? 'wallet-1' : where,
      where,
      coins: [{ asset: 'USDC', amount: dollars(lies(where, at)) }],
      at: T + at * 1000,
      ...(where === 'wallet' ? { block: BLOCK + Math.floor(at) } : {}),
      ...(where === 'protected' ? { read: { id: 'wallet-1', block: BLOCK + Math.floor(at) } } : {}),
      ...(where === 'trading' ? { worth: dollars(lies(where, at)) } : {}),
    });
    const places = [place(from, reads.old), place(to, reads.next)];
    const heard = list(reads.list);
    // the wallet's own list knows every block up to this one, and nothing after it
    const whole = behind === null ? null : reads.own === -Infinity ? undefined : BLOCK + Math.floor(reads.own) - behind;
    const row = typeof whole === 'number' && whole >= BLOCK + came ? { came: { id: 'wallet-1', block: BLOCK + came } } : {};
    // a protected account lists what came in together with what lies in it
    const inside = behind === null ? null : BLOCK + Math.floor(reads.next);
    const listed = inside !== null && inside >= BLOCK + came ? { came: { id: 'protected', block: BLOCK + came } } : {};
    const isGone = from === 'wallet' && typeof whole === 'number' && whole >= BLOCK;
    const early: Partial<Way> | null =
      sent && t >= -PRESSED
        ? { unsaid: true, ...(from === 'wallet' ? { departs: { whole: { 'wallet-1': whole } } } : {}) }
        : isGone
          ? {}
          : null;
    const is = heard ?? early;
    const way: Way = {
      id: '1',
      from,
      to,
      asset: 'USDC',
      amount: dollars(LANDS),
      takes: dollars(TAKES),
      // it says when it sent it only once it did
      leftAt: T + (!heard && sent ? -PRESSED : reads.list >= begins ? begins : 0) * 1000,
      heardAt: T + reads.list * 1000,
      ...(from === 'trading' && to === 'wallet' ? { arrival: { whole: { 'wallet-1': whole }, ...row }, cameAt: T + came * 1000 } : {}),
      ...(from === 'trading' && to === 'protected' ? { arrival: { whole: { protected: inside }, ...listed } } : {}),
      ...(isGone && (told > 0 || sent) ? { debit: { id: 'wallet-1', block: BLOCK } } : {}),
      // Spending never says that it arrived: the wallet's own list does, once its list has told of it
      ...(from === 'spending' && heard
        ? { arrival: { whole: { 'wallet-1': whole }, ...row }, ...('came' in row ? { there: true as const, cameAt: T + came * 1000 } : {}) }
        : {}),
      ...is,
    };
    const now = once('ann', places, { value: is ? [way] : [], at: Date.now() });
    asks = now.asks ? { from: now.asksFrom } : null;
    if (now.apart || !('value' in now)) continue;
    const away = now.value.reduce((sum, one) => sum + Math.round(Number(one.amount) * 100), 0);
    const there = places.reduce((sum, one) => sum + Math.round(Number(one.coins![0]!.amount) * 100), 0);
    all.push({ t, sum: there + away, unknown: (now.unknown ?? []).length > 0 });
  }
  return all;
}
/** The moments at which a sum is neither right nor told as one that lacks something. Before it left, all of it lies in the old place. */
const wrong = (move: Move, phase: Phase) =>
  saysOf(move, phase).filter(({ sum, unknown }) => sum !== RIGHT && sum !== HAD && !(unknown && sum === RIGHT - LANDS));

const AFTER = [0.5, 3];

describe('a page that is opened while money is on its way counts it once', () => {
  // Catches: $10,263.98 for $9,764.98, and "Correction +$499.00", because the wallet was read with the money in it and its own list without it.
  it.each(Object.entries(MOVES))('%s, whichever answer comes first', (_, move) => {
    for (let opens = 0; opens <= 30; opens += 1)
      for (const old of AFTER)
        for (const next of AFTER)
          for (const list of AFTER) {
            const isOut = move.to === 'wallet';
            for (const own of isOut ? AFTER : [0.5])
              for (const behind of isOut || move.sent ? [0, 3, 12] : [0]) {
                const phase: Phase = { opens, after: [old, next, list, own], behind };
                const found = wrong(move, phase);
                if (found.length > 0) expect({ phase, found: found.slice(0, 3) }).toEqual({ phase, found: [] });
              }
          }
  });

  // Catches: a total that waited out a turn begun before any answer could tell it: with a deposit on its way it came 2.5 s after the last question.
  it('is asked again when the answer can tell it, and no sooner', () => {
    const deposit: Move = { from: 'wallet', to: 'trading', came: 40, said: 40 };
    const all = saysOf(deposit, { opens: 20, after: [0.5, 0.5, 0.5, 0.5], behind: null });
    expect(all[0]).toEqual({ t: 21.5, sum: RIGHT, unknown: false });
    expect([asksNext(0), asksNext(0, 900), asksNext(0, 100), asksNext(0, 60_000), asksNext(0, -1)]).toEqual([
      2_500, 900, 500, 2_500, 2_500,
    ]);
  });

  it('says the right sum again within seconds, and for good', () => {
    for (const [name, move] of Object.entries(MOVES))
      for (let opens = 0; opens <= 30; opens += 1) {
        const all = saysOf(move, { opens, after: [0.5, 0.5, 0.5, 0.5], behind: 3 });
        expect(all[0]!.t - opens, `${name} at ${opens}`).toBeLessThan(9);
        expect(all.at(-1), name).toMatchObject({ sum: RIGHT, unknown: false });
      }
  });

  // Catches: $10,499.00 for $10,999.00, and "Went out −$500.00", on a page opened right after $500 was taken back from Spending (#23164).
  it('has what comes back from Spending in its sum from the first one on', () => {
    for (const opens of [0, 1, 2, 4, 6, 7, 8]) {
      const all = saysOf(MOVES['Spending to the wallet']!, { opens, after: [0.5, 0.5, 0.5, 0.5], behind: 1 });
      expect(new Set(all.map(({ sum }) => sum)), `opened after ${opens} s`).toEqual(new Set([RIGHT]));
    }
  });

  // Catches: $500 twice for up to ten seconds on a page that was open all along: the wallet is read with it in, and Spending still as before.
  it.each(Object.entries(MOVES).filter(([, one]) => one.from === 'spending' && one.sent))(
    '%s, on a page that was open before',
    (_, move) => {
      for (let opens = -25; opens < 0; opens += 1)
        for (const old of [0.5, 3, 6])
          for (const next of [0.5, 3, 6])
            for (const behind of [0, 3, 12]) {
              const phase: Phase = { opens, after: [old, next, 0.5, 0.5], behind };
              const found = wrong(move, phase);
              if (found.length > 0) expect({ phase, found: found.slice(0, 3) }).toEqual({ phase, found: [] });
            }
    },
  );

  // Catches: money counted twice for as long as the exchange takes, where nobody can read the wallet's list: then it is named, and in no sum.
  it.each(['wallet', 'protected'] as const)('names what nobody can tell of the %s, instead of counting it twice', (to) => {
    const slow: Move = { from: 'trading', to, came: 8, said: 50 };
    const all = saysOf(slow, { opens: 12, after: [0.5, 0.5, 0.5, 0.5], behind: null });
    expect(all[0]).toMatchObject({ unknown: true, sum: RIGHT });
    expect(all.at(-1)).toMatchObject({ unknown: false, sum: RIGHT });
    expect(all.every(({ sum }) => sum === RIGHT)).toBe(true);
  });
});
