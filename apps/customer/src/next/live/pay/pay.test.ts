// @vitest-environment happy-dom
/** Money between people: one press is one payment whatever happens to its answer, nobody signs something else than they read, and nothing crosses accounts. */
import {
  emptyOverview,
  outcomes,
  overview,
  paidTo,
  payment,
  repeats,
  toSign,
  linkForMe,
  links,
} from '@intafaced/personal-pay-contract/examples';
import type { Link, Outcome, Overview, Payment, ToSign } from '@intafaced/personal-pay-contract';
import {
  claimTypedData,
  depositTypedData,
  linkId,
  LONGEST_LINK,
  nonceOf,
  ownId,
  takeBackTypedData,
  vaultAddress,
} from '@intafaced/personal-pay-vault';
import type { Overview as SavingsNow } from '@intafaced/savings-contract';
import { fills, overviews as savingsNow } from '@intafaced/savings-contract/examples';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { meansOf } from '../../ui/pay/more-words';
import { pageSession } from '../../../features/session/page-session';
import { createApiClient, type ApiResult } from '../../../shared/api';
import type { SignResult } from '../../../features/protocol/plain';
import { STOPPED } from '../../base/stopped.ts';
import type { Known } from '../../plug';
import type { PayDraft, PayItem, PayReviewed } from '../../plug/pay';
import { cell } from '../cell';
import { keeper } from '../kept';
import { joinsSavings } from '../money/savings';
import { read, type Reading } from '../services';
import { derive, type Store } from '../store';
import { createPay, idOf, type PayDeps, type Waiting } from './index';
import { itemsOf, peopleOf } from './items';
import { cameLink, forgetLink, letLinkGo, linkUrl, readLink, watchPayLinks } from './link';

const ME = '0x1111111111111111111111111111111111111111',
  SIG = `0x${'11'.repeat(65)}`,
  LOST = { ok: false, reason: 'uncertain', message: '' } as const;
/** The examples are of this moment, and what is signed is held against the clock. */
const NOW = Date.parse(payment(1, 'to_sign').createdAt) + 1_000;
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: NOW }));
afterEach(() => void vi.useRealTimers());
const partial = <T>(some: Partial<T>): T => some as T;
/** Set: what became of a payment is asked for as the app asks, and not told by hand. */
let reads: PayDeps['read'] | null = null;
afterEach(() => void (reads = null));
const known = <T>(k: Known<T>): T => {
  if (!('value' in k)) throw new Error(`not known: ${JSON.stringify(k)}`);
  return k.value;
};
const box = <T>(first: T): Store<T> & { set(x: T): void } => {
  const c = cell<{ v: T }>({ is: 'known', value: { v: first }, at: 0 });
  return { ...derive((get) => known(get(c)).v), set: (v) => c.set({ is: 'known', value: { v }, at: Date.now() }) };
};
const word = (amount: string, more: Partial<ToSign['typedData']['message']> = {}): ToSign => {
  const one = toSign(1);
  return { ...one, typedData: { ...one.typedData, message: { ...one.typedData.message, value: String(Number(amount) * 1e6), ...more } } };
};
type LinkOpened = { link: Link; claim: ToSign['typedData'] | null };
const FIELDS = toSign(1).typedData.types['TransferWithAuthorization']!;
type Call = { method: string; path: string; body: Record<string, unknown> };
const keptOf = <T>(first: T) => {
  const c = cell<T>({ is: 'known', value: first, at: 0 });
  return { read: c.read, watch: c.watch, set: (value: T) => c.set({ is: 'known', value, at: Date.now() }) };
};
function stand(
  answer: (call: Call, nth: number) => ApiResult<unknown> | null | Promise<ApiResult<unknown>> = () => null,
  first: Overview = emptyOverview,
  waits = keptOf<readonly Waiting[]>([]),
  made = keptOf<readonly { readonly id: string; readonly ends: number }[]>([]),
  /** Set: the app's own client, with this door behind it. */
  door: typeof fetch | null = null,
  /** What the savings service answers when it is asked right then. Null: nothing. */
  fresh: SavingsNow | null = null,
) {
  const calls: Call[] = [],
    user = box<string | null>('sam'),
    list = box<Overview | null>(first),
    sign = vi.fn(async (): Promise<SignResult> => ({ status: 'signed', signature: SIG })),
    runs = box(true),
    saves = box(false),
    saved = box<SavingsNow | null>(null),
    /** What the service says of one payment that is asked for by its id. */
    one = box<ApiResult<Outcome> | null>(null),
    /** The link this page was opened with, as the service reads it. */
    came = box<LinkOpened | null>(null),
    address = box<string | null>(ME),
    linkReads: string[] = [],
    /** So long goes by each time something is waited for. */
    pace = { ms: 0 },
    moved = vi.fn(),
    secrets = keptOf<Readonly<Record<string, `0x${string}`>>>({});
  const usual = ({ path, body }: Call): ApiResult<unknown> => {
    if (path === '/v1/sends')
      return {
        ok: true,
        data: {
          payment: payment(1, 'to_sign', {
            id: body['id'] as string,
            amount: body['amount'] as string,
            to: { ...payment(1, 'to_sign').to, handle: body['to'] as string },
          }),
          paidTo,
          toSign: [word(body['amount'] as string)],
        },
      };
    if (path.endsWith('/sign')) return { ok: true, data: payment(1, 'sending', { id: path.split('/')[3]! }) };
    if (path === '/v1/overview') return { ok: true, data: first };
    if (path.startsWith('/v1/outcomes/')) return { ok: true, data: { ...outcomes.unsigned, id: path.split('/')[3]! } };
    if (path === '/v1/asks') return { ok: true, data: payment(2, 'asked', { id: body['id'] as string, kind: 'ask' }) };
    return { ok: false, reason: 'error', message: '', code: 'personal_pay.not_found' };
  };
  const client = door && createApiClient({ fetch: door });
  const deps: PayDeps = {
    api: () =>
      client ??
      partial<ReturnType<PayDeps['api']>>({
        scopedRest: async <T>(module: string, path: string, _schema: unknown, opts: { method?: string; body?: unknown } = {}) => {
          const call = { method: opts.method ?? 'GET', path, body: (opts.body ?? {}) as Record<string, unknown> };
          calls.push(call);
          if (module === 'savings' && path === '/v1/overview')
            return (fresh ? { ok: true, data: fresh } : { ok: false, reason: 'unreachable', message: '' }) as ApiResult<T>;
          // Whoever tells the service that they pressed gets the overview for it, as whoever only reads it does.
          const looks = (c: Call) => c.path === '/v1/overview' || c.path.endsWith('/pressed'),
            asked = looks(call) ? { ...call, path: '/v1/overview' } : call;
          const n = calls.filter((c) => (looks(call) ? looks(c) : c.path === path)).length;
          return ((await answer(asked, n)) ?? usual(asked)) as ApiResult<T>;
        },
      }),
    userId: user,
    address,
    sign,
    asksThem: () => false,
    read: <T>(key: string, load: (signal: AbortSignal) => Promise<ApiResult<T>>, everyMs: number) =>
      (key.startsWith('next-people-pay-link:') && linkReads.push(key),
      key.startsWith('next-people-pay-one:') ? reads?.(key, load, everyMs) : undefined) ??
      (derive((get) => {
        if (key.startsWith('next-people-pay-one:sam')) {
          const now = get(one);
          return { data: now?.ok ? now.data : null, failure: now && !now.ok ? now : null, at: Date.now() };
        }
        if (key === 'next-savings:sam') return { data: get(saved), failure: null, at: Date.now() };
        const data = key === 'next-people-pay:sam' ? get(list) : key.startsWith('next-people-pay-link:') ? get(came) : null;
        return { data, failure: null, at: 1 };
      }) as Store<Reading<T>>),
    again: () => undefined,
    moved,
    secrets,
    waits,
    made,
    paidAt: keptOf([]),
    runs,
    saves,
    wait: async () => void (pace.ms > 0 && vi.setSystemTime(Date.now() + pace.ms)),
  };
  return {
    pace,
    pay: createPay(deps),
    calls,
    user,
    list,
    sign,
    secrets,
    waits,
    made,
    runs,
    one,
    came,
    moved,
    address,
    linkReads,
    saves,
    saved,
  };
}
const draftTo = { handle: 'nina', was: null, lastPaid: null };
const draft = (more: Partial<Extract<PayDraft, { do: 'pay' }>> = {}): PayDraft => ({
  do: 'pay',
  to: { handle: 'nina', was: null, lastPaid: null },
  amount: '20',
  note: 'Pizza',
  opened: 7,
  ...more,
});
const reviewed = async (s: ReturnType<typeof stand>, d = draft()): Promise<PayReviewed> => {
  const r = await s.pay.review(d);
  if ('refused' in r) throw new Error(r.words);
  return r;
};
const repeatOne = repeats[0]!;
const signs = (s: ReturnType<typeof stand>) => s.calls.filter((c) => c.path.endsWith('/sign'));

// Catches: a payment that takes more out of savings than it lacks, or goes out although nothing came back.
describe('a payment that savings help with', () => {
  const withSavings = (bring: unknown, more: { wallet?: Partial<Overview>; fresh?: SavingsNow | null } = {}) => {
    const s = stand(
      (c) =>
        !c.path.startsWith('/v1/fills')
          ? null
          : bring === null
            ? { ok: false, reason: 'uncertain', message: '' }
            : { ok: true, data: bring },
      { ...emptyOverview, held: '0', free: '5', ...more.wallet },
      undefined,
      undefined,
      null,
      more.fresh === undefined ? on('5') : more.fresh,
    );
    s.saves.set(true);
    s.saved.set(on('5'));
    s.list.set({ ...emptyOverview, held: '0', free: '5' });
    return s;
  };
  /** Savings as in the contract's example, with so much free beside them. */
  const on = (free: string, more: Partial<SavingsNow> = {}): SavingsNow => ({
    ...savingsNow.on,
    asOf: { block: '1', at: new Date().toISOString() },
    freeAt: new Date().toISOString(),
    free,
    ...more,
  });
  const [, , there, notThere] = fills;
  const asked = (s: ReturnType<typeof stand>) => s.calls.filter((c) => c.path === '/v1/fills');

  it('brings back what the wallet lacks before anything is signed, once', async () => {
    const s = withSavings(there),
      r = await reviewed(s);
    expect(asked(s)).toHaveLength(0);
    const { canLeaveNow, worth } = savingsNow.on.savings!;
    expect(r).toMatchObject({
      saved: { out: '215', cash: '200', earning: String(Number(worth) - 215) },
      have: { before: String(5 + Number(canLeaveNow)) },
    });
    expect(s.calls.find((c) => c.path === '/v1/sends')?.body).toMatchObject({ savingsFirst: true });
    expect((await s.pay.send(r, [])).result).toBe('accepted');
    // With the number that is signed right after, so that the service knows when that payment has gone.
    const { nonce } = toSign(1).typedData.message;
    expect(asked(s)).toMatchObject([{ body: { need: '20', pays: nonce } }]);
    expect(s.calls.findIndex((c) => c.path === '/v1/fills')).toBeLessThan(s.calls.findIndex((c) => c.path.endsWith('/sign')));
  });
  it('sends nothing when they can’t pay out', async () => {
    const s = withSavings(notThere),
      out = await s.pay.send(await reviewed(s), []);
    expect(out).toMatchObject({ result: 'refused', code: 'next.savings_short' });
    expect(s.sign).not.toHaveBeenCalled();
    expect(signs(s)).toHaveLength(0);
  });
  // Catches: a review that tells the split of a moment ago, or one that nobody could check (red team, 31 Dec 2026).
  it('asks both anew for the review, and says what the yes does now', async () => {
    const savings = savingsNow.on.savings!,
      of = (worth: string, canLeaveNow = worth) => ({ savings: { ...savings, worth, canLeaveNow } });
    // $300 has come out since the page read them: the wallet has 305, and the savings 300 less.
    const came = await reviewed(withSavings(there, { wallet: { free: '305' }, fresh: on('305', of('500')) }), draft({ amount: '400' }));
    expect(came).toMatchObject({ have: { before: '805', after: '405' }, saved: { out: '295', cash: '200', earning: '205' } });
    // Only the wallet has heard of it. Together it is still what there is.
    const early = await reviewed(withSavings(there, { wallet: { free: '305' }, fresh: on('5', of('800')) }), draft({ amount: '400' }));
    expect(early).toMatchObject({ have: { before: '805', after: '405' }, saved: { out: '295', cash: '200', earning: '205' } });
    // $200 comes out already, for something else, and is enough: nothing more leaves savings.
    const leaving = [{ ...savingsNow.on.moves[0]!, way: 'out', state: 'sending', final: false, amount: '200' } as const];
    const coming = await reviewed(
      withSavings(there, { fresh: on('5', { ...of('500', '300'), moves: leaving, coming: '200' }) }),
      draft({ amount: '100' }),
    );
    expect(coming).toMatchObject({ have: { before: '505', after: '405' }, saved: { out: '200', cash: '105', earning: '300' } });
    // It has just come, and the move still stands as on its way: it is in the wallet, and not once more on top.
    const landed = (free: string, more: Partial<SavingsNow>) => on(free, { ...of('500', '300'), moves: leaving, ...more });
    for (const [wallet, says] of [
      ['205', landed('205', { coming: '0' })],
      ['205', landed('5', { coming: '200' })],
    ] as const) {
      const r = await reviewed(withSavings(there, { wallet: { free: wallet }, fresh: says }), draft({ amount: '400' }));
      expect(r).toMatchObject({ have: { before: '505', after: '105' }, saved: { out: '300', cash: '105', earning: '0' } });
    }
    expect(await withSavings(there, { fresh: landed('5', { coming: null }) }).pay.review(draft())).toMatchObject({
      refused: 'next.savings_unread',
    });
    // The wallet has it all by now: what stands as in the wallet is what is in it, without the savings.
    const enough = await reviewed(withSavings(there, { wallet: { free: '305' }, fresh: on('305', of('500')) }), draft({ amount: '100' }));
    expect(enough).toMatchObject({ have: { before: '305', after: '205' } });
    expect(enough).not.toHaveProperty('saved');
  });
  // Catches: a review that spends money another payment of theirs is just waiting for, or that blocks a payment by its own need.
  it('leaves to their other payments what those still need, and takes it when there is too little for both', async () => {
    const savings = savingsNow.on.savings!,
      of = (worth: string, canLeaveNow = worth) => ({ savings: { ...savings, worth, canLeaveNow } }),
      leaving = [{ ...savingsNow.on.moves[0]!, way: 'out', state: 'sending', final: false, amount: '200' } as const];
    // The 200 that come out are for somebody else, all but 40 of them.
    const beside = on('5', { ...of('500', '300'), moves: leaving, coming: '200', spokenFor: '160' });
    expect(await reviewed(withSavings(there, { fresh: beside }), draft({ amount: '100' }))).toMatchObject({
      have: { before: '345', after: '245' },
      saved: { out: '295', cash: '200', earning: '45' },
    });
    // They need more than comes out, so the wallet has less for this one too.
    const more = on('105', { ...of('500'), spokenFor: '100' });
    expect(await reviewed(withSavings(there, { wallet: { free: '105' }, fresh: more }), draft({ amount: '50' }))).toMatchObject({
      have: { before: '505', after: '455' },
      saved: { out: '245', cash: '200', earning: '255' },
    });
    // 605 are there, 100 of them spoken for. This one needs some of that, and goes first.
    expect(await reviewed(withSavings(there, { wallet: { free: '105' }, fresh: more }), draft({ amount: '550' }))).toMatchObject({
      have: { before: '605', after: '55' },
    });
    expect(await withSavings(there, { fresh: on('5', { spokenFor: null }) }).pay.review(draft())).toMatchObject({
      refused: 'next.savings_unread',
    });
  });
  // Catches: a yes to $400 of $500 while $300 of them are just coming out for another payment. The service would say no to it after the yes.
  it('never takes what is just coming out for another payment of theirs', async () => {
    const savings = { ...savingsNow.on.savings!, worth: '500', canLeaveNow: '200' },
      leaving = (because: 'payment' | 'level'): SavingsNow['moves'] => [
        { ...savingsNow.on.moves[0]!, way: 'out', because, state: 'sending', final: false, amount: '300' },
      ],
      says = (because: 'payment' | 'level', amount: string) =>
        withSavings(there, {
          wallet: { free: '0' },
          fresh: on('0', { savings, moves: leaving(because), coming: '300', spokenFor: '300' }),
        }).pay.review(draft({ amount }));
    // Also of what comes out for their level: another payment can wait for a part of it, and the service gives that to nobody else.
    for (const because of ['payment', 'level'] as const) {
      expect(await says(because, '400')).toMatchObject({ refused: 'next.pay_short' });
      expect(await says(because, '200')).toMatchObject({ have: { before: '200', after: '0' } });
    }
  });
  // Catches: a yes to $400 of $700 while another payment of $400 takes $200 of the wallet and waits for $200 out of savings: only the $200 on their way were
  // left to it, and the service said no after the yes.
  it('leaves to another payment that waits also what it takes from the wallet, and nothing to one that has its money and doesn’t pay', async () => {
    const savings = { ...savingsNow.on.savings!, worth: '500', canLeaveNow: '300' },
      moves = [{ ...savingsNow.on.moves[0]!, way: 'out', because: 'payment', state: 'sending', final: false, amount: '200' } as const],
      says = (amount: string, free: string, more: Partial<SavingsNow>) =>
        withSavings(there, { wallet: { free }, fresh: on(free, { savings, ...more }) }).pay.review(draft({ amount }));
    const waits = { moves, coming: '200', spokenFor: '400' };
    expect(await says('400', '200', waits)).toMatchObject({
      refused: 'next.pay_short',
      words: expect.stringMatching(/^Another payment of yours is waiting for its money from your savings/),
    });
    // More than there is at all has nothing to do with the other one.
    expect(await says('750', '200', waits)).toMatchObject({
      refused: 'next.pay_short',
      words: expect.stringMatching(/^There is less to pay with than a moment ago/),
    });
    expect(await says('300', '200', waits)).toMatchObject({ have: { before: '300', after: '0' } });
    // The $200 are there now, and it still hasn't paid: with too little for both it gives way.
    const told = { savings: { ...savings, worth: '300' }, moves: [], coming: '0', spokenFor: '400' };
    expect(await says('300', '400', told)).toMatchObject({ have: { before: '300', after: '0' } });
    expect(await says('400', '400', told)).toMatchObject({ have: { after: '0' } });
  });
  // Catches: a payment whose own money stands in its way: looked at again after a no at the wallet, after a lost answer, or in a page that was loaded anew.
  it('never counts a payment’s own need against it when it is reviewed again', async () => {
    const savings = { ...savingsNow.on.savings!, worth: '300', canLeaveNow: '300' },
      pays = toSign(1).typedData.message['nonce']!,
      says = async (spokenBy: SavingsNow['spokenBy']) =>
        (await reviewed(withSavings(there, { wallet: { free: '220' }, fresh: on('220', { savings, spokenFor: '20', spokenBy }) }))).have;
    expect(await says([{ pays, need: '20' }])).toMatchObject({ before: '220' });
    // It is another one's, nobody said whose, or an older service doesn't say it: then it isn't this one's.
    for (const by of [[{ pays: `0x${'e'.repeat(64)}`, need: '20' }], [], null, undefined])
      expect(await says(by)).toMatchObject({ before: '200' });
  });
  // Catches: $20 that another payment needs, offered to this one because the page thought that the service still kept its own (#21514).
  it.each([
    ['it was still on its way when the page stopped waiting', fills[1], 'next.savings_slow'],
    ['its answer was lost', null, 'next.uncertain'],
  ] as const)('leaves to another payment all it needs once this one’s own is over: %s', async (_what, bring, code) => {
    const savings = { ...savingsNow.on.savings!, worth: '300', canLeaveNow: '300' },
      pays = toSign(1).typedData.message['nonce']!,
      other = { pays: `0x${'e'.repeat(64)}`, need: '20' },
      fresh = { ...on('220', { savings, spokenFor: '20', spokenBy: [other] }) },
      says = (now: Partial<SavingsNow>) => Object.assign(fresh, { asOf: { block: '9', at: new Date().toISOString() }, ...now }),
      s = withSavings(bring, { wallet: { free: '220' }, fresh });
    s.pace.ms = 25_000;
    const first = await reviewed(s);
    expect(first.have).toMatchObject({ before: '200' });
    expect(await s.pay.send(first, [])).toMatchObject({ result: 'refused', code });
    expect(signs(s)).toHaveLength(0);
    // Both are kept now, and only the other one's is out of reach.
    says({ spokenFor: '40', spokenBy: [{ pays, need: '20' }, other] });
    expect((await reviewed(s)).have).toMatchObject({ before: '200' });
    // Its money came later, and the two minutes it is kept are over. The other one still needs its own.
    vi.setSystemTime(Date.now() + 125_000);
    says({ spokenFor: '20', spokenBy: [other] });
    expect((await reviewed(s)).have).toMatchObject({ before: '200' });
  });
  it('makes no review while the savings don’t answer, or when there is less by now', async () => {
    const silent = await withSavings(there, { fresh: null }).pay.review(draft());
    expect(silent).toMatchObject({ refused: 'next.savings_unread' });
    const savings = savingsNow.on.savings!,
      less = on('5', { savings: { ...savings, worth: '10', canLeaveNow: '10' } });
    expect(await withSavings(there, { fresh: less }).pay.review(draft())).toMatchObject({ refused: 'next.pay_short' });
  });
  // Catches: "Your wallet has $5.00" and not a word about $800 in savings, because their service is down and so isn't among those that run.
  it('says that nobody knows what the savings can add while their service is away, and nothing to somebody who has none', () => {
    const s = withSavings(there),
      [runs, away] = [box<boolean | null>(true), box<boolean | null>(false)],
      now = () => known(s.pay.now.read()),
      said = { read: () => ({ is: 'unknown', why: 'away' }) as const, watch: () => () => undefined };
    s.saves.set(false);
    pageSession.commit({
      userId: '11111111-1111-4111-8111-111111111111',
      accessToken: 't',
      expiresAt: new Date(NOW + 3_600_000).toISOString(),
    });
    joinsSavings({ runs, away, said });
    try {
      runs.set(false);
      expect(now()).not.toHaveProperty('saved');
      away.set(true);
      expect(now()).toMatchObject({ most: '5', saved: null });
      away.set(null);
      expect(now()).toMatchObject({ most: '5', saved: null });
      // The first answer is still on its way.
      runs.set(null);
      expect(now()).not.toHaveProperty('saved');
    } finally {
      joinsSavings(null);
      pageSession.clear();
    }
  });
  it('says what savings keep in the wallet, and not while they are frozen and move nothing by themselves', () => {
    const s = withSavings(there),
      refills = (more: Partial<SavingsNow>) => (s.saved.set(on('5', more)), known(s.pay.now.read()).refills);
    expect(refills({})).toEqual({ to: '200', least: '10' });
    expect(refills({ held: 'frozen' })).toBeUndefined();
    expect(refills({ held: 'unanswered' })).toBeUndefined();
  });
  // Catches: savings that nobody can pay with because the network had no block for a while, and ones still counted on long after they last answered.
  it('counts on the savings by when they answered, not by when the network last had a block', () => {
    const s = withSavings(there);
    s.saved.set({ ...on('5'), asOf: { block: '1', at: new Date(NOW - 600_000).toISOString() } });
    expect(known(s.pay.now.read()).saved).toBe(savingsNow.on.savings!.canLeaveNow);
  });
  // Catches: "$528.00 to pay with" down to $458.00 for some seconds, while $70 had left savings and the wallet was still told as before (#21534).
  it('says all of it while only the savings know that some came back', () => {
    const s = withSavings(there),
      savings = savingsNow.on.savings!,
      [then, now] = [new Date(Date.now() - 4_000).toISOString(), new Date().toISOString()],
      says = (free: string, freeAt: string | undefined) => {
        s.list.set({ ...emptyOverview, held: '0', free, freeAt });
        const read = s.pay.now.read();
        return 'value' in read ? [read.value.most, read.value.saved] : null;
      },
      left = { ...savings, worth: '430', canLeaveNow: '430' };
    s.saved.set({ ...on('100', { savings: left }), asOf: { block: '2', at: now } });
    expect(says('30', then)).toEqual(['530', '430']);
    expect(says('100', now)).toEqual(['530', '430']);
    // They paid $70 after the savings were read: it is gone, and nothing makes up for it.
    expect(says('30', new Date(Date.now() + 2_000).toISOString())).toEqual(['460', '430']);
    // Before that it is on its way, and in neither of the two. The review counts it, and so does the line.
    const sending = { ...savingsNow.on.moves[0]!, way: 'out', state: 'sending', final: false, amount: '70' } as const,
      flies = (spokenFor: string | null, wallet: Partial<SavingsNow> = {}) =>
        s.saved.set({
          ...on('30', { savings: { ...left, worth: '500' }, moves: [sending], spokenFor, coming: '70', freeAt: now, ...wallet }),
          asOf: { block: '2', at: now },
        });
    flies('0');
    expect(says('30', now)).toEqual(['530', '500']);
    // The wallet has it already, and the savings don't know yet: once, also when a part was paid with in the same moment.
    const later = new Date(Date.now() + 2_000).toISOString();
    expect(says('100', later)).toEqual(['530', '430']);
    expect(says('60', later)).toEqual(['490', '430']);
    // Another payment waits for it, or nobody can say.
    for (const others of ['70', null]) {
      flies(others);
      expect(says('30', now)).toEqual(['460', '430']);
    }
    // The wallet has it, and the move still stands as on its way: the service reads the two a moment apart, and says that nothing more is to come.
    flies('0', { free: '100', coming: '0' });
    expect(says('100', now)).toEqual(['530', '430']);
    expect(says('30', then)).toEqual(['530', '430']);
    // It came, and more than that was paid with it, all since the savings were read.
    flies('0');
    expect(says('10', later)).toEqual(['440', '430']);
    // Nobody can say it, or the service is an older one that doesn't.
    for (const coming of [null, undefined]) {
      flies('0', { coming });
      expect(says('30', now)).toEqual(['460', '430']);
    }
    s.saved.set({ ...on('100', { savings: left }), asOf: { block: '2', at: now } });
    // A service that doesn't say when: rather too little than money that isn't there.
    expect(says('30', undefined)).toEqual(['460', '430']);
  });
  it('leaves them alone when the wallet has enough', async () => {
    const s = withSavings(there);
    s.list.set({ ...emptyOverview, held: '0', free: '20' });
    const r = await reviewed(s);
    expect(r.have).toMatchObject({ before: '20' });
    expect((await s.pay.send(r, [])).result).toBe('accepted');
    expect(s.calls.find((c) => c.path === '/v1/sends')?.body).not.toHaveProperty('savingsFirst');
    expect(asked(s)).toHaveLength(0);
  });
});

describe('paying somebody', () => {
  it('uses one payment for a proposed draft reviewed on two devices, and still needs the ordinary confirmation', async () => {
    const assistantJob = '52a39e5e-45f0-4a08-84d3-184d43e12345';
    for (const opened of [7, 19]) {
      const s = stand();
      expect((await reviewed(s, draft({ assistantJob, opened }))).id).toBe(assistantJob);
      expect(s.calls.find((c) => c.path === '/v1/sends')?.body).toMatchObject({
        id: assistantJob,
        to: 'nina',
        amount: '20',
        note: 'Pizza',
      });
      expect(signs(s)).toHaveLength(0);
    }
    expect((await reviewed(stand())).id).not.toBe(assistantJob);
  });
  it('goes out once, however often it is pressed, and a lost answer is only asked for', async () => {
    const s = stand((c, n) =>
        c.path.endsWith('/sign')
          ? LOST
          : c.path.startsWith('/v1/outcomes/')
            ? n < 2
              ? LOST
              : { ok: true, data: outcomes.on_its_way }
            : c.path.startsWith('/v1/payments/')
              ? { ok: true, data: payment(1, 'sending', { id: c.path.split('/')[3]! }) }
              : null,
      ),
      r = await reviewed(s);
    const [one, two] = await Promise.all([s.pay.send(r, []), s.pay.send(r, [])]);
    expect([one, two].map((o) => o.result)).toEqual(['accepted', 'accepted']);
    expect(s.sign).toHaveBeenCalledTimes(1);
    expect(signs(s)).toHaveLength(1);
    // Its id stays until the answer is final, also over a reload.
    expect(known(s.waits.read())).toMatchObject([{ id: r.id, heard: true }]);
    s.list.set({ ...emptyOverview, sent: [payment(1, 'paid', { id: r.id })] });
    expect(known(s.pay.items.read())).toMatchObject([{ id: r.id, state: 'arrived', final: true }]);
    // The same form reviewed again is the same payment.
    await reviewed(s);
    expect(new Set(s.calls.filter((c) => c.path === '/v1/sends').map((c) => c.body['id'])).size).toBe(1);
  });

  // Catches: a second payment after a lost answer, and one that a reload forgets.
  it('is not certain until the service says so, also after a reload, and only what it hasn’t got can be tried again', async () => {
    const s = stand((c) => (c.path.endsWith('/sign') || c.path.startsWith('/v1/outcomes/') ? LOST : null)),
      r = await reviewed(s);
    expect(await s.pay.send(r, [])).toMatchObject({ result: 'unanswered', item: r.id });
    expect(await s.pay.send(r, [])).toMatchObject({ result: 'unanswered', item: r.id });
    expect(signs(s)).toHaveLength(1);
    // Everything of the page is gone, and its service doesn't even run at the moment.
    const after = stand(undefined, overview, s.waits),
      it = () => known(after.pay.items.read()).find((x) => x.id === r.id);
    after.runs.set(false);
    expect(known(after.pay.here.read())).toBe(true);
    expect(it()).toMatchObject({ state: 'unsure', may: [], who: { handle: 'nina' }, amount: '20' });
    // It isn't there, but it can still be on its way to it.
    after.one.set({ ok: true, data: outcomes.unsigned });
    expect(it()).toMatchObject({ state: 'unsure', may: [] });
    s.waits.set(known(s.waits.read()).map((w) => ({ ...w, sentAt: w.sentAt - 60_000 })));
    // Nothing left so far, and until its end the first one can still come in.
    expect(it()).toMatchObject({ state: 'not there', may: ['again', 'drop'], final: false, ends: r.ends });
    after.one.set({ ok: false, reason: 'unreachable', message: '' });
    expect(it()).toMatchObject({ state: 'unsure', may: [] });
    after.one.set({ ok: true, data: outcomes.on_its_way });
    expect(it()).toMatchObject({ state: 'unsure', may: [], final: false });
    after.one.set({ ok: true, data: outcomes.arrived });
    expect(it()).toMatchObject({ state: 'arrived', may: [], final: false });
    after.one.set({ ok: true, data: outcomes.stopped });
    expect(it()).toMatchObject({ state: 'never left', may: [], final: true });
    // Somebody else at this browser sees nothing of it.
    after.user.set('kim');
    expect(after.pay.items.read().is).toBe('loading');
  });

  // Catches: "nobody can say yet" for an hour about a payment that the service says it hasn't got, because the same answer again tells no newer time.
  it('offers it again as soon as the service has said, a while after the press, that it hasn’t got it', async () => {
    const s = stand((c) => (c.path.endsWith('/sign') || c.path.startsWith('/v1/outcomes/') ? LOST : null)),
      r = await reviewed(s);
    await s.pay.send(r, []);
    vi.useFakeTimers({ now: NOW });
    reads = (key, load, everyMs) => read(key, load, everyMs);
    const after = stand(undefined, overview, s.waits),
      it = () => known(after.pay.items.read()).find((x) => x.id === r.id),
      stop = after.pay.items.watch(() => undefined),
      asked = () => after.calls.filter((c) => c.path.startsWith('/v1/outcomes/')).length;
    await vi.advanceTimersByTimeAsync(12_000);
    // It has said so, but the first one can still be on its way to it.
    expect(asked()).toBeGreaterThan(1);
    expect(it()).toMatchObject({ state: 'unsure', may: [] });
    await vi.advanceTimersByTimeAsync(16_000);
    expect(it()).toMatchObject({ state: 'not there', may: ['again', 'drop'], final: false });
    stop();
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    expect(await after.pay.again(r.id)).toMatchObject({ result: 'accepted' });
    expect(signs(after)).toHaveLength(1);
    expect(after.sign).not.toHaveBeenCalled();
  });

  it('says that it never arrived where the door says so, and the next hold sends the same signature', async () => {
    const s = stand((c, n) =>
        c.path.endsWith('/sign') && n === 1
          ? { ok: false, reason: 'error', status: 503, message: 'TEST', code: 'edge.upstream_unwired' }
          : null,
      ),
      r = await reviewed(s);
    expect(await s.pay.send(r, [])).toMatchObject({ result: 'refused', code: 'next.never_arrived' });
    expect(known(s.waits.read())).toMatchObject([{ id: r.id, never: true }]);
    expect(await s.pay.send(r, [])).toEqual({ result: 'accepted', item: r.id });
    expect(known(s.waits.read())).toMatchObject([{ id: r.id, heard: true }]);
    expect(s.sign).toHaveBeenCalledTimes(1);
    expect(new Set(signs(s).map((c) => JSON.stringify(c))).size).toBe(1);
  });

  // Catches: "Not certain yet, don’t pay it a second time" for good about a payment that was turned down after the page had closed.
  it('says why it was turned down when that comes later, and the same signature can go again or they pay something else', async () => {
    let says: ApiResult<unknown> | null = null;
    const s = stand((c) => (c.path.startsWith('/v1/outcomes/') ? says : null)),
      r = await reviewed(s),
      it = () => known(s.pay.items.read()).find((x) => x.id === r.id),
      at = (ms: number, data: Outcome) => ({
        ok: true as const,
        data: { ...data, id: r.id, asOf: new Date(Date.now() + ms).toISOString() },
      });
    expect(await s.pay.send(r, [])).toEqual({ result: 'accepted', item: r.id });
    expect(it()).toMatchObject({ state: 'on its way' });
    // What was read before it had this signature is about an earlier one.
    s.one.set(at(-1_000, outcomes.refused));
    expect(it()).toMatchObject({ state: 'on its way' });
    const no = at(1_000, outcomes.refused);
    s.one.set(no);
    says = no;
    expect(it()).toMatchObject({ state: 'never left', may: ['again'], final: false, refused: expect.stringContaining('24 hours') });
    s.list.set({ ...emptyOverview, sent: [payment(1, 'to_sign', { id: r.id })] });
    expect(it()).toMatchObject({ state: 'never left', may: ['again'] });
    // Nothing of it is open, so nobody is warned of it before they pay the same person less.
    expect((await reviewed(s, draft({ amount: '5' }))).open).toEqual([]);
    expect(await s.pay.again(r.id)).toEqual({ result: 'accepted', item: r.id });
    expect(signs(s)).toHaveLength(2);
    expect(s.sign).toHaveBeenCalledTimes(1);
    // The no from before is still the last that was read.
    s.one.set(at(-1_000, outcomes.refused));
    expect(it()).not.toMatchObject({ state: 'never left' });
  });

  // Catches: a second try that is a second payment, should the first request come in late after all.
  it('tries again with the very same request, also after a reload, and never signs or makes a new one', async () => {
    const s = stand((c) => (c.path.endsWith('/sign') || c.path.startsWith('/v1/outcomes/') ? LOST : null)),
      r = await reviewed(s);
    await s.pay.send(r, []);
    const first = signs(s)[0]!;
    const after = stand(undefined, overview, s.waits);
    // Still on its way for all anybody knows: nothing goes out.
    expect(await after.pay.again(r.id)).toMatchObject({ result: 'unanswered', item: r.id });
    expect(signs(after)).toEqual([]);
    s.waits.set(known(s.waits.read()).map((w) => ({ ...w, sentAt: w.sentAt - 60_000 })));
    const both = await Promise.all([after.pay.again(r.id), after.pay.again(r.id)]);
    expect(both).toEqual([
      { result: 'accepted', item: r.id },
      { result: 'accepted', item: r.id },
    ]);
    expect(signs(after)).toEqual([first]);
    expect(after.sign).not.toHaveBeenCalled();
    expect(after.calls.filter((c) => c.path === '/v1/sends')).toEqual([]);
    expect(known(after.waits.read())).toMatchObject([{ id: r.id, heard: true }]);
  });
  it('takes the first one when that came in late after all', async () => {
    const s = stand((c) => (c.path.endsWith('/sign') || c.path.startsWith('/v1/outcomes/') ? LOST : null)),
      r = await reviewed(s);
    await s.pay.send(r, []);
    s.waits.set(known(s.waits.read()).map((w) => ({ ...w, sentAt: w.sentAt - 60_000 })));
    const after = stand(
      (c) =>
        c.path.startsWith('/v1/outcomes/')
          ? { ok: true, data: outcomes.on_its_way }
          : c.method === 'GET'
            ? { ok: true, data: payment(1, 'sending', { id: r.id }) }
            : null,
      emptyOverview,
      s.waits,
    );
    expect(await after.pay.again(r.id)).toEqual({ result: 'accepted', item: r.id });
    expect(signs(after)).toEqual([]);
  });
  it('makes what the service no longer knows with the same id, and sends it only for the very words that were signed', async () => {
    for (const other of [false, true]) {
      const s = stand((c) => (c.path.endsWith('/sign') || c.path.startsWith('/v1/outcomes/') ? LOST : null)),
        r = await reviewed(s);
      await s.pay.send(r, []);
      s.waits.set(known(s.waits.read()).map((w) => ({ ...w, sentAt: w.sentAt - 60_000 })));
      const gone = { ok: false, reason: 'error', status: 404, message: '', code: 'personal_pay.not_found' } as const,
        after = stand(
          (c, n) =>
            c.path.endsWith('/sign') && n === 1
              ? gone
              : other && c.path === '/v1/sends'
                ? { ok: true, data: { payment: payment(1, 'to_sign', { id: r.id }), toSign: [word('20', { validBefore: '1798800000' })] } }
                : null,
          overview,
          s.waits,
        );
      expect(await after.pay.again(r.id)).toMatchObject({ result: other ? 'refused' : 'accepted' });
      expect(after.calls.find((c) => c.path === '/v1/sends')?.body).toEqual(s.calls.find((c) => c.path === '/v1/sends')?.body);
      expect(new Set(signs(after).map((c) => JSON.stringify(c)))).toEqual(new Set([JSON.stringify(signs(s)[0])]));
      expect(signs(after)).toHaveLength(other ? 1 : 2);
      expect(after.sign).not.toHaveBeenCalled();
    }
  });

  /** Nothing in here takes time, so after this many turns whatever was going to happen has. */
  const settled = async (): Promise<void> => {
    for (let i = 0; i < 100; i++) await Promise.resolve();
  };
  const left = (s: ReturnType<typeof stand>) => s.calls.filter((c) => c.path.endsWith('/leave')).map((c) => c.path.split('/')[3]);
  // Catches: "it may still go out" on every other device for an hour, about a payment that somebody only looked at.
  it('drops what was only looked at, also when they went back before it was read, and makes it anew when they come again', async () => {
    let letGo: () => void = () => undefined;
    const slow = new Promise<void>((go) => (letGo = go)),
      s = stand((c) =>
        c.path.endsWith('/leave')
          ? slow.then((): ApiResult<unknown> => ({ ok: true, data: { ...outcomes.never_came, id: c.path.split('/')[3]! } }))
          : null,
      ),
      r = await reviewed(s);
    s.pay.leave(draft());
    await vi.waitFor(() => expect(left(s)).toEqual([r.id]));
    // Back in the form and on again: it waits until the old one is dropped, or the new one would go with it.
    const anew = s.pay.review(draft());
    await Promise.resolve();
    expect(s.calls.filter((c) => c.path === '/v1/sends')).toHaveLength(1);
    letGo();
    expect(await anew).toMatchObject({ id: r.id });
    expect(s.calls.filter((c) => c.path === '/v1/sends')).toHaveLength(2);
    // Gone before there was an answer.
    s.pay.leave(draft());
    const early = s.pay.review(draft({ amount: '3' }));
    s.pay.leave(draft({ amount: '3' }));
    const other = await early;
    await vi.waitFor(() => expect(left(s)).toEqual([r.id, r.id, (other as PayReviewed).id]));
    // Left twice is once, and what nobody reviewed here is nobody's to drop.
    s.pay.leave(draft());
    s.pay.leave(draft({ amount: '9' }));
    await settled();
    expect(left(s)).toHaveLength(3);
    expect(s.sign).not.toHaveBeenCalled();
  });
  // Catches: a payment that was signed, dropped by the page that closes after the hold, so that no list knows of what is on its way.
  it('never drops what may have been signed, nor what somebody else asked for or another device made', async () => {
    for (const answer of ['taken', 'lost'] as const) {
      let signs_: (x: SignResult) => void = () => undefined;
      const s = stand((c) => (answer === 'lost' && (c.path.endsWith('/sign') || c.path.startsWith('/v1/outcomes/')) ? LOST : null)),
        r = await reviewed(s);
      s.sign.mockImplementationOnce(() => new Promise((go) => (signs_ = go)));
      const sent = s.pay.send(r, []);
      await vi.waitFor(() => expect(s.sign).toHaveBeenCalled());
      // In the middle of the hold.
      s.pay.leave(draft());
      await settled();
      expect(left(s)).toEqual([]);
      signs_({ status: 'signed', signature: SIG });
      expect((await sent).result).toBe(answer === 'lost' ? 'unanswered' : 'accepted');
      await settled();
      expect(left(s)).toEqual([]);
      expect(known(s.waits.read())).toMatchObject([{ id: r.id }]);
    }
    const s = stand(undefined, { ...emptyOverview, sent: [payment(1, 'to_sign')] });
    await s.pay.review({ do: 'answer', item: payment(1, 'to_sign').id });
    s.pay.leave({ do: 'answer', item: payment(1, 'to_sign').id });
    await settled();
    expect(left(s)).toEqual([]);
  });
  it('drops it when the wallet was asked and they said no, and went back', async () => {
    const s = stand(),
      r = await reviewed(s);
    s.sign.mockResolvedValueOnce({ status: 'rejected' } as SignResult);
    expect((await s.pay.send(r, [])).result).toBe('refused');
    s.pay.leave(draft());
    await vi.waitFor(() => expect(left(s)).toEqual([r.id]));
  });

  // Catches: somebody who signs, and only then hears that it is more than may leave in a day.
  it('says before anybody signs what the limit of a day still lets go, and when more of it fits', async () => {
    const s = stand(),
      from = new Date(Date.now() + 90 * 60_000).toISOString(),
      day = { limited: true, left: '300', frees: [{ from, amount: '700' }] };
    s.list.set({ ...emptyOverview, held: '0', free: '5000', day });
    const words = (amount: string) => s.pay.look(draft({ amount })).map((x) => x.words);
    expect(words('300')).toEqual([]);
    expect(words('300.01')).toEqual([expect.stringMatching(/^Your limit lets \$300\.00 go now, and \$700\.00 more from .*\d\d:\d\d\.$/)]);
    // The limit comes before what isn't in the wallet: bringing more wouldn't help.
    expect(words('5000.01')).toEqual(words('300.01'));
    s.list.set({ ...emptyOverview, held: '0', free: '200', day });
    expect(words('200.01')).toEqual(['Your wallet has $200.00.']);
    const raise = { to: '5000', next: null };
    s.list.set({ ...emptyOverview, held: '0', free: '5000', day: { ...day, raise } });
    expect(words('1500')).toEqual([expect.stringMatching(/\. You can raise it to \$5,000\. That counts 24 hours after you ask\.$/)]);
    expect(words('5000.01')[0]).not.toMatch(/raise/);
    expect(known(s.pay.now.read()).today?.raise).toEqual({ to: '5000', waits: null });
    // Catches: "$700.00 more in 72 h" under what was signed for two days, and no word on why it counts longer than the 24 hours of the limit.
    const late = new Date(Date.now() + 72 * 3_600_000).toISOString();
    s.list.set({ ...emptyOverview, held: '0', free: '5000', day: { ...day, limit: '1000', frees: [{ from: late, amount: '700' }] } });
    expect(words('300.01')).toEqual([
      expect.stringMatching(
        /^Your limit lets \$300\.00 go now, and \$700\.00 more from \d+ .+, \d\d:\d\d\. A signed payment counts until its signature runs out, and 24 hours more\.$/,
      ),
    ]);
    expect(known(s.pay.now.read()).today).toMatchObject({ left: '300', limit: '1000' });
    s.list.set({ ...emptyOverview, held: '0', free: '5000', day: { ...day, left: '0' } });
    expect(words('1')).toEqual([expect.stringMatching(/^Your limit lets nothing more go now\. It lets \$700\.00 from /)]);
    // Catches: "$9,014.90 of it can leave now" in Money beside that sentence: every screen says it in the same words.
    expect(known(s.pay.now.read()).keeps).toEqual({ left: '0', words: words('1')[0] });
    for (const none of [{ limited: false, left: null, frees: [] }, null, undefined]) {
      s.list.set({ ...emptyOverview, held: '0', free: '5000', day: none });
      expect(words('5000')).toEqual([]);
      expect(known(s.pay.now.read()).today).toBeUndefined();
    }
  });

  // Catches: an outage of some seconds told as if somebody had stopped payments, and then "You can spend now $0.00" beside a full wallet.
  it('says apart that payments can’t be reached and that they are stopped', () => {
    const s = stand(),
      { standing } = emptyOverview,
      away = () => known(s.pay.now.read()).away;
    s.list.set({ ...emptyOverview, standing: { ...standing, service: 'on', seesNetwork: true } });
    expect(known(s.pay.now.read()).off).toBeNull();
    expect(away()).toBeUndefined();
    s.runs.set(false);
    expect(away()).toBe(true);
    s.runs.set(true);
    s.list.set({ ...emptyOverview, standing: { ...standing, service: 'on', seesNetwork: false } });
    expect(away()).toBe(true);
    s.list.set({ ...emptyOverview, standing: { ...standing, service: 'off', seesNetwork: false } });
    expect(known(s.pay.now.read()).off).toMatch(/are stopped/);
    expect(known(s.pay.now.read()).halted).toBeUndefined();
    expect(away()).toBeUndefined();
    // Paused for everybody: said before they fill anything in, and not as if it couldn't be reached.
    s.list.set({ ...emptyOverview, standing: { ...standing, service: 'on', seesNetwork: true, stopped: true } });
    expect(known(s.pay.now.read())).toMatchObject({ off: expect.stringMatching(/paused for everybody/), halted: true });
    expect(away()).toBeUndefined();
  });

  // Catches: "Your limit lets $600 go from tomorrow" to somebody who stopped payments, or a no about the amount before it.
  it('says before any amount that they stopped payments, and nothing of a limit', () => {
    const s = stand(),
      frees = [{ from: new Date(Date.now() + 90 * 60_000).toISOString(), amount: '700' }];
    s.list.set({ ...emptyOverview, held: '0', free: '50', day: { limited: true, left: '0', frees, off: true } });
    for (const amount of ['1', '5000'])
      expect(s.pay.look(draft({ amount }))).toEqual([{ field: 'account', words: STOPPED, weight: 'stops' }]);
    expect(known(s.pay.now.read())).toMatchObject({ stopped: true, keeps: { left: '0', words: STOPPED } });
    expect(known(s.pay.now.read()).today).toBeUndefined();
    s.list.set({ ...emptyOverview, held: '0', free: '50', day: { limited: true, left: '100', frees: [], off: false } });
    expect(s.pay.look(draft({ amount: '1' }))).toEqual([]);
  });

  // Catches: a payment taken off twice, or not at all, because the wallet and what is signed away were read at two moments (#20440).
  it('has one figure for what can be paid with, and takes off what was confirmed a moment ago', async () => {
    const s = stand((c) => (c.path.endsWith('/sign') || c.path.startsWith('/v1/outcomes/') ? LOST : null)),
      most = () => known(s.pay.now.read()).most;
    s.list.set({ ...emptyOverview, held: '3', free: '97' });
    expect(most()).toBe('97');
    expect(known(s.pay.now.read()).promised).toBe('3');
    // and where those dollars lie: on another network nobody is paid by name (#20463)
    expect(known(s.pay.now.read()).chainId).toBe(emptyOverview.standing.chainId);
    s.list.set({ ...emptyOverview, held: '0', free: null });
    expect(most()).toBeNull();
    expect(known(s.pay.now.read()).promised).toBeUndefined();
    s.list.set({ ...emptyOverview, held: '0', free: '100' });
    const r = await reviewed(s);
    expect(r.have).toEqual({ before: '100', after: '80' });
    // Only looked at: all of it is there.
    expect(most()).toBe('100');
    await s.pay.send(r, []);
    // Confirmed, and the service hasn't said anything of it yet.
    expect(most()).toBe('80');
    s.list.set({ ...emptyOverview, held: '20', free: '80', sent: [payment(1, 'sending', { id: r.id, amount: '20' })] });
    expect(most()).toBe('80');
    // It hasn't got it, so the money is there, and trying again is the same payment.
    s.list.set({ ...emptyOverview, held: '0', free: '100' });
    s.waits.set(known(s.waits.read()).map((w) => ({ ...w, sentAt: w.sentAt - 60_000 })));
    s.one.set({ ok: true, data: outcomes.unsigned });
    expect(most()).toBe('100');
  });

  // Catches: "Stopping" for minutes without a word of how long that is, and a promise of a time where the network stood still.
  it('says how long stopping usually takes on this network, and nothing where nobody can say', () => {
    const stops = (settlesIn: number | null | undefined) =>
      itemsOf(
        { ...emptyOverview, repeats: [repeats[2]!, repeats[1]!], standing: { ...emptyOverview.standing, settlesIn } },
        () => null,
      ).map((x) => [x.state, x.settles]);
    const both = (settles?: number) =>
      expect.arrayContaining([
        ['stopping', settles],
        ['runs', undefined],
      ]);
    expect(stops(320)).toEqual(both(6));
    expect(stops(12)).toEqual(both(1));
    for (const unknown of [null, undefined, -5, 90_000]) expect(stops(unknown)).toEqual(both());
  });

  // Catches: 5 to Nina twice, because the answer got lost and the person started afresh, here or on another device of theirs.
  it('shows what is still open towards the same person before anything is signed, also from another device', async () => {
    const theirs = payment(1, 'to_sign', {
        id: '00000000-0000-4000-8000-00000000abcd',
        to: payment(2, 'sending').to,
        payBefore: new Date(Date.now() + 3e6).toISOString(),
      }),
      s = stand(undefined, { ...emptyOverview, sent: [theirs] }),
      r = await reviewed(s);
    expect(r.open).toMatchObject([{ id: theirs.id, state: 'not there', may: ['finish', 'drop'], ends: Date.parse(theirs.payBefore) }]);
    expect(await s.pay.send(r, [])).toMatchObject({ result: 'refused', code: 'next.one_is_open' });
    expect(s.sign).not.toHaveBeenCalled();
    // It stands in no list, because most of the time somebody only looked at a review there.
    expect(known(s.pay.items.read())).toEqual([]);
    expect(known(s.pay.elsewhere.read())).toMatchObject([{ id: theirs.id }]);
    expect(await s.pay.send(r, ['pay anyway'])).toMatchObject({ result: 'accepted' });
    // Somebody else, or its own review once more, has nothing open.
    expect((await reviewed(s, draft({ to: { handle: 'kim', was: null, lastPaid: null } }))).open).toEqual([]);
  });
  it('shows its own unanswered one too, after a reload, and never one that was only looked at here', async () => {
    const s = stand((c) => (c.path.endsWith('/sign') || c.path.startsWith('/v1/outcomes/') ? LOST : null)),
      first = await reviewed(s);
    await s.pay.send(first, []);
    const looked = payment(1, 'to_sign', {
      id: '00000000-0000-4000-8000-00000000beef',
      payBefore: new Date(Date.now() + 3e6).toISOString(),
    });
    s.made.set([...known(s.made.read()), { id: looked.id, ends: Date.now() + 3e6 }]);
    const after = stand(undefined, { ...emptyOverview, sent: [looked] }, s.waits, s.made),
      again = await reviewed(after, draft({ opened: 8 }));
    expect(again.id).not.toBe(first.id);
    expect(again.open).toMatchObject([{ id: first.id, state: 'unsure' }]);
    // The same payment opened again isn't a second one.
    expect((await reviewed(after)).open).toEqual([]);
  });

  // Catches: somebody who signs out while a payment has no answer, comes back, finds nothing of it here, and pays it a second time.
  it('finds what had no answer again after a sign-out, and asks before the same person is paid once more', async () => {
    const s = stand((c) => (c.path.endsWith('/sign') || c.path.startsWith('/v1/outcomes/') ? LOST : null)),
      first = await reviewed(s);
    expect((await s.pay.send(first, [])).result).toBe('unanswered');
    // Nothing is left here, and the service knows of it without a signature.
    const its = payment(1, 'to_sign', { id: first.id, payBefore: new Date(Date.now() + 3e6).toISOString() }),
      words = word(its.amount, { validBefore: String(Math.floor(Date.parse(its.payBefore) / 1000)) }),
      after = stand(
        (c) => (c.path === `/v1/payments/${first.id}/words` ? { ok: true, data: { payment: its, paidTo, toSign: [words] } } : null),
        { ...emptyOverview, sent: [its] },
      ),
      again = await reviewed(after, draft({ opened: 8 }));
    expect(again.open).toMatchObject([{ id: first.id, state: 'not there', may: ['finish', 'drop'] }]);
    expect(await after.pay.send(again, [])).toMatchObject({ result: 'refused', code: 'next.one_is_open' });
    expect(after.sign).not.toHaveBeenCalled();
    // Going on with it is the same payment: the same id and the same number, which the token takes once.
    const same = await reviewed(after, { do: 'answer', item: first.id });
    expect(same.id).toBe(first.id);
    expect(await after.pay.send(same, [])).toMatchObject({ result: 'accepted' });
    expect(signs(after).map((c) => c.path)).toEqual([`/v1/payments/${first.id}/sign`]);
    const numbers = [s, after].map(({ sign }) => JSON.stringify(sign.mock.calls).match(/"nonce":"0x[0-9a-f]{64}"/g));
    expect(numbers[0]).toHaveLength(1);
    expect(numbers[1]).toEqual(numbers[0]);
  });

  // Catches: a link that was confirmed and had no answer, gone from everywhere after a sign-out, so that its money is put aside a second time.
  it('finds a link that has no answer again too, for as long as it can still be paid in, and no other link', () => {
    const now = Date.now(),
      at = (ms: number): string => new Date(now + ms).toISOString(),
      made = (id: string, more: Partial<(typeof links)[number]>) => ({
        ...links.find((l) => l.from.me)!,
        state: 'to_sign' as const,
        id: `00000000-0000-4000-8000-0000000000${id}`,
        createdAt: at(-60_000),
        openUntil: at(7 * 86_400_000),
        ...more,
      }),
      mine = made('01', {}),
      s = stand(undefined, {
        ...emptyOverview,
        links: [
          mine,
          made('02', { createdAt: at(-3_700_000) }),
          made('03', { state: 'open' }),
          made('04', { from: { handle: 'nina', handleThen: null, me: false } }),
        ],
      });
    expect(known(s.pay.elsewhere.read())).toMatchObject([
      { id: mine.id, kind: 'link', who: null, amount: mine.amount, state: 'not there', final: false, ends: now + 3_540_000 },
    ]);
    // One that was only looked at in this browser isn't told.
    s.made.set([{ id: mine.id, ends: now + 1e6 }]);
    expect(known(s.pay.elsewhere.read())).toEqual([]);
  });
  // Catches: one that repeats and never started, still told weeks later as if it could, and with no way to put it away.
  it('tells of one that repeats and was never confirmed until the end of its first time, and lets them leave it', async () => {
    const day = 86_400_000,
      at = Date.now(),
      each = repeats[1]!.payments.map((p, n) => ({
        ...p,
        payment: { ...p.payment, state: 'to_sign' as const, payBefore: new Date(at + (n + 1) * day).toISOString() },
      })),
      never = { ...repeats[1]!, state: 'to_sign' as const, payments: each },
      s = stand((c) => (c.path.endsWith('/leave') ? { ok: true, data: { ...outcomes.never_came, id: never.id } } : null), {
        ...emptyOverview,
        repeats: [never],
      });
    expect(each.length).toBeGreaterThan(1);
    expect(known(s.pay.elsewhere.read())).toMatchObject([
      { id: never.id, kind: 'repeat', state: 'not there', may: ['drop'], ends: at + day },
    ]);
    expect(await s.pay.act(never.id, 'drop')).toEqual({ ok: true });
    expect(left(s)).toEqual([never.id]);
    each[0]!.payment.payBefore = new Date(at - 1000).toISOString();
    expect(known(stand(undefined, { ...emptyOverview, repeats: [never] }).pay.elsewhere.read())).toEqual([]);
  });

  describe('one that was made here and has no answer', () => {
    const DAY = 86_400_000,
      one = repeats[0]!,
      starts = one.payments.map((_, i) => NOW + i * 7 * DAY),
      weekly: typeof one = {
        ...one,
        state: 'to_sign',
        payments: one.payments.map((p, i) => ({
          ...p,
          startsAt: new Date(starts[i]!).toISOString(),
          payment: { ...p.payment, state: 'to_sign', payBefore: new Date(starts[i]! + 3 * DAY).toISOString() },
        })),
      },
      words = starts.map((at, i) =>
        word('10', {
          validAfter: String(Math.floor(at / 1000) - 1),
          validBefore: String(Math.floor((at + 3 * DAY) / 1000)),
          nonce: `0x${String(i + 1).repeat(64)}`,
        }),
      ),
      form = { do: 'repeat', to: draftTo, amount: '10', every: 'week', times: 3, opened: 7 } as const,
      late = (s: ReturnType<typeof stand>) => s.waits.set(known(s.waits.read()).map((w) => ({ ...w, sentAt: w.sentAt - 60_000 }))),
      there = (id: string): Overview => ({ ...emptyOverview, repeats: [{ ...weekly, id }] });

    // Catches: a weekly payment that says three weeks too long that it can still go out, where the other device says it right.
    it('ends with the first time of a repeat, here as on every other device, and can be left', async () => {
      const s = stand((c) =>
          c.path === '/v1/repeats'
            ? { ok: true, data: { repeat: { ...weekly, id: c.body['id'] as string }, paidTo, toSign: words } }
            : c.path.endsWith('/leave')
              ? { ok: true, data: { ...outcomes.never_came, id: c.path.split('/')[3]! } }
              : c.path.endsWith('/sign') || c.path.startsWith('/v1/outcomes/')
                ? LOST
                : null,
        ),
        r = await reviewed(s, form);
      expect(await s.pay.send(r, [])).toMatchObject({ result: 'unanswered' });
      s.list.set(there(r.id));
      s.one.set({ ok: true, data: outcomes.unsigned });
      late(s);
      const here = known(s.pay.items.read()).find((x) => x.id === r.id),
        other = known(stand(undefined, there(r.id)).pay.elsewhere.read()).find((x) => x.id === r.id);
      expect(here).toMatchObject({ state: 'not there', may: ['again', 'drop'], ends: starts[0]! + 3 * DAY });
      expect(other).toMatchObject({ state: 'not there', may: ['drop'], ends: here!.ends });
      expect(await s.pay.act(r.id, 'drop')).toEqual({ ok: true });
      expect(left(s)).toEqual([r.id]);
      expect(known(s.waits.read())).toEqual([]);
      expect(known(s.pay.items.read()).some((x) => x.id === r.id)).toBe(false);
      expect(known(s.pay.elsewhere.read())).toEqual([]);
      expect(await s.pay.again(r.id)).toMatchObject({ result: 'refused', code: 'next.gone' });
      expect(signs(s)).toHaveLength(1);
    });

    // Catches: one that was left and goes out all the same, because its first request was still on its way, found nothing there, and made it once more.
    it('never goes out once it was left, also when its first request is only answered afterwards', async () => {
      let answers: (said: ApiResult<unknown>) => void = () => undefined;
      const s = stand((c) =>
          c.path.endsWith('/sign')
            ? new Promise<ApiResult<unknown>>((go) => (answers = go))
            : c.path.endsWith('/leave')
              ? { ok: true, data: { ...outcomes.never_came, id: c.path.split('/')[3]! } }
              : null,
        ),
        r = await reviewed(s),
        sent = s.pay.send(r, []);
      await vi.waitFor(() => expect(signs(s)).toHaveLength(1));
      s.one.set({ ok: true, data: outcomes.unsigned });
      late(s);
      expect(await s.pay.act(r.id, 'drop')).toEqual({ ok: true });
      answers({ ok: false, reason: 'error', status: 404, message: '', code: 'personal_pay.not_found' });
      expect(await sent).toMatchObject({ result: 'refused', code: 'next.gone' });
      expect(signs(s)).toHaveLength(1);
      expect(s.calls.filter((c) => c.path === '/v1/sends')).toHaveLength(1);
    });

    // Catches: "left" over a payment whose signature got there a moment before, and its only trace in this browser thrown away.
    it('says so when it was sent a moment before they left it, and keeps it', async () => {
      const s = stand((c) =>
          c.path.endsWith('/leave')
            ? { ok: true, data: { ...outcomes.on_its_way, id: c.path.split('/')[3]! } }
            : c.path.endsWith('/sign') || c.path.startsWith('/v1/outcomes/')
              ? LOST
              : null,
        ),
        r = await reviewed(s);
      await s.pay.send(r, []);
      // Nobody can say yet whether it is there, so there is nothing to leave.
      expect(await s.pay.act(r.id, 'drop')).toMatchObject({ refused: 'next.no_answer' });
      expect(left(s)).toEqual([]);
      s.one.set({ ok: true, data: outcomes.unsigned });
      late(s);
      expect(await s.pay.act(r.id, 'drop')).toMatchObject({ refused: 'next.left_late' });
      expect(known(s.waits.read())).toMatchObject([{ id: r.id }]);
    });
  });

  it('offers no second answer to an ask whose payment has no answer yet', async () => {
    const id = itemsOf(overview, () => null).find((x) => x.may.includes('yes'))!.id,
      s = stand(
        undefined,
        overview,
        keptOf<readonly Waiting[]>([
          {
            kind: 'payments',
            id,
            at: id,
            who: 'nina',
            amount: '5',
            note: null,
            sentAt: Date.now(),
            ends: Date.now() + 1e8,
            signatures: [{ id, signature: SIG }],
            made: null,
          },
        ]),
      ),
      it = () => known(s.pay.items.read()).find((x) => x.id === id);
    expect(it()).toMatchObject({ state: 'unsure', may: [] });
    s.one.set({ ok: true, data: outcomes.unsigned });
    s.waits.set(known(s.waits.read()).map((w) => ({ ...w, sentAt: w.sentAt - 60_000 })));
    expect(it()).toMatchObject({ state: 'not there', may: ['again', 'no', 'no for good'] });
  });

  describe('what a freeze kept back', () => {
    const kept = payment(30, 'to_sign', { heldBack: true, can: ['sign'], amount: '20' }),
      before: Waiting = {
        kind: 'payments',
        id: kept.id,
        at: kept.id,
        who: kept.to.handle,
        amount: '20',
        note: null,
        sentAt: NOW - 60_000,
        ends: NOW + 1e8,
        signatures: [{ id: kept.id, signature: `0x${'22'.repeat(65)}` }],
        made: null,
      },
      held = (waits: Waiting[], sign: (n: number) => ApiResult<unknown> | null = () => null) =>
        stand(
          (c, n) =>
            c.path === `/v1/payments/${kept.id}/words`
              ? { ok: true, data: { payment: kept, paidTo, toSign: [word('20')] } }
              : c.path.endsWith('/sign')
                ? sign(n)
                : null,
          { ...emptyOverview, sent: [kept] },
          keptOf<readonly Waiting[]>(waits),
        ),
      its = (s: ReturnType<typeof stand>) => known(s.pay.items.read()).find((x) => x.id === kept.id),
      answer: PayDraft = { do: 'answer', item: kept.id };
    // Catches: the signature from before the freeze sent in the name of a new yes, and a payment that can't be paid because the old one is still written down.
    it('stands in the list, and goes only with a new signature that says so', async () => {
      const s = held([{ ...before, heard: true }]);
      expect(its(s)).toMatchObject({ state: 'not paid', may: ['finish'] });
      const r = await reviewed(s, answer);
      expect(signs(s)).toEqual([]);
      expect(await s.pay.send(r, [])).toMatchObject({ result: 'accepted' });
      expect(s.sign).toHaveBeenCalledTimes(1);
      expect(signs(s).map((c) => c.body)).toEqual([{ signatures: [{ id: toSign(1).id, signature: SIG }], payNow: true }]);
    });
    // Catches: money kept for this very payment counted as missing, so it can't be paid or takes savings along for nothing.
    it('needs nothing beside what the wallet already keeps for it, savings least of all', async () => {
      const at = (more: Partial<Payment>, waits: Waiting[] = []) => {
        const s = held(waits);
        s.list.set({ ...emptyOverview, held: '20', free: '0', sent: [{ ...kept, ...more }] });
        s.saves.set(true);
        s.saved.set({ ...savingsNow.on, asOf: { block: '1', at: new Date().toISOString() }, free: '0' });
        return s;
      };
      const s = at({ setAside: true }, [{ ...before, heard: true }]);
      const r = await reviewed(s, answer);
      expect(r).toMatchObject({ have: { before: '20', after: '0' } });
      expect(r).not.toHaveProperty('saved');
      expect(await s.pay.send(r, [])).toMatchObject({ result: 'accepted' });
      expect(s.calls.find((c) => c.path.endsWith('/words'))?.body).not.toHaveProperty('savingsFirst');
      expect(s.calls.some((c) => c.path === '/v1/fills')).toBe(false);
      // One that nothing is kept for needs them, as any other does.
      const bare = at({});
      await bare.pay.review(answer);
      expect(bare.calls.find((c) => c.path.endsWith('/words'))?.body).toMatchObject({ savingsFirst: true });
    });
    it('pressed twice is one, and without an answer it is that very yes which is asked for again', async () => {
      const s = held([], () => LOST),
        r = await reviewed(s, answer);
      await Promise.all([s.pay.send(r, []), s.pay.send(r, [])]);
      // Nobody knows yet whether it came in, so it isn't offered as unpaid.
      expect(its(s)?.state).toBe('unsure');
      await s.pay.send(r, []);
      expect(s.sign).toHaveBeenCalledTimes(1);
      expect(new Set(signs(s).map((c) => JSON.stringify(c))).size).toBe(1);
      expect(signs(s)[0]!.body).toMatchObject({ payNow: true });
    });
    // Catches: one time of a repeat, paid by itself, taken off their money twice and "On its way" for good, because it stands in no list any more.
    it('a time of a repeat is taken off once after it was paid, and says that it arrived', async () => {
      const run = repeats.find((r) => r.state === 'active')!,
        { time, startsAt } = run.payments[0]!,
        listed = (free: string, more: Partial<Payment>): Overview => ({
          ...emptyOverview,
          free,
          repeats: [
            {
              ...run,
              payments: [
                { time, startsAt, payment: { ...kept, heldBack: undefined, repeatId: run.id, startsAt, ...more } },
                ...run.payments.slice(1),
              ],
            },
          ],
        }),
        s = held([]);
      s.list.set(listed('100', { heldBack: true }));
      await s.pay.send(await reviewed(s, answer), []);
      expect(known(s.pay.now.read()).most).toBe('80');
      s.list.set(listed('80', { state: 'sending', can: ['stop'], paidLate: true }));
      expect(known(s.pay.now.read()).most).toBe('80');
      expect(its(s)?.state).toBe('on its way');
      s.list.set(listed('80', { state: 'arrived', final: true, can: [], paidLate: true }));
      expect(known(s.pay.now.read()).most).toBe('80');
      expect(its(s)).toMatchObject({ state: 'arrived', at: Date.parse(startsAt) });
    });
  });

  it('signs nothing that is another amount, token, network or wallet than what was read', async () => {
    const wrong: Partial<Record<string, ToSign>> = {
      amount: word('21'),
      wallet: word('20', { from: `0x${'9'.repeat(40)}` }),
      token: {
        ...word('20'),
        typedData: { ...word('20').typedData, domain: { ...word('20').typedData.domain, verifyingContract: `0x${'9'.repeat(40)}` } },
      },
      network: { ...word('20'), typedData: { ...word('20').typedData, domain: { ...word('20').typedData.domain, chainId: 1 } } },
      kind: { ...word('20'), typedData: { ...word('20').typedData, primaryType: 'Permit' } },
      'its sister that a contract can take': {
        ...word('20'),
        typedData: { ...word('20').typedData, primaryType: 'ReceiveWithAuthorization', types: { ReceiveWithAuthorization: FIELDS } },
      },
      'one more field': word('20', { more: '1' }),
      receiver: word('20', { to: `0x${'9'.repeat(40)}` }),
      'its end': word('20', { validBefore: '4102444800' }),
      'its beginning': word('20', { validAfter: '5' }),
    };
    for (const [what, one] of Object.entries(wrong)) {
      const s = stand((c) =>
        c.path === '/v1/sends' ? { ok: true, data: { payment: payment(1, 'to_sign'), paidTo, toSign: [one] } } : null,
      );
      expect(await s.pay.review(draft()), what).toHaveProperty('refused', 'next.pay_differs');
      expect(s.sign, what).not.toHaveBeenCalled();
    }
  });

  // Catches: a weekly payment that comes back as a daily one, or whose times can all be taken today.
  it('signs a repeat only for the days that were chosen, each in its own time', async () => {
    const r = repeats[0]!,
      each = (i: number, more = {}): ToSign => {
        const p = r.payments[i]!;
        return word('10', {
          validAfter: String(Date.parse(p.startsAt) / 1000 - 1),
          validBefore: String(Date.parse(p.payment.payBefore) / 1000),
          nonce: `0x${String(i + 1).repeat(64)}`,
          ...more,
        });
      },
      asked = async (all: ToSign[], more: Partial<Extract<PayDraft, { do: 'repeat' }>> = {}) => {
        const s = stand((c) => (c.path === '/v1/repeats' ? { ok: true, data: { repeat: r, paidTo, toSign: all } } : null)),
          of = { do: 'repeat', to: draftTo, amount: '10', every: 'week', times: 3, opened: 7, ...more } as const;
        const got = await s.pay.review(of);
        return 'refused' in got ? got.refused : 'fits';
      };
    const good = [each(0), each(1), each(2)];
    expect(await asked(good)).toBe('fits');
    expect(await asked([each(0), each(1, { validAfter: '0' }), each(2)])).toBe('next.pay_differs');
    expect(await asked([each(0), each(1), each(2, { nonce: `0x${'1'.repeat(64)}` })])).toBe('next.pay_differs');
    expect(await asked(good.slice(1))).toBe('next.pay_differs');
    expect(await asked(good, { every: 'day' })).toBe('next.pay_differs');
    expect(await asked(good, { times: 4 })).toBe('next.pay_differs');
  });

  // Catches: days or an end that aren't the ones of today, so that all of it can be taken at once or for years.
  it('signs only what begins now and ends as it was read, by the clock of this device', async () => {
    const DAY = 86_400_000,
      iso = (ms: number) => new Date(ms).toISOString(),
      seconds = (ms: number) => String(Math.floor(ms / 1000));
    const sends = async (until: number) => {
      const s = stand((c) =>
        c.path === '/v1/sends'
          ? {
              ok: true,
              data: {
                payment: payment(1, 'to_sign', { id: c.body['id'] as string, payBefore: iso(until) }),
                paidTo,
                toSign: [word('20', { validBefore: seconds(until) })],
              },
            }
          : null,
      );
      const got = await s.pay.review(draft());
      return 'refused' in got ? got.refused : 'fits';
    };
    const HOUR = 3_600_000;
    expect([await sends(NOW + HOUR), await sends(NOW + HOUR / 2)]).toEqual(['fits', 'fits']);
    for (const until of [NOW + 25 * HOUR, Date.parse('2099-01-01')]) expect(await sends(until)).toBe('next.pay_differs');
    const repeats = async (first: number, { lasts = 3 * DAY, every = 7 * DAY } = {}) => {
      const starts = [0, 1, 2].map((i) => first + i * every),
        r = {
          ...repeatOne,
          payments: repeatOne.payments.map((p, i) => ({
            ...p,
            startsAt: iso(starts[i]!),
            payment: { ...p.payment, payBefore: iso(starts[i]! + lasts) },
          })),
        },
        toSign = starts.map((at, i) =>
          word('10', {
            validAfter: String(Math.floor(at / 1000) - 1),
            validBefore: seconds(at + lasts),
            nonce: `0x${String(i + 1).repeat(64)}`,
          }),
        ),
        s = stand((c) => (c.path === '/v1/repeats' ? { ok: true, data: { repeat: r, paidTo, toSign } } : null)),
        got = await s.pay.review({ do: 'repeat', to: draftTo, amount: '10', every: 'week', times: 3, opened: 7 });
      return 'refused' in got ? got.refused : got.times?.[0];
    };
    // The days that the review shows are those that are signed.
    expect(await repeats(NOW - 1_000)).toBe(NOW - 1_000);
    for (const first of [Date.parse('2020-01-01'), NOW - 2 * DAY, NOW + DAY]) expect(await repeats(first)).toBe('next.pay_differs');
    expect(await repeats(NOW, { lasts: 4 * DAY })).toBe('next.pay_differs');
  });
  // Catches: a request for 10 from Kim that is paid as 500 to somebody else.
  it('pays what was asked for only as it stood in front of them', async () => {
    const ask = payment(20, 'asked', {
        kind: 'ask',
        amount: '20',
        can: ['pay', 'decline'],
        payBefore: new Date(NOW + 7 * 86_400_000).toISOString(),
      }),
      answered = async (is: Partial<typeof ask>) => {
        const now = { ...ask, ...is },
          words = word(now.amount, { validBefore: String(Date.parse(now.payBefore) / 1000) }),
          s = stand(
            (c) => (c.path === `/v1/payments/${ask.id}/words` ? { ok: true, data: { payment: now, paidTo, toSign: [words] } } : null),
            {
              ...emptyOverview,
              toAnswer: [ask],
            },
          );
        const got = await s.pay.review({ do: 'answer', item: ask.id });
        return 'refused' in got ? got.refused : [got.amount, got.to?.handle];
      };
    expect(await answered({})).toEqual(['20', 'nina']);
    for (const is of [
      { amount: '500' },
      { to: { handle: 'mallory', handleThen: null, me: false } },
      { payBefore: '2099-01-01T00:00:00.000Z' },
    ])
      expect(await answered(is), JSON.stringify(is)).toBe('next.pay_differs');
    expect(await stand().pay.review({ do: 'answer', item: ask.id })).toHaveProperty('refused', 'next.gone');
  });

  // Catches: 20 to Nina from this tab and 20 from another one, a minute apart.
  it('looks again at the press, and signs nothing when they were paid from somewhere else meanwhile', async () => {
    let now = emptyOverview;
    const s = stand((c) => (c.path === '/v1/overview' ? { ok: true, data: now } : null)),
      r = await reviewed(s),
      there = payment(2, 'sending', { id: '00000000-0000-4000-8000-000000000222' });
    expect(r.open).toEqual([]);
    now = { ...emptyOverview, sent: [there] };
    expect(await s.pay.send(r, [])).toMatchObject({ result: 'refused', code: 'next.one_is_open' });
    expect(s.sign).not.toHaveBeenCalled();
    // The next review shows it, and going on is a press of its own. What came up after that one is asked about too.
    const again = await reviewed(s);
    expect(again.open).toMatchObject([{ id: there.id }]);
    now = { ...emptyOverview, sent: [there, payment(3, 'sending')] };
    expect(await s.pay.send(again, ['pay anyway'])).toMatchObject({ result: 'refused', code: 'next.one_is_open' });
    expect(await s.pay.send(await reviewed(s), ['pay anyway'])).toMatchObject({ result: 'accepted' });
    // Where nobody can look, nothing goes.
    const blind = stand((c, n) => (c.path === '/v1/overview' && n > 1 ? LOST : null));
    expect(await blind.pay.send(await reviewed(blind), [])).toMatchObject({ result: 'refused', code: 'next.pay_away' });
    expect(blind.sign).not.toHaveBeenCalled();
  });
  // Catches: 20 to Nina from each of two tabs, because the second one had read what this browser keeps before the first one was pressed.
  describe('from two tabs of one browser', () => {
    /** One service, and tabs that share nothing but what the browser keeps. */
    const browser = () => {
      localStorage.clear();
      const sent: Overview['sent'][number][] = [];
      let goOn: () => void = () => undefined;
      const slow = new Promise<void>((resolve) => (goOn = resolve));
      const tab = () => {
        const keep = keeper(box<string | null>('sam')),
          s = stand(
            ({ path, body }) => {
              if (path === '/v1/overview') return { ok: true, data: { ...emptyOverview, sent: [...sent] } };
              if (path === '/v1/sends') {
                const to = { ...payment(1, 'to_sign').to, handle: body['to'] as string };
                sent.push(payment(1, 'to_sign', { id: body['id'] as string, amount: body['amount'] as string, to }));
              }
              if (!path.endsWith('/sign')) return null;
              return slow.then(() => ({ ok: true, data: payment(1, 'sending', { id: path.split('/')[3]! }) }));
            },
            emptyOverview,
            keep<readonly Waiting[]>('pay-waits', []),
            keep<readonly { readonly id: string; readonly ends: number }[]>('pay-made', []),
          );
        known(s.waits.read());
        known(s.made.read());
        return s;
      };
      return { tab, goOn: () => goOn(), now: (): Overview => ({ ...emptyOverview, sent: [...sent] }) };
    };
    const pressed = (s: ReturnType<typeof stand>) => vi.waitFor(() => expect(s.sign).toHaveBeenCalled());

    it('knows of a press in the other one before its answer is there', async () => {
      const { tab, goOn } = browser(),
        one = tab(),
        r = await reviewed(one),
        two = tab(),
        before = await reviewed(two, draft({ opened: 8 }));
      // Only looked at there so far, so nothing is asked.
      expect(before.open).toEqual([]);
      const first = one.pay.send(r, []);
      await vi.waitFor(() => expect(signs(one)).toHaveLength(1));
      expect(await two.pay.send(before, [])).toMatchObject({ result: 'refused', code: 'next.one_is_open' });
      const after = await reviewed(two, draft({ opened: 9 }));
      expect(after.open).toMatchObject([{ id: r.id }]);
      expect(two.sign).not.toHaveBeenCalled();
      // Somebody else is paid without a question meanwhile.
      const kim = await reviewed(two, draft({ opened: 10, to: { handle: 'kim', was: null, lastPaid: null } }));
      expect(kim.open).toEqual([]);
      const other = two.pay.send(kim, []);
      goOn();
      expect(await first).toMatchObject({ result: 'accepted' });
      expect(await other).toMatchObject({ result: 'accepted' });
      // Neither tab has written over what the other one keeps.
      const kept = JSON.parse(localStorage.getItem('intafaced.next.sam.pay-waits')!) as Waiting[];
      expect(kept.map((w) => w.id).sort()).toEqual([r.id, kim.id].sort());
    });
    it('knows of it while the wallet there still asks, and no longer once it was turned down', async () => {
      const { tab, now } = browser(),
        [one, two] = [tab(), tab()];
      let say: (x: SignResult) => void = () => undefined;
      one.sign.mockImplementationOnce(() => new Promise((resolve) => (say = resolve)));
      const r = await reviewed(one),
        first = one.pay.send(r, []);
      await pressed(one);
      const there = await reviewed(two, draft({ opened: 8 }));
      expect(there.open).toMatchObject([{ id: r.id, state: 'not there' }]);
      expect(await two.pay.send(there, [])).toMatchObject({ result: 'refused', code: 'next.one_is_open' });
      // What it says can be looked at there, and the tab that is about to send it shows it in its review.
      for (const s of [one, two]) s.list.set({ ...now(), sent: now().sent.filter((p) => p.id === r.id) });
      expect(known(two.pay.elsewhere.read())).toMatchObject([{ id: r.id }]);
      expect(known(one.pay.elsewhere.read())).toEqual([]);
      say({ status: 'rejected' });
      expect(await first).toMatchObject({ result: 'refused' });
      expect((await reviewed(two, draft({ opened: 9 }))).open).toEqual([]);
      expect(known(two.pay.elsewhere.read())).toEqual([]);
    });
    // Catches: a payment that was pressed, and a page that went before it was signed, with nothing anywhere that says so. Whoever counts on it has paid nobody.
    it('says that nothing was sent once the page that was pressed in has gone, and not while it is still there', async () => {
      const held = new Set<string>();
      vi.stubGlobal('navigator', {
        locks: {
          request: async (name: string, _how: unknown, work: (lock: object | null) => unknown) => {
            if (held.has(name)) return work(null);
            held.add(name);
            return Promise.resolve(work({})).finally(() => held.delete(name));
          },
        },
      });
      try {
        const { tab, now } = browser(),
          one = tab();
        let say: (x: SignResult) => void = () => undefined;
        one.sign.mockImplementationOnce(() => new Promise((resolve) => (say = resolve)));
        const r = await reviewed(one),
          first = one.pay.send(r, []);
        await pressed(one);
        const beside = tab();
        beside.list.set(now());
        await vi.waitFor(() => expect(known(beside.pay.elsewhere.read())).toMatchObject([{ id: r.id }]));
        expect(known(beside.pay.elsewhere.read())[0]!.cut).toBeUndefined();
        // The page goes. What it still asked is broken off, which reads like a refusal there, and the browser gives back what it held.
        window.dispatchEvent(new Event('pagehide'));
        say({ status: 'rejected' });
        await first;
        window.dispatchEvent(new Event('pageshow'));
        held.clear();
        const after = tab();
        after.list.set(now());
        await vi.waitFor(() =>
          expect(known(after.pay.elsewhere.read())).toMatchObject([{ id: r.id, state: 'not there', cut: true, may: ['finish', 'drop'] }]),
        );
        // Nothing of it can still go out, so the next one to the same person is no second payment.
        expect((await reviewed(after, draft({ opened: 8 }))).open).toEqual([]);
        expect(signs(after)).toEqual([]);
        // Gone on with, it is that same payment and is told no more.
        const same = await reviewed(after, { do: 'answer', item: r.id }).catch(() => null);
        expect(same === null || same.id === r.id).toBe(true);
        // Paid another way since: less than that, or to somebody else, leaves it where it is. The very same one lets it go.
        const its = now().sent.find((p) => p.id === r.id)!,
          later = new Date(Date.parse(its.createdAt) + 60_000).toISOString(),
          left = () => after.calls.filter((c) => c.path === `/v1/reviews/${r.id}/leave`).length,
          paid = (amount: string, opened: number) => {
            after.list.set({
              ...now(),
              sent: [{ ...payment(5, 'sending'), to: its.to, note: its.note, amount, createdAt: later }, its],
            });
            return reviewed(after, draft({ opened, amount: '1', to: { handle: 'kim', was: null, lastPaid: null } }));
          };
        await paid('19', 21);
        for (let i = 0; i < 200; i++) await Promise.resolve();
        expect(left()).toBe(0);
        await paid(its.amount, 22);
        await vi.waitFor(() => expect(left()).toBe(1));
      } finally {
        vi.unstubAllGlobals();
      }
    });
    // Catches: 20 to Nina shown to the wallet by both tabs, when both were pressed in the same second. Whoever says yes to both has paid her twice.
    describe('with a wallet that asks', () => {
      /** What the browser does with a name: one holder, and it is given back when the work is over or its tab goes. */
      const held = new Map<string, object>();
      beforeEach(() => {
        held.clear();
        vi.stubGlobal('navigator', {
          locks: {
            request: async (name: string, _how: unknown, work: (lock: object | null) => unknown) => {
              if (held.has(name)) return work(null);
              const mine = {};
              held.set(name, mine);
              return Promise.resolve(work(mine)).finally(() => held.get(name) === mine && held.delete(name));
            },
          },
        });
      });
      afterEach(() => void vi.unstubAllGlobals());
      /** Two tabs, each with the same payment in its review. Its wallet answers when the test says so. */
      const both = async (two: Partial<Extract<PayDraft, { do: 'pay' }>> = { opened: 8 }, tabs = browser()) => {
        const [a, b] = [tabs.tab(), tabs.tab()],
          says: ((x: SignResult) => void)[] = [];
        for (const s of [a, b]) s.sign.mockImplementation(() => new Promise((resolve) => says.push(resolve)));
        tabs.goOn();
        return { tabs, a, b, ra: await reviewed(a), rb: await reviewed(b, draft(two)), says };
      };
      const yes: SignResult = { status: 'signed', signature: SIG };
      const UNDER_WAY = {
        result: 'refused',
        code: 'next.under_way',
        words: expect.stringMatching(/^A payment to @nina is already under way in another tab\./),
      };

      it.each([
        ['of two forms', { opened: 8 }],
        ['of one form that stands in both', { opened: 7 }],
      ])('asks it once when both are pressed in the same moment, %s', async (_what, second) => {
        const { a, b, ra, rb, says } = await both(second),
          outcomes = [a.pay.send(ra, []), b.pay.send(rb, [])] as const;
        expect(await outcomes[1]).toMatchObject(UNDER_WAY);
        await pressed(a);
        says[0]!(yes);
        // The first one isn't disturbed by it.
        expect(await outcomes[0]).toMatchObject({ result: 'accepted' });
        expect(b.sign).not.toHaveBeenCalled();
        expect([signs(a).length, signs(b).length]).toEqual([1, 0]);
      });
      it('says so while the wallet there still asks, and marks nothing as pressed here', async () => {
        const { a, b, ra, rb, says } = await both(),
          first = a.pay.send(ra, []);
        await pressed(a);
        expect(await b.pay.send(rb, [])).toMatchObject(UNDER_WAY);
        expect(b.calls.filter((c) => c.path === `/v1/reviews/${rb.id}/pressed`)).toEqual([]);
        // Turned down there, it can be paid here.
        says[0]!({ status: 'rejected' });
        expect(await first).toMatchObject({ result: 'refused', code: 'next.wallet_rejected' });
        const again = b.pay.send(await reviewed(b, draft({ opened: 9 })), []);
        await pressed(b);
        says[1]!(yes);
        expect(await again).toMatchObject({ result: 'accepted' });
      });
      it('can be paid here once the tab that held it has gone', async () => {
        const { tabs, a, b, ra, says } = await both();
        void a.pay.send(ra, []);
        await pressed(a);
        // Its page goes without a word, and the browser gives back what it held.
        held.clear();
        const now = await reviewed(b, draft({ opened: 9 }));
        // What that tab wrote down is still asked about: nobody is paid next to it without a look.
        expect(now.open.map((x) => x.id)).toEqual([ra.id]);
        const again = b.pay.send(now, ['pay anyway']);
        await pressed(b);
        says[1]!(yes);
        expect(await again).toMatchObject({ result: 'accepted' });
        expect(tabs.now().sent.length).toBeGreaterThan(0);
      });
      it('goes on for somebody else, and for whoever saw the first one and pays anyway', async () => {
        const { a, b, ra, says } = await both();
        void a.pay.send(ra, []);
        await pressed(a);
        const kim = b.pay.send(await reviewed(b, draft({ opened: 9, to: { handle: 'kim', was: null, lastPaid: null } })), []);
        await pressed(b);
        says[1]!(yes);
        expect(await kim).toMatchObject({ result: 'accepted' });
        const nina = await reviewed(b, draft({ opened: 10 }));
        expect(nina.open.map((x) => x.id)).toContain(ra.id);
        const more = b.pay.send(nina, ['pay anyway']);
        await vi.waitFor(() => expect(says).toHaveLength(3));
        says[2]!(yes);
        expect(await more).toMatchObject({ result: 'accepted' });
      });
      // The same one is never a second payment that somebody can want.
      it('never asks for the very same one twice, also not with a yes to pay anyway', async () => {
        const { a, b, ra, rb } = await both({ opened: 7 });
        expect(ra.id).toBe(rb.id);
        void a.pay.send(ra, []);
        await pressed(a);
        expect(await b.pay.send(rb, ['pay anyway'])).toMatchObject(UNDER_WAY);
        expect(b.sign).not.toHaveBeenCalled();
      });
      it('asks once in one tab alone', async () => {
        const { a, ra, says } = await both(),
          only = a.pay.send(ra, []);
        await pressed(a);
        says[0]!(yes);
        expect(await only).toMatchObject({ result: 'accepted' });
        expect(a.sign).toHaveBeenCalledTimes(1);
        expect(held.size).toBe(0);
      });
    });
    it('sends at most one when both are pressed in the same moment', async () => {
      const { tab, goOn } = browser(),
        [one, two] = [tab(), tab()],
        [r1, r2] = [await reviewed(one), await reviewed(two, draft({ opened: 8 }))];
      goOn();
      await Promise.all([one.pay.send(r1, []), two.pay.send(r2, [])]);
      expect(signs(one).length + signs(two).length).toBeLessThanOrEqual(1);
      // Whoever goes on after a look at it can.
      const again = await reviewed(two, draft({ opened: 9 }));
      expect(await two.pay.send(again, again.open.length ? ['pay anyway'] : [])).toMatchObject({ result: 'accepted' });
    });
  });

  // Catches: 20 to Nina although a repeat brings her the same 20, and nothing on the page says so.
  it('names a repeat of the same amount to the same person, and stops only while one of it is going out', async () => {
    const of = (first: 'paid' | 'arrived' | 'sending', at: number, more: object = {}): Overview['repeats'][number] => ({
        ...repeats[1]!,
        id: '00000000-0000-4000-8000-000000000777',
        to: { ...payment(1, 'to_sign').to, handle: 'nina' },
        amount: '20',
        payments: repeats[1]!.payments.map((p, i) => ({
          ...p,
          startsAt: new Date(at + i * 7 * 86_400_000).toISOString(),
          payment: { ...p.payment, repeatId: '00000000-0000-4000-8000-000000000777', state: i === 0 ? first : 'planned' },
        })),
        ...more,
      }),
      look = async (one: Overview['repeats'][number]) => {
        const s = stand(undefined, { ...emptyOverview, repeats: [one], sent: one.payments.map((p) => p.payment) }),
          r = await reviewed(s),
          ids = (all: readonly PayItem[]) => all.map((x) => x.id);
        return { s, r, open: ids(r.open), runs: ids(r.runs ?? []) };
      },
      long = NOW - 3 * 86_400_000,
      runs = await look(of('paid', long));
    expect([runs.open, runs.runs]).toEqual([[], [of('paid', long).id]]);
    expect(await runs.s.pay.send(runs.r, [])).toMatchObject({ result: 'accepted' });
    for (const first of ['sending', 'arrived'] as const) {
      const goes = await look(of(first, NOW - 60_000));
      expect([goes.open, goes.runs]).toEqual([[of(first, long).id], []]);
      expect(await goes.s.pay.send(goes.r, [])).toMatchObject({ result: 'refused', code: 'next.one_is_open' });
      expect(await goes.s.pay.send(goes.r, ['pay anyway'])).toMatchObject({ result: 'accepted' });
    }
    // Chosen by mistake, stopped right after its first time went, and paid once instead: that would be twice.
    for (const state of ['stopping', 'stopped', 'ended'] as const) {
      const over = await look(of('arrived', NOW - 60_000, { state }));
      expect([over.open, over.runs], state).toEqual([[of('arrived', long).id], []]);
      expect(await over.s.pay.send(over.r, []), state).toMatchObject({ result: 'refused', code: 'next.one_is_open' });
      expect(await over.s.pay.send(over.r, ['pay anyway']), state).toMatchObject({ result: 'accepted' });
    }
    // Another amount, somebody else, one that is over, or one that pays them.
    for (const more of [
      { amount: '5' },
      { to: { ...payment(1, 'to_sign').to, handle: 'kim' } },
      { state: 'stopped' },
      { from: of('paid', long).to, to: of('paid', long).from },
    ]) {
      const not = await look(of('paid', long, more));
      expect([not.open, not.runs]).toEqual([[], []]);
    }
  });
  // Catches: one payment told as two, because a time that a freeze kept back and that was paid late is an item of its own and a time of its repeat.
  it('names a time of a repeat that was paid late once, and the repeat as what comes on top', async () => {
    const NINA = { ...payment(1, 'to_sign').to, handle: 'nina' },
      id = '00000000-0000-4000-8000-000000000777',
      look = async (...states: readonly ('sending' | 'unclear' | 'arrived' | 'paid' | 'planned')[]) => {
        const payments = repeats[1]!.payments.map((p, i) => {
            const startsAt = new Date(NOW - 60_000 + (i < states.length - 1 || i === 0 ? 0 : i * 7 * 86_400_000)).toISOString(),
              late = i === 0 ? { paidLate: true as const } : {};
            return {
              ...p,
              startsAt,
              payment: { ...p.payment, amount: '20', to: NINA, repeatId: id, startsAt, state: states[i] ?? 'planned', ...late },
            };
          }),
          s = stand(undefined, {
            ...emptyOverview,
            repeats: [{ ...repeats[1]!, id, to: NINA, amount: '20', payments }],
            sent: payments.map((p) => p.payment),
          }),
          r = await reviewed(s);
        return { s, r, late: payments[0]!.payment.id, open: r.open.map((x) => x.id), runs: (r.runs ?? []).map((x) => x.id) };
      };
    for (const state of ['sending', 'unclear', 'arrived', 'paid'] as const) {
      const one = await look(state);
      expect([one.open, one.runs], state).toEqual([[one.late], [id]]);
      // It still has to be agreed to before a second one goes.
      expect(await one.s.pay.send(one.r, []), state).toMatchObject({ result: 'refused', code: 'next.one_is_open' });
      expect(one.s.sign).not.toHaveBeenCalled();
    }
    // Two that went are two: the next time of the repeat goes out beside the late one, and is told as what it is, whichever came first.
    const two = await look('arrived', 'sending');
    expect([[...two.open].sort(), two.runs]).toEqual([[id, two.late].sort(), []]);
    expect(two.r.open.find((x) => x.id === id)?.each?.some((e) => e.id === two.late)).toBe(false);
  });
  // Catches: the same press on two devices, where the repeat was signed on the other one after this one was read.
  it('looks for a repeat at the press too', async () => {
    let now = emptyOverview;
    const s = stand((c) => (c.path === '/v1/overview' ? { ok: true, data: now } : null)),
      r = await reviewed(s),
      one = repeats[1]!;
    now = {
      ...emptyOverview,
      repeats: [
        {
          ...one,
          to: { ...one.to, handle: 'nina' },
          amount: '20',
          payments: one.payments.map((p, i) => ({ ...p, payment: { ...p.payment, state: i === 0 ? 'sending' : 'planned' } })),
        },
      ],
    };
    expect(await s.pay.send(r, [])).toMatchObject({ result: 'refused', code: 'next.one_is_open' });
    expect(s.sign).not.toHaveBeenCalled();
  });

  // Catches: the same 20 paid twice, because Kim asked twice and the first one was there within two seconds.
  it('says so when the same amount has just reached them', async () => {
    const ask = (n: number, state: 'asked' | 'sending' | 'arrived' | 'paid', more = {}) =>
        payment(n, state, { kind: 'ask', payBefore: payment(1, 'to_sign').payBefore, ...more }),
      open = async (first: ReturnType<typeof payment>) => {
        const second = ask(21, 'asked', { can: ['pay', 'decline'] }),
          s = stand(
            (c) =>
              c.path === `/v1/payments/${second.id}/words` ? { ok: true, data: { payment: second, paidTo, toSign: [word('20')] } } : null,
            {
              ...emptyOverview,
              sent: [first],
              toAnswer: [second],
            },
          );
        return (await reviewed(s, { do: 'answer', item: second.id })).open.map((x) => x.id);
      };
    const day = new Date(NOW - 86_400_000).toISOString(),
      one = ask(20, 'arrived');
    expect(await open(one)).toEqual([one.id]);
    // Asked for long ago, and paid just now.
    expect(await open(ask(20, 'arrived', { createdAt: day }))).toEqual([one.id]);
    expect(await open(ask(20, 'paid'))).toEqual([one.id]);
    expect(await open(ask(20, 'paid', { createdAt: day }))).toEqual([]);
    expect(await open(ask(20, 'arrived', { amount: '5' }))).toEqual([]);
    // What they pay for something that was asked of them is no payment to them.
    expect(await open(ask(20, 'sending', { from: payment(1, 'to_sign').to, to: payment(1, 'to_sign').from }))).toEqual([]);
  });
  it('sends nothing of a review that is too old, also when it was signed in time and turned away', async () => {
    const s = stand((c, n) =>
        c.path.endsWith('/sign') && n === 1
          ? { ok: false, reason: 'error', status: 409, message: '', code: 'personal_pay.not_enough' }
          : null,
      ),
      r = await reviewed(s);
    expect(await s.pay.send(r, [])).toMatchObject({ result: 'refused', code: 'personal_pay.not_enough' });
    vi.setSystemTime(r.until);
    expect(await s.pay.send(r, [])).toMatchObject({ result: 'refused', code: 'next.review_old' });
    expect(signs(s)).toHaveLength(1);
  });

  it('goes nowhere once another person is signed in, and shows them nothing of the one before', async () => {
    const s = stand(undefined, overview),
      r = await reviewed(s);
    expect(known(s.pay.items.read()).length).toBeGreaterThan(0);
    s.user.set('kim');
    expect(await s.pay.send(r, [])).toMatchObject({ result: 'refused', code: 'next.other_account' });
    expect(s.sign).not.toHaveBeenCalled();
    expect(signs(s)).toEqual([]);
    expect(s.pay.items.read().is).toBe('loading');
    expect(s.pay.people.read().is).toBe('loading');
  });

  it('stops between signing and sending when the person changes meanwhile', async () => {
    const s = stand(),
      r = await reviewed(s);
    s.sign.mockImplementation(async () => (s.user.set('kim'), { status: 'signed', signature: SIG }));
    expect(await s.pay.send(r, [])).toMatchObject({ result: 'refused' });
    expect(signs(s)).toEqual([]);
  });

  it('has a changed name agreed to before anything is signed', async () => {
    const s = stand((c, n) =>
      c.path === '/v1/sends' && n === 1
        ? { ok: false, reason: 'error', message: '', code: 'personal_pay.name_changed' }
        : c.path === '/v1/people/lee'
          ? {
              ok: true,
              data: {
                found: true,
                person: { handle: 'lee', handleThen: null, me: false },
                canBePaid: true,
                paidBefore: false,
                changed: { what: 'other_person', typed: 'lee', sawChange: 'x' },
              },
            }
          : null,
    );
    const r = await reviewed(s, draft({ to: { handle: 'lee', was: null, lastPaid: 1 } }));
    expect(r.must).toHaveLength(1);
    expect(await s.pay.send(r, [])).toMatchObject({ result: 'refused', code: 'next.not_agreed' });
    expect(s.sign).not.toHaveBeenCalled();
    expect(await s.pay.send(r, [r.must[0]!.id])).toMatchObject({ result: 'accepted' });
  });

  // Catches: somebody who has a friend's old name asks for money, and it is paid like a request of that friend.
  it('has it agreed to for a request too, and says so in the list', async () => {
    const changed = { what: 'other_person' as const, typed: 'nina', sawChange: 'seen' },
      ask = payment(20, 'asked', { kind: 'ask', can: ['pay', 'decline'], changed }),
      s = stand(
        (c) =>
          c.path === `/v1/payments/${ask.id}/words`
            ? c.body['sawChange'] === 'seen'
              ? { ok: true, data: { payment: ask, paidTo, toSign: [word('20')] } }
              : { ok: false, reason: 'error', message: '', code: 'personal_pay.name_changed' }
            : c.path === `/v1/payments/${ask.id}`
              ? { ok: true, data: ask }
              : null,
        { ...emptyOverview, toAnswer: [ask] },
      );
    expect(known(s.pay.items.read())[0]?.who).toMatchObject({ handle: 'nina', other: true });
    const r = await reviewed(s, { do: 'answer', item: ask.id });
    expect(r.must).toHaveLength(1);
    expect(await s.pay.send(r, [])).toMatchObject({ result: 'refused', code: 'next.not_agreed' });
    expect(s.sign).not.toHaveBeenCalled();
    expect(await s.pay.send(r, [r.must[0]!.id])).toMatchObject({ result: 'accepted' });
  });

  // Catches: "Somebody" where a friend's name went to another person, and paying their request read as money for whoever opens a link.
  it('says of a request who it is with once their name is somebody else’s, on both sides', async () => {
    const gone = { handle: null, handleThen: 'nina', me: false },
      me = { handle: 'sam', handleThen: null, me: true },
      asked = payment(21, 'asked', { kind: 'ask', from: gone, to: me, can: ['withdraw'] }),
      toPay = payment(22, 'asked', { kind: 'ask', from: me, to: gone, can: ['pay', 'decline'] }),
      s = stand(
        (c) =>
          c.path === `/v1/payments/${toPay.id}/words` ? { ok: true, data: { payment: toPay, paidTo, toSign: [word(toPay.amount)] } } : null,
        { ...emptyOverview, asked: [asked], toAnswer: [toPay] },
      ),
      items = known(s.pay.items.read());
    expect(items.map((x) => [x.id, x.who, x.once]).sort()).toEqual([
      [asked.id, null, 'nina'],
      [toPay.id, null, 'nina'],
    ]);
    expect(known(s.pay.people.read())).toEqual([]);
    expect(await reviewed(s, { do: 'answer', item: toPay.id })).toMatchObject({ to: null, once: 'nina', must: [] });
    // Whoever has the name by now is never the one who asked.
    const other = stand(
      (c) =>
        c.path === `/v1/payments/${toPay.id}/words`
          ? {
              ok: true,
              data: { payment: { ...toPay, to: { ...gone, handle: 'nina', handleThen: null } }, paidTo, toSign: [word(toPay.amount)] },
            }
          : null,
      { ...emptyOverview, toAnswer: [toPay] },
    );
    expect(await other.pay.review({ do: 'answer', item: toPay.id })).toMatchObject({ refused: 'next.pay_differs' });
    // Whoever only changed their own name still has one.
    const renamed = stand(undefined, {
      ...emptyOverview,
      asked: [payment(23, 'asked', { kind: 'ask', from: { ...gone, handle: 'nina_two' }, to: me })],
    });
    const [one] = known(renamed.pay.items.read());
    expect([one?.who?.handle, one?.who?.was, one?.once]).toEqual(['nina_two', 'nina', undefined]);
  });

  // Catches: an ask that nobody can get out, because the page never says that it has read whose name it is now.
  it('asks somebody who has a known name now only with what was seen of it', async () => {
    const s = stand((c) =>
        ['/v1/asks', '/v1/bills'].includes(c.path) && !JSON.stringify(c.body).includes('"sawChange":"seen"')
          ? { ok: false, reason: 'error', message: '', code: 'personal_pay.name_changed' }
          : null,
      ),
      nina = { handle: 'nina', was: null, lastPaid: null },
      kim = { handle: 'kim', was: null, lastPaid: null },
      now = { ...nina, other: true as const, saw: 'seen' };
    expect(await s.pay.ask({ from: [{ who: nina, amount: '20' }], total: '20', opened: 1 })).toEqual({
      result: 'refused',
      code: 'personal_pay.name_changed',
      words: 'Nobody was asked yet. Check who has this name now, then press again.',
    });
    expect(await s.pay.ask({ from: [{ who: now, amount: '20' }], total: '20', opened: 1 })).toMatchObject({ result: 'accepted' });
    const asks = s.calls.filter((c) => c.path === '/v1/asks');
    expect(asks.map((c) => c.body['sawChange'])).toEqual([undefined, 'seen']);
    // It is the same request, now that it was seen.
    expect(asks[0]!.body['id']).toBe(asks[1]!.body['id']);
    const both = [
      { who: kim, amount: '10' },
      { who: now, amount: '10' },
    ];
    await s.pay.ask({ from: both, total: '30', opened: 2 });
    await s.pay.ask({ from: [{ who: now, amount: '10' }], total: '30', opened: 3 });
    const bills = s.calls.filter((c) => c.path === '/v1/bills');
    expect(bills.map((c) => c.body['shares'])).toEqual([
      [
        { of: 'kim', amount: '10' },
        { of: 'nina', amount: '10', sawChange: 'seen' },
      ],
      [{ of: 'nina', amount: '10', sawChange: 'seen' }],
    ]);
  });

  // Catches: a limit that only time lifts, with words that send somebody to wait for something else, or for a day instead of a minute (#20467).
  it.each([
    ['personal_pay.asked_often', 'Daily limit for requests to this person reached. You can ask again tomorrow.'],
    ['personal_pay.lookups_used_up', 'Too many name searches. Try again in a minute.'],
  ])('says when it works again after %s', async (code, words) => {
    const s = stand((c) => (c.path === '/v1/asks' ? { ok: false, reason: 'error', message: '', code } : null)),
      nina = { handle: 'nina', was: null, lastPaid: null };
    expect(await s.pay.ask({ from: [{ who: nina, amount: '20' }], total: '20', opened: 1 })).toEqual({ result: 'refused', code, words });
  });

  it('counts out what is signed away already', async () => {
    // 100 in the wallet, 60 on their way
    const s = stand(undefined, overview);
    expect(known(s.pay.now.read()).most).toBe('40');
    expect(s.pay.look(draft({ amount: '40.01' }))).toMatchObject([{ field: 'amount', weight: 'stops' }]);
    expect(s.pay.look(draft({ amount: '40' }))).toEqual([]);
  });
});

describe('asking', () => {
  it('asks once, however often it is pressed', async () => {
    const s = stand((c, n) => (c.path === '/v1/asks' && n === 1 ? LOST : null)),
      ask = { from: [{ who: { handle: 'nina', was: null, lastPaid: null }, amount: '12' }], total: '12', opened: 3 };
    await s.pay.ask(ask);
    await s.pay.ask(ask);
    expect(new Set(s.calls.map((c) => c.body['id'])).size).toBe(1);
    expect(idOf('sam', 1, 'a')).not.toBe(idOf('kim', 1, 'a'));
  });
});

describe('a try that the door turns away', () => {
  const AWAY = { code: 'edge.upstream_unavailable', error: 'TEST away', message: 'TEST away', sent: false },
    LOST_THERE = { code: 'edge.unanswered', error: 'TEST lost', message: 'TEST lost' };
  const asks = (...says: readonly (object | 'done')[]) => {
    const bodies: string[] = [];
    const s = stand(undefined, undefined, undefined, undefined, async (url, init) => {
      expect(String(url)).toBe('/api/people-pay/v1/asks');
      bodies.push(String(init!.body));
      const said = says[Math.min(bodies.length, says.length) - 1]!;
      return said === 'done'
        ? new Response(JSON.stringify(payment(2, 'asked', { id: JSON.parse(bodies[0]!).id, kind: 'ask' })))
        : new Response(JSON.stringify(said), { status: 502 });
    });
    return { bodies, press: () => s.pay.ask({ from: [{ who: draftTo, amount: '5' }], total: '5', opened: 1 }) };
  };
  // Catches: "This is not available right now" over a request that may have been made, because the service was down when it was asked for again (#20448).
  it('leaves the one before it without an answer, and the next press is the same one', async () => {
    const down = asks(LOST_THERE, AWAY);
    expect(await down.press()).toMatchObject({ result: 'unanswered' });
    expect(await down.press()).toMatchObject({ result: 'unanswered' });
    const back = asks(LOST_THERE, AWAY, 'done');
    expect(await back.press()).toMatchObject({ result: 'accepted' });
    for (const { bodies } of [down, back]) expect(new Set(bodies).size).toBe(1);
  });
  it('is a plain no when nothing went out before it', async () => {
    const { bodies, press } = asks(AWAY);
    expect(await press()).toMatchObject({ result: 'refused', code: 'edge.upstream_unavailable' });
    expect(bodies).toHaveLength(1);
  });
  // Catches: "It never arrived, so nothing left" about a payment whose first try, before a reload, can still come in.
  it.each([
    ['is away', { reason: 'error', status: 502, code: 'edge.upstream_unavailable' }],
    ['has had enough for now', { reason: 'error', status: 429, code: 'edge.rate_limited' }],
  ] as const)('says nothing about a payment sent before a reload, when it %s', async (_, no) => {
    const s = stand((c) => (c.path.endsWith('/sign') || c.path.startsWith('/v1/outcomes/') ? LOST : null)),
      r = await reviewed(s);
    await s.pay.send(r, []);
    s.waits.set(known(s.waits.read()).map((w) => ({ ...w, sentAt: w.sentAt - 60_000 })));
    const after = stand((c) => (c.path.endsWith('/sign') ? { ok: false, message: 'TEST', sent: false, ...no } : null), overview, s.waits);
    expect(await after.pay.again(r.id)).toMatchObject({ result: 'unanswered', item: r.id });
    expect(known(after.waits.read())).toMatchObject([{ id: r.id }]);
    expect(known(after.waits.read())[0]).not.toHaveProperty('never');
  });
});

describe('what is said of it', () => {
  const items = itemsOf(overview, () => null),
    of = (n: number) => items.find((x) => x.id.endsWith(String(n).padStart(12, '0')));
  it('never says arrived or stopped before that is so, and leaves out what nobody signed', () => {
    expect(of(1)).toBeUndefined();
    expect([2, 4, 5, 6, 9].map((n) => [of(n)?.state, of(n)?.final])).toEqual([
      ['on its way', false],
      ['arrived', false],
      ['arrived', true],
      ['stopping', false],
      ['unsure', false],
    ]);
    expect(of(60)?.state).toBe('stopping');
    expect([93, 94].map((n) => of(n)?.state)).toEqual(['collecting', 'going back']);
    // In the wallet already, minutes before nothing can undo it: it says both.
    expect(of(98)).toMatchObject({ state: 'back', final: false });
  });
  // Catches: "It isn't there yet" under a bill that everybody has paid, and "never paid" beside somebody who has paid them.
  it('calls a bill paid once every share has arrived, and knows who has paid them', () => {
    const share = overview.bills[0]!.shares[0]!,
      arrived = { ...share, state: 'arrived' as const, final: false },
      bill = { ...overview.bills[0]!, shares: [arrived] },
      its = itemsOf({ ...emptyOverview, bills: [bill] }, () => null);
    expect(its[0]).toMatchObject({ state: 'arrived', final: false });
    const [who] = peopleOf(its);
    expect(who).toMatchObject({ lastPaid: null, lastGot: Date.parse(share.createdAt) });
  });
  // Catches: "not paid yet" beside somebody who collected a link, on both sides, and somebody paid today who stands under an older one.
  it('counts a collected link as a payment between the two, from when it was collected', () => {
    const day = (n: number) => new Date(NOW + n * 86_400_000).toISOString(),
      theirs = links.find((l) => l.state === 'collected')!,
      kim = theirs.collectedBy!,
      nina = linkForMe.from,
      out = { ...theirs, createdAt: day(-9), collectedAt: day(-1) },
      into = {
        ...linkForMe,
        id: `${theirs.id.slice(0, -1)}1`,
        state: 'collected' as const,
        arrived: true,
        collectedBy: { handle: 'sam', handleThen: null, me: true },
        createdAt: day(-8),
        collectedAt: day(-2),
      },
      between = { ...payment(4, 'arrived'), to: { ...nina, handle: 'lena' }, createdAt: day(-5) },
      people = (of: Partial<Overview>) => peopleOf(itemsOf({ ...emptyOverview, ...of }, () => null));
    expect(people({ links: [out, into], sent: [between] })).toEqual([
      { handle: kim.handle, was: null, lastPaid: Date.parse(day(-1)) },
      { handle: nina.handle, was: null, lastPaid: null, lastGot: Date.parse(day(-2)) },
      { handle: 'lena', was: null, lastPaid: Date.parse(day(-5)) },
    ]);
    // One collected before the service kept the moment: the day it was made is the nearest that is known.
    expect(people({ links: [{ ...out, collectedAt: null }] })).toMatchObject([{ lastPaid: Date.parse(day(-9)) }]);
    // Not there yet, and nobody can say: neither is a payment.
    for (const state of ['leaving', 'unclear'] as const)
      expect(people({ links: [{ ...out, state, goes: 'to_collector', arrived: false, collectedAt: null }] })).toMatchObject([
        { lastPaid: null },
      ]);
  });
  // Catches: "not paid yet" beside somebody who is paid every week.
  it('counts each time of a repeat that went, and none that is still to come', () => {
    const one = repeats.find((r) => r.state === 'active'),
      last = (state: 'arrived' | 'planned') =>
        peopleOf(
          itemsOf(
            {
              ...emptyOverview,
              repeats: [
                { ...one!, payments: one!.payments.map((p, i) => ({ ...p, payment: payment(70 + i, i < 2 ? state : 'planned') })) },
              ],
            },
            () => null,
          ),
        );
    expect(one!.payments.length).toBeGreaterThan(2);
    expect(last('arrived')).toMatchObject([{ lastPaid: Date.parse(one!.payments[1]!.startsAt) }]);
    expect(last('planned')).toMatchObject([{ lastPaid: null }]);
  });
  // Catches: the payment of 16 January on the friend's page under 2 January, the day on which it was agreed to for every week.
  it('dates a payment by when it arrived, for both, or else by the day it was due', () => {
    const weekly = repeats.find((r) => r.state === 'active')!;
    const day = (n: number): string => new Date(Date.parse(weekly.createdAt) + n * 86_400_000).toISOString(),
      [due, came] = [day(14), day(15)],
      one = {
        ...payment(90, 'paid', { kind: 'repeat', startsAt: due }),
        from: linkForMe.from,
        to: { handle: 'sam', handleThen: null, me: true },
      },
      dated = (more: Partial<Payment>) => itemsOf({ ...emptyOverview, received: [{ ...one, ...more }] }, () => null);
    expect(dated({ arrivedAt: came })).toMatchObject([{ way: 'in', at: Date.parse(came) }]);
    expect(peopleOf(dated({ arrivedAt: came }))).toMatchObject([{ lastGot: Date.parse(came) }]);
    expect(dated({})).toMatchObject([{ at: Date.parse(due) }]);
    expect(dated({ startsAt: undefined })).toMatchObject([{ at: Date.parse(one.createdAt) }]);
    const payments = weekly.payments.map((p, i) => (i ? p : { ...p, payment: { ...p.payment, arrivedAt: came } }));
    const [its] = itemsOf({ ...emptyOverview, repeats: [{ ...weekly, payments }] }, () => null);
    expect(its!.each![0]).toMatchObject({ at: Date.parse(weekly.payments[0]!.startsAt), came: Date.parse(came) });
  });
  // Catches: the time of a repeat that a freeze kept back shown as on its way or counted as paid, with nothing to pay it by.
  it('says of the very time of a repeat that it is kept back, and lets them pay that one', () => {
    const one = repeats.find((r) => r.state === 'active')!,
      startsAt = one.payments[0]!.startsAt,
      kept = payment(80, 'to_sign', { heldBack: true, startsAt, can: ['sign'], note: 'Coffee' }),
      payments = one.payments.map((p, i) => ({ ...p, payment: i === 0 ? kept : payment(81 + i, 'planned') })),
      its = itemsOf({ ...emptyOverview, repeats: [{ ...one, payments }] }, () => null);
    expect(its.map(({ id, state, may }) => [id, state, may])).toEqual([
      [one.id, 'runs', expect.anything()],
      [kept.id, 'not paid', ['finish']],
    ]);
    expect(its[1]).toMatchObject({ heldBack: true, at: Date.parse(startsAt) });
    // By this the review of it knows that it is a time of this repeat, and no payment beside it.
    expect(its[0]!.each![0]!.id).toBe(kept.id);
    expect(its[0]!.each!.slice(0, 2)).toMatchObject([{ state: 'not paid', heldBack: true }, { state: 'planned' }]);
    expect(peopleOf(its)).toMatchObject([{ lastPaid: null }]);
  });
  // Catches: "you never paid them" and nothing else beside somebody who paid them, once their whole name is typed.
  it('says who paid them also for a name that is looked up', async () => {
    const got = { ...payment(4, 'arrived'), from: linkForMe.from, to: { handle: 'sam', handleThen: null, me: true } },
      { handle } = linkForMe.from,
      s = stand(
        (c) =>
          c.path === `/v1/people/${handle}`
            ? { ok: true, data: { found: true, person: linkForMe.from, canBePaid: true, changed: null } }
            : null,
        { ...emptyOverview, received: [got] },
      );
    expect(await s.pay.find(handle!)).toMatchObject({ handle, lastPaid: null, lastGot: Date.parse(got.createdAt) });
  });
  // Catches: a payment that waits behind a fee that rose, and reads "usually under a minute" for an hour with nothing to press.
  it('lets them raise the fee of a payment that waits for it, and asks once', async () => {
    const stuck = (hurry?: 'offered' | 'asked') => payment(2, 'sending', { can: ['stop'], ...(hurry ? { hurry } : {}) }),
      look = (hurry?: 'offered' | 'asked') => itemsOf({ ...emptyOverview, sent: [stuck(hurry)] }, () => null)[0]!;
    expect([look(), look('offered'), look('asked')].map((x) => [x.slow, x.may])).toEqual([
      [undefined, ['stop']],
      ['offered', ['hurry', 'stop']],
      ['asked', ['stop']],
    ]);
    expect(meansOf(look())).toBe('Usually under a minute. Not arrived yet.');
    expect(meansOf(look('offered'))).toContain('only one can arrive');
    expect(meansOf(look('asked'))).toContain('we are replacing it with a higher fee');
    const s = stand((c) => (c.path.endsWith('/hurry') ? { ok: true, data: stuck('asked') } : null), {
        ...emptyOverview,
        sent: [stuck('offered')],
      }),
      { id } = look('offered');
    expect(await s.pay.act(id, 'hurry')).toEqual({ ok: true });
    expect(s.calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual([`/v1/payments/${id}/hurry`]);
    // Nothing is signed for it: what they signed is what goes.
    expect(s.sign).not.toHaveBeenCalled();
  });
  it('offers only what the service says can be done', () => {
    expect(of(20)?.may).toEqual(['yes', 'no', 'no for good']);
    expect(of(22)?.may).toEqual(['take back']);
    expect(of(5)?.may).toEqual([]);
  });
});

describe('a link', () => {
  const secret = `0x${'ab'.repeat(32)}` as const,
    { token, chainId } = emptyOverview.standing,
    domain = { name: 'USDC', version: '2', chainId, verifyingContract: token as `0x${string}` },
    vault = vaultAddress(domain.verifyingContract, LONGEST_LINK),
    at = { chainId, vault },
    THEM = `0x${'9'.repeat(40)}` as const;
  /** As the service answers whoever makes a link. */
  const putIn = (body: Record<string, unknown>, other: { claimKey?: `0x${string}`; vault?: `0x${string}`; hours?: bigint } = {}) => {
    const link = { ...links[0]!, id: body['id'] as string },
      end = BigInt(Date.parse(link.openUntil) / 1000),
      terms = { sender: ME, claimKey: other.claimKey ?? (body['claimKey'] as `0x${string}`), amount: 20_000_000n, expiresAt: end } as const,
      typedData = depositTypedData(domain, other.vault ?? vault, { terms, validBefore: end - 7n * 86_400n + (other.hours ?? 1n) * 3_600n });
    return { link, toSign: [{ id: link.id, typedData }] };
  };
  // Catches: money for one link that a changed answer puts into another one, or that somebody can still take days later.
  it('puts money only into the one contract, and only for the secret that is in this browser', async () => {
    for (const [what, other] of Object.entries({ secret: { claimKey: THEM }, contract: { vault: THEM }, time: { hours: 25n } })) {
      const s = stand((c) => (c.path === '/v1/links' ? { ok: true, data: putIn(c.body, other) } : null));
      expect(await s.pay.review({ do: 'link', amount: '20', days: 7, opened: 9 }), what).toHaveProperty('refused', 'next.pay_differs');
      expect(s.sign).not.toHaveBeenCalled();
    }
  });
  // Catches: a signature that comes in later for something which the service had taken for only looked at, so that no other device ever heard of it.
  it('asks the wallet only after the service has noted the press', async () => {
    const made = (c: Call) => (c.path === '/v1/links' ? { ok: true as const, data: putIn(c.body) } : null);
    for (const d of [draft(), { do: 'link', amount: '20', days: 7, opened: 9 } as const]) {
      const s = stand(made),
        r = await reviewed(s, d),
        noted = () => s.calls.some((c) => c.path === `/v1/reviews/${r.id}/pressed`);
      expect(noted()).toBe(false);
      const before: boolean[] = [];
      s.sign.mockImplementationOnce(async () => (before.push(noted()), { status: 'rejected' }) as SignResult);
      await s.pay.send(r, []);
      expect(before).toEqual([true]);
      const deaf = stand((c, n) => (c.path === '/v1/overview' && n > (d.do === 'link' ? 0 : 1) ? LOST : made(c)));
      expect(await deaf.pay.send(await reviewed(deaf, d), [])).toMatchObject({ result: 'refused', code: 'next.pay_away' });
      expect(deaf.sign).not.toHaveBeenCalled();
    }
  });
  // Catches: "take back" or "stop" that has the wallet sign something else, whatever it is.
  it('stops and takes back with the words for that and no others', async () => {
    const open = links.find((l) => l.state === 'open')!,
      going = payment(2, 'sending'),
      number = nonceOf(ownId('sam', going.id)),
      its = {
        sender: ME,
        claimKey: open.claimKey as `0x${string}`,
        amount: 20_000_000n,
        expiresAt: BigInt(Date.parse(open.openUntil) / 1000),
      } as const,
      id = linkId(at, its),
      other = linkId(at, { ...its, amount: 21_000_000n }),
      cancel = (n: number, nonce: string = n === 2 ? number : id, authorizer: string = ME): ToSign => ({
        id: toSign(n).id,
        typedData: {
          domain,
          types: {
            CancelAuthorization: [
              { name: 'authorizer', type: 'address' },
              { name: 'nonce', type: 'bytes32' },
            ],
          },
          primaryType: 'CancelAuthorization',
          message: { authorizer, nonce },
        },
      }),
      back = { id: open.id, typedData: takeBackTypedData(at, id) },
      order: ToSign = {
        id: going.id,
        typedData: { domain, types: { Order: [{ name: 'to', type: 'address' }] }, primaryType: 'Order', message: { to: THEM } },
      },
      asked = async (what: 'stop' | 'take back', all: ToSign[]) => {
        const s = stand(
          (c) =>
            c.path.endsWith('-words')
              ? { ok: true, data: { toSign: all } }
              : c.path.endsWith('/stop')
                ? { ok: true, data: payment(2, 'stopping') }
                : c.path.endsWith('/take-back')
                  ? { ok: true, data: { ...open, state: 'leaving', goes: 'back' } }
                  : null,
          { ...emptyOverview, sent: [going], links: [open] },
        );
        const answer = await s.pay.act(what === 'stop' ? going.id : open.id, what);
        return 'ok' in answer ? s.sign.mock.calls.length : answer.refused;
      };
    expect(await asked('stop', [cancel(2)])).toBe(1);
    // Under the id that it has at the service, as somebody else's request has it.
    expect(await asked('stop', [cancel(2, nonceOf(going.id))])).toBe(1);
    expect(await asked('take back', [back, cancel(3)])).toBe(2);
    // Both fit each other, and are for another link of theirs.
    const otherOne = { ...back, typedData: takeBackTypedData(at, other) };
    const elsewhere = { ...back, typedData: takeBackTypedData({ ...at, vault: THEM }, id) };
    for (const all of [[], [order], [word('20')], [cancel(3)], [cancel(2), order], [cancel(2, number, THEM)], [cancel(2, id)]])
      expect(await asked('stop', all)).toBe('next.pay_differs');
    for (const all of [
      [back],
      [elsewhere, cancel(3)],
      [back, cancel(3, `0x${'ce'.repeat(32)}`)],
      [back, order],
      [cancel(3), back],
      [otherOne, cancel(3, other)],
    ])
      expect(await asked('take back', all)).toBe('next.pay_differs');
  });
  // Catches: a link that somebody opens and whose money goes to a stranger.
  it('collects only into the wallet that is open here', async () => {
    const stop = open('sam').stop;
    try {
      for (const [claim, good] of [
        [claimTypedData(at, `0x${'cd'.repeat(32)}`, ME), true],
        [claimTypedData(at, `0x${'cd'.repeat(32)}`, THEM), false],
        [claimTypedData({ ...at, vault: THEM }, `0x${'cd'.repeat(32)}`, ME), false],
        [takeBackTypedData(at, `0x${'cd'.repeat(32)}`), false],
      ] as const) {
        const s = stand((c) => (c.path.endsWith('/collect') ? { ok: true, data: { ...linkForMe, state: 'leaving' } } : null));
        s.came.set({ link: linkForMe, claim });
        expect((await s.pay.collect()).result).toBe(good ? 'accepted' : 'refused');
        expect(s.calls.filter((c) => c.path.endsWith('/collect'))).toHaveLength(good ? 1 : 0);
      }
    } finally {
      forgetLink();
      stop();
    }
  });
  // Catches: a press that never ends because a part of the app didn't load, as after a new version, and one that says so although it went out.
  it('says that a press did nothing when a part of the app doesn’t load, and the next one collects', async () => {
    const stop = open('sam').stop,
      s = stand((c) => (c.path.endsWith('/collect') ? { ok: true, data: { ...linkForMe, state: 'leaving' } } : null)),
      collected = () => s.calls.filter((c) => c.path.endsWith('/collect'));
    try {
      s.came.set({ link: linkForMe, claim: claimTypedData(at, `0x${'cd'.repeat(32)}`, ME) });
      vi.doMock('viem/accounts', () => {
        throw new Error('TEST: the file is gone');
      });
      expect(await s.pay.collect()).toMatchObject({ result: 'refused', code: 'next.not_loaded' });
      expect(collected()).toHaveLength(0);
      vi.doUnmock('viem/accounts');
      expect((await s.pay.collect()).result).toBe('accepted');
      expect(collected()).toHaveLength(1);
    } finally {
      vi.doUnmock('viem/accounts');
      forgetLink();
      stop();
    }
  });
  // Catches: "you collected it" to whoever came second, whose wallet got nothing.
  it('says that it was collected only to whoever has the money, also when the answer was lost', async () => {
    const stop = open('sam').stop,
      claim = claimTypedData(at, `0x${'cd'.repeat(32)}`, ME),
      by = (me: boolean): Link => ({
        ...linkForMe,
        state: 'collected',
        arrived: true,
        can: [],
        collectedBy: me ? { handle: 'sam', handleThen: null, me: true } : null,
      });
    try {
      for (const me of [true, false]) {
        const s = stand((c) =>
          c.path.endsWith('/collect')
            ? LOST
            : c.path === `/v1/links/${linkForMe.code}`
              ? { ok: true, data: { link: by(me), claim: null } }
              : null,
        );
        s.came.set({ link: linkForMe, claim });
        expect(await s.pay.collect()).toMatchObject(
          me ? { result: 'accepted', item: linkForMe.id } : { result: 'refused', code: 'personal_pay.link_not_open' },
        );
        const [item] = itemsOf({ ...emptyOverview, links: [by(me)] }, () => null);
        expect(item?.state).toBe(me ? 'collected' : 'ended');
      }
    } finally {
      forgetLink();
      stop();
    }
  });
  // Catches: "it is on its way to your wallet" to whoever was too late, and "somebody collects it" to its sender, about a link that went back.
  it('that went back is its sender’s again, on both sides', async () => {
    const stop = open('sam').stop,
      claim = claimTypedData(at, `0x${'cd'.repeat(32)}`, ME),
      sam = { handle: 'sam', handleThen: null, me: true },
      nobody = { state: 'ended', who: { handle: 'nina' }, note: null, proof: null };
    try {
      for (const state of ['returned', 'leaving'] as const) {
        // Also from a service that still names whoever had signed for it.
        const back: Link = {
          ...linkForMe,
          state,
          final: state === 'returned',
          goes: state === 'leaving' ? 'back' : null,
          arrived: true,
          can: [],
          transaction: { hash: `0x${'5'.repeat(64)}`, url: 'https://example.test/tx' },
          collectedBy: sam,
        };
        expect(itemsOf({ ...emptyOverview, links: [back] }, () => null)).toMatchObject([nobody]);
        const its = { ...back, from: sam, collectedBy: { handle: 'kim', handleThen: null, me: false } };
        expect(itemsOf({ ...emptyOverview, links: [its] }, () => null)).toMatchObject([{ state: 'back', who: null, note: 'For you' }]);
        const s = stand((c) =>
          c.path.endsWith('/collect')
            ? LOST
            : c.path === `/v1/links/${linkForMe.code}`
              ? { ok: true, data: { link: back, claim: null } }
              : null,
        );
        s.came.set({ link: linkForMe, claim });
        expect(await s.pay.collect()).toMatchObject({ result: 'refused', code: 'personal_pay.link_not_open' });
        s.came.set({ link: back, claim: null });
        expect(known(s.pay.came.read())).toMatchObject({ can: false, words: expect.stringContaining('No longer available') });
        // It stands in no list of the service, and whoever pressed for it still reads what became of it.
        expect(known(s.pay.items.read())).toMatchObject([nobody]);
      }
    } finally {
      forgetLink();
      stop();
    }
  });
  // Catches: somebody new who signed up for a link and reads the sum without a button, and without a word about why.
  it('says to somebody new that their wallet comes first, and can be collected once it is there', () => {
    const stop = open('sam').stop,
      claim = claimTypedData(at, `0x${'cd'.repeat(32)}`, ME),
      s = stand();
    try {
      s.address.set(null);
      s.came.set({ link: linkForMe, claim: null });
      expect(known(s.pay.came.read())).toMatchObject({
        words: 'Your wallet isn’t ready yet. Once it is, you can take it here.',
        can: false,
      });
      s.address.set(ME);
      s.came.set({ link: linkForMe, claim });
      expect(known(s.pay.came.read())).toMatchObject({ words: null, can: true });
      expect(s.linkReads).toEqual([`next-people-pay-link:sam ${linkForMe.code} no wallet`, `next-people-pay-link:sam ${linkForMe.code}`]);
    } finally {
      forgetLink();
      stop();
    }
  });
  // Catches: "it is on its way to your wallet" for good, about money that has long been there, and an hour without its day once the day is over.
  it.each([
    { now: '2026-12-31T12:00:00', collected: '2026-12-31T11:59:00', says: 'at 11:59' },
    { now: '2026-12-31T00:00:30', collected: '2026-12-31T00:00:00', says: 'at 00:00' },
    { now: '2026-12-31T23:59:59', collected: '2026-12-31T00:00:00', says: 'at 00:00' },
    { now: '2026-12-31T00:00:30', collected: '2026-12-30T23:59:30', says: 'on 30 Dec' },
    { now: '2026-12-31T12:00:00', collected: '2026-12-30T12:00:00', says: 'on 30 Dec' },
    { now: '2026-12-31T00:00:30', collected: '2026-12-28T00:00:30', says: 'on 28 Dec' },
    { now: '2026-12-31T12:00:00', collected: '2026-12-28T12:00:00', says: 'on 28 Dec' },
  ])('that was used says who has it, since when, and that nothing is left to do: $says at $now', ({ now, collected, says }) => {
    // Without a zone both are the clock of this device, whatever its zone is.
    vi.setSystemTime(new Date(now));
    const stop = open('sam').stop,
      sam = { handle: 'sam', handleThen: null, me: true },
      s = stand(),
      came = (some: Partial<Link>) => {
        s.came.set({ link: { ...linkForMe, can: [], ...some }, claim: null });
        return known(s.pay.came.read())!;
      },
      mine = { goes: 'to_collector', collectedBy: sam } as const,
      collectedAt = new Date(collected).toISOString();
    try {
      // On its way it stays open, because it can still fail.
      expect(came({ state: 'leaving', ...mine })).toMatchObject({ words: 'It is on its way to your wallet.', can: false });
      expect(came({ state: 'leaving', ...mine }).over).toBeUndefined();
      for (const state of ['leaving', 'collected'] as const) {
        expect(came({ state, arrived: true, ...mine, collectedAt })).toMatchObject({
          words: `You collected it ${says}. It is in your wallet.`,
          over: true,
        });
        expect(came({ state, arrived: true, ...mine }).words).toBe('You collected it. It is in your wallet.');
      }
      expect(came({ state: 'collected', arrived: true })).toMatchObject({
        words: expect.stringContaining('it was collected or went back'),
        over: true,
      });
      expect(came({ state: 'returned' }).over).toBe(true);
      for (const some of [{ state: 'open', can: ['collect'] }, { state: 'sending' }, { state: 'unclear' }] as const)
        expect(came(some as Partial<Link>).over).toBeUndefined();
    } finally {
      forgetLink();
      stop();
    }
  });
  // Catches: Home with the same dialog at every page load, from any room, until somebody closes it.
  it('that was used stays for the page that showed it, and the next one opens without it', () => {
    const { stop } = open('sam');
    expect(left()).toContain('ab'.repeat(8));
    letLinkGo();
    expect(cameLink.read()?.secret).toBe(secret);
    expect(left()).not.toContain('ab'.repeat(8));
    stop();
    // A page load.
    forgetLink();
    const next = watchPayLinks(box<string | null | undefined>('sam'));
    expect(cameLink.read()).toBeNull();
    next();
    // Opened again on purpose, it is there again.
    const again = open('sam');
    expect(cameLink.read()?.secret).toBe(secret);
    expect(left()).toContain('ab'.repeat(8));
    again.stop();
    forgetLink();
  });
  it('leaves the address at once, and its secret goes to nobody', async () => {
    history.replaceState(null, '', new URL(linkUrl(location.origin, linkForMe.code, secret)).pathname + `#pay=${linkForMe.code}.${secret}`);
    watchPayLinks(box<string | null | undefined>('sam'))();
    expect(location.href).not.toContain('ab'.repeat(8));
    expect(readLink(`${linkForMe.code}.0x12`)).toBeNull();
    const s = stand((c) => (c.path === '/v1/links' ? { ok: true, data: putIn(c.body) } : null));
    await reviewed(s, { do: 'link', amount: '20', days: 7, opened: 9 });
    const [id, made] = Object.entries(known(s.secrets.read()))[0]!;
    expect(id).toBe(s.calls[0]!.body['id']);
    expect(JSON.stringify(s.calls)).not.toContain(made.slice(2));
  });

  /** This page with the link in its address. Undefined: nobody has said yet who is signed in. */
  const open = (first: string | null | undefined) => {
    const who = box(first);
    location.hash = `#pay=${linkForMe.code}.${secret}`;
    return { who, stop: watchPayLinks(who) };
  };
  const left = (): string => JSON.stringify([{ ...sessionStorage }, { ...localStorage }]);

  // Catches: on a laptop that two people use, the next one in this tab being offered the money of a link that the one before had opened.
  it('is theirs once somebody signed in has seen it, and goes with their sign-out', () => {
    const { who, stop } = open('sam');
    expect(cameLink.read()?.secret).toBe(secret);
    who.set(null);
    expect(cameLink.read()).toBeNull();
    expect(left()).not.toContain('ab'.repeat(8));
    who.set('kim');
    expect(cameLink.read()).toBeNull();
    stop();
  });
  // Catches: on a computer two people use, whom somebody chose as friends, which accounts are theirs, and the key that opens them.
  it('leaves nothing of somebody’s protected money after their sign-out, and nothing of anybody else’s goes', () => {
    const names = ['draft', 'theirs', 'requests', 'flights'].map((one) => `protected-${one}`),
      ofSam = [...names, 'main-key', 'main-key-shown'].map((one) => `intafaced.next.sam.${one}`).concat('if.next.protected-at.sam'),
      // How they set up their screens is no secret (`left-behind.ts`).
      stays = ['intafaced.next.sam.desk:boxes', 'intafaced.next.sam.desk:keys', 'if.next.protected-atlas.sam'];
    for (const one of [...ofSam, ...stays]) localStorage.setItem(one, '"0xsafe"');
    const { who, stop } = open('sam'),
      has = (all: readonly string[]) => all.filter((one) => localStorage.getItem(one) !== null);
    expect(has(ofSam)).toEqual(ofSam);
    // While the app asks who they are after a reload, everything waits.
    who.set(undefined);
    expect(has(ofSam)).toEqual(ofSam);
    who.set(null);
    expect(has(ofSam)).toEqual([]);
    expect(has(stays)).toEqual(stays);
    stays.forEach((one) => localStorage.removeItem(one));
    stop();
  });
  it('never shows it to somebody else who comes without a sign-out in between, not for one read', () => {
    const { who, stop } = open('sam'),
      seen: unknown[] = [];
    const off = derive((get) => [get(who), get(cameLink)?.secret ?? null] as const);
    const end = off.watch(() => seen.push(off.read()));
    who.set('kim');
    expect(seen.filter((x) => (x as readonly unknown[])[0] === 'kim' && (x as readonly unknown[])[1] !== null)).toEqual([]);
    expect(cameLink.read()).toBeNull();
    expect(left()).not.toContain('ab'.repeat(8));
    end();
    stop();
  });

  // Catches: a link that is lost to whoever has to sign in first, or to a reload while the app still asks who they are.
  it('stays for whoever opens it signed out and signs in then, also over a reload', () => {
    const first = open(null);
    expect(cameLink.read()?.secret).toBe(secret);
    first.stop();
    const who = box<string | null | undefined>(undefined);
    let stop = watchPayLinks(who);
    expect(cameLink.read()?.secret).toBe(secret);
    who.set('sam');
    expect(cameLink.read()?.secret).toBe(secret);
    stop();
    who.set(undefined);
    stop = watchPayLinks(who);
    expect(cameLink.read(), 'shown before anybody said who this is').toBeNull();
    who.set('sam');
    expect(cameLink.read()?.secret).toBe(secret);
    stop();
    stop = watchPayLinks(box<string | null | undefined>('kim'));
    expect(cameLink.read()).toBeNull();
    expect(left()).not.toContain('ab'.repeat(8));
    stop();
    forgetLink();
  });

  // Catches: a tab with a link that lay open signed out while somebody signed in and out in another one, and then offered it to the next person (#20517).
  it('in a tab that nobody touched is never handed to whoever comes after the first person', () => {
    const first = open(null),
      tab = sessionStorage.getItem('if.pay.link')!;
    first.stop();
    /** The other tab, which has no link of its own. */
    const other = (...people: (string | null)[]): void => {
      forgetLink();
      const who = box<string | null | undefined>(undefined),
        stop = watchPayLinks(who);
      for (const one of people) who.set(one);
      stop();
    };
    /** The tab with the link is loaded again, and this is who is signed in by then. */
    const back = (now: string | null): string | undefined => {
      forgetLink();
      sessionStorage.setItem('if.pay.link', tab);
      const who = box<string | null | undefined>(undefined),
        stop = watchPayLinks(who);
      who.set(now);
      const is = cameLink.read()?.secret;
      stop();
      return is;
    };
    expect(back(null)).toBe(secret);
    other('sam');
    expect(back('sam')).toBe(secret);
    other(null);
    expect(back(null)).toBeUndefined();
    other('kim');
    expect(back('kim')).toBeUndefined();
    expect(left()).not.toContain('ab'.repeat(8));
    // Somebody who was here before the link came doesn't count.
    other(null);
    const next = open(null);
    next.who.set('kim');
    expect(cameLink.read()?.secret).toBe(secret);
    next.stop();
    forgetLink();
  });

  // Catches: the key of a link that somebody made and nobody has collected yet, left behind in the browser after they signed out.
  // Catches: a signed payment and what it was for, readable in a browser that its owner has left.
  it('leaves nothing of what they paid to whoever uses this browser next', () => {
    const own = ['pay-links', 'pay-waits', 'pay-made', 'pay-paid-at'];
    for (const name of own) localStorage.setItem(`intafaced.next.sam.${name}`, JSON.stringify({ one: secret }));
    localStorage.setItem('intafaced.next.sam.wallet', '"mine"');
    const who = box<string | null | undefined>(undefined),
      stop = watchPayLinks(who);
    who.set('sam');
    for (const name of own) expect(localStorage.getItem(`intafaced.next.sam.${name}`)).toContain(secret);
    who.set(null);
    expect(left()).not.toContain('ab'.repeat(8));
    expect(localStorage.getItem('intafaced.next.sam.wallet')).toBe('"mine"');
    stop();
  });
});
