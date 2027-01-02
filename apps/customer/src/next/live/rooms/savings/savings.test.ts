import type { Overview, SavingsPlan, ToSign } from '@intafaced/savings-contract';
import { fills, overviews } from '@intafaced/savings-contract/examples';
import { permitTypedData, planTypedData, savingsPlace, stopTypedData } from '@intafaced/savings-pool';
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient, ApiResult } from '../../../../shared/api';
import type { RoomDeps } from '../index';
import { createSavings } from './index';
import { wrongPlan, wrongStop } from './may-sign';
import { asksSavings, since, type SavingsDeps } from './reading';

const TOKEN = '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
  ME = '0x1111111111111111111111111111111111111111',
  POOL = '0x2222222222222222222222222222222222222222',
  RUNNER = '0x3333333333333333333333333333333333333333',
  EVE = '0x4444444444444444444444444444444444444444';
const { address: OURS } = savingsPlace(TOKEN),
  AT = { chainId: 84532, savings: OURS },
  now = Math.floor(Date.now() / 1000),
  endsAt = now + 365 * 86_400,
  plan: SavingsPlan = { keep: '200', most: '10000', until: new Date(endsAt * 1000).toISOString() },
  read = { person: ME, keep: '200', most: '10000', dollars: { chainId: 84532, token: TOKEN } };
const permit = (token: string, name: string, more: { owner?: string; savings?: string; deadline?: number } = {}) =>
  permitTypedData(
    { name, version: '2', chainId: 84532, verifyingContract: token as `0x${string}` },
    {
      owner: (more.owner ?? ME) as `0x${string}`,
      savings: (more.savings ?? OURS) as `0x${string}`,
      nonce: 0n,
      deadline: BigInt(more.deadline ?? now + 3_600),
    },
  );
const words = (change: Partial<Parameters<typeof planTypedData>[1]> = {}, at = AT): ToSign[] => [
  {
    part: 'plan',
    typedData: planTypedData(at, {
      person: ME,
      runner: RUNNER,
      pool: POOL,
      keep: 200_000_000n,
      most: 10_000_000_000n,
      number: 1n,
      endsAt: BigInt(endsAt),
      ...change,
    }),
  },
];
const all = (): ToSign[] => [
  ...words(),
  { part: 'dollars', typedData: permit(TOKEN, 'USDC') },
  { part: 'shares', typedData: permit(POOL, 'Practice savings') },
];

// Catches: a wallet that signs something else than the person read, because a service of ours was taken over or is wrong.
describe('what the wallet may be asked for', () => {
  it('signs the plan as it was read, alone and with its two permissions', async () => {
    expect(await wrongPlan(all(), plan, read)).toBeNull();
    expect(await wrongPlan(words(), plan, read)).toBeNull();
  });
  it('signs no other amount, person, end, network or contract', async () => {
    const others: ToSign[][] = [
      words({ keep: 1n }),
      words({ most: 10_000_000_001n }),
      words({ person: EVE }),
      words({ endsAt: BigInt(endsAt + 1) }),
      words({}, { ...AT, savings: EVE }),
      words({}, { ...AT, chainId: 8453 }),
    ];
    for (const other of others) expect(await wrongPlan(other, plan, read)).toMatch(/Nothing was signed|another wallet/);
  });
  it('gives nobody else a permission, and none for something it didn’t read about', async () => {
    const [words_, dollars, shares] = all() as [ToSign, ToSign, ToSign];
    const wrong: ToSign[][] = [
      [words_, { part: 'dollars', typedData: permit(TOKEN, 'USDC', { savings: EVE }) }, shares],
      [words_, { part: 'dollars', typedData: permit(EVE, 'USDC') }, shares],
      [words_, dollars, { part: 'shares', typedData: permit(EVE, 'Practice savings') }],
      [words_, { part: 'dollars', typedData: permit(TOKEN, 'USDC', { deadline: now + 86_400 }) }, shares],
      [words_, dollars],
      [words_, dollars, shares, { part: 'stop', typedData: stopTypedData(AT, ME, 1n) }],
    ];
    for (const one of wrong) expect(await wrongPlan(one, plan, read)).toMatch(/Nothing was signed/);
  });
  it('stops savings, and signs nothing else for it', async () => {
    const stop: ToSign[] = [{ part: 'stop', typedData: stopTypedData(AT, ME, 3n) }];
    expect(await wrongStop(stop, read)).toBeNull();
    expect(await wrongStop([{ part: 'stop', typedData: stopTypedData(AT, EVE, 3n) }], read)).not.toBeNull();
    expect(await wrongStop([{ part: 'stop', typedData: permit(TOKEN, 'USDC') }], read)).not.toBeNull();
    expect(await wrongStop([...stop, ...words()], read)).not.toBeNull();
  });
});

const saved = overviews.on.savings!,
  free200 = overviews.on.free!;
const partial = <T>(some: Partial<T>): T => some as T;
type Answer = { ok: true; data: unknown } | { ok: false; reason: string; message: string; code?: string };
/** The service, answering in this order. */
function service(...answers: Answer[]) {
  const asked: { path: string; id: string | null; pays?: string | undefined }[] = [];
  const api = partial<ApiClient>({
    scopedRest: async <T>(_: string, path: string, __: unknown, { body }: { body?: unknown } = {}) => {
      const { id = null, pays } = (body ?? {}) as { id?: string; pays?: string };
      asked.push({ path, id, pays });
      return (answers.shift() ?? { ok: false, reason: 'unreachable', message: '' }) as ApiResult<T>;
    },
  });
  const savings = asksSavings({
    api: () => api,
    userId: { read: () => 'me', watch: () => () => undefined },
    read: () => ({ read: () => ({ data: null, failure: null, at: 0 }), watch: () => () => undefined }),
    again: () => undefined,
    wait: async () => undefined,
  });
  return { savings, asked };
}
const [, coming, there, notThere] = fills.map((data): Answer => ({ ok: true, data })) as [Answer, Answer, Answer, Answer];
const lost: Answer = { ok: false, reason: 'uncertain', message: '' };

// Catches: money that is brought back twice because an answer was lost, and a payment that can never be tried again after a "no".
describe('money that comes back for a payment', () => {
  it('asks again under the same id until it is there', async () => {
    const { savings, asked } = service(lost, coming, coming, there);
    expect(await savings.bring('rent', '500')).toBeNull();
    const [first, second] = asked;
    expect(second?.id).toBe(first?.id);
    expect(asked.slice(2).every((one) => one.path === `/v1/fills/${first?.id}`)).toBe(true);
  });
  // Catches: money that comes out for a payment nobody can name, so that it is given to the next one, or kept for one that has gone.
  it('says for which payment it is, by the number that is signed', async () => {
    const { savings, asked } = service(there, there);
    const pays = `0x${'1f'.repeat(32)}`;
    await savings.bring('rent', '500', pays);
    await savings.bring('food', '20');
    expect(asked.map((one) => one.pays)).toEqual([pays, undefined]);
  });
  it('says why it didn’t come, and the next try is a new one', async () => {
    const short: Answer = { ok: false, reason: 'error', code: 'savings.pool_short', message: 'Only $20 of your savings can come out.' };
    const { savings, asked } = service(short, notThere, there);
    expect((await savings.bring('rent', '500'))?.words).toContain('Only $20');
    expect((await savings.bring('rent', '500'))?.refused).toBe('next.savings_short');
    expect(await savings.bring('rent', '500')).toBeNull();
    expect(new Set(asked.map((one) => one.id)).size).toBe(3);
  });
  it('counts only what can leave this second, and nothing that is old or unread', () => {
    const { savings } = service();
    const come = (data: Overview | null, mine: string = free200, ago = 0) =>
      savings.canCome({ data, failure: null, at: Date.now() - ago }, mine);
    expect(come(overviews.on)).toBe(saved.canLeaveNow);
    expect(come(overviews.short)).toBe('120.5');
    expect(come(overviews.unseen)).toBeNull();
    expect(come(overviews.on, free200, 120_000)).toBeNull();
    // Catches: savings that nobody can pay with, only because nothing happened on the network for a minute.
    const quiet = { block: '1', at: new Date(Date.now() - 600_000).toISOString() };
    expect(come({ ...overviews.on, asOf: quiet })).toBe(saved.canLeaveNow);
    // Catches: "nothing can come" and "nobody can say" told alike, so that $0 stood where nobody had read it.
    expect(come({ ...overviews.on, savings: { ...saved, canLeaveNow: '0', why: 'lent_out' } })).toBe('0');
    expect(come({ ...overviews.on, wallet: false, savings: null, asOf: null })).toBe('0');
    expect(come(null)).toBeNull();
    // Catches: $800 to pay with that would come out to the wallet they had before.
    expect(come(overviews.elsewhere)).toBe('0');
    // Catches: a figure that still counts on savings which stopped answering, and one that jumps because a single look got lost.
    const failure = { ok: false, reason: 'unreachable', message: '' } as const,
      since = (ms: number) => ({ data: overviews.on, failure, at: Date.now() - ms });
    expect(savings.canCome(since(20_000), free200)).toBeNull();
    expect(savings.canCome(since(6_000), free200)).toBe(saved.canLeaveNow);
    expect(come({ ...overviews.on, free: null })).toBeNull();
  });
  // Catches: $150 too much in all for a second on the device that pays: its wallet shows what came before the savings are read again.
  it('is out of the savings as soon as this device hears that it landed, once', () => {
    const out = (state: 'sending' | 'arrived', block: string | null): Overview['moves'][number] => ({
      ...overviews.on.moves[0]!,
      id: 'back',
      way: 'out',
      state,
      amount: '150',
      transaction: block === null ? null : { hash: `0x${'a'.repeat(64)}`, url: null, block },
    });
    const at = (block: string, worth: string, canLeaveNow: string, ...moves: Overview['moves']): Overview => ({
      ...overviews.on,
      asOf: { block, at: new Date().toISOString() },
      savings: { ...saved, worth, canLeaveNow },
      moves,
    });
    const of = ({ asOf, savings, moves }: Overview) => [asOf?.block, savings?.worth, savings?.canLeaveNow, moves.map((one) => one.state)];
    const landed = out('arrived', '11'),
      then = ['10', '249', '249', ['arrived']];
    expect(of(since(at('10', '399', '399'), landed))).toEqual(then);
    expect(of(since(at('10', '399', '249', out('sending', null)), landed))).toEqual(then);
    // Read at that block, or before anything is known of it.
    expect(of(since(at('11', '249', '249', landed), landed))).toEqual(['11', ...then.slice(1)]);
    const before = at('10', '399', '249', out('sending', null));
    expect(since(before, out('sending', null))).toBe(before);
    expect(since(before, undefined)).toBe(before);
  });
  // Catches: $300 twice in all, because a second payment came out of the savings before anybody read them after the first.
  it('takes each of them out once when several came out before the savings are read again', async () => {
    const read = overviews.on,
      out = (id: string, amount: string, block: string): Overview['moves'][number] => ({
        ...read.moves[0]!,
        id,
        way: 'out',
        state: 'arrived',
        amount,
        transaction: { hash: `0x${'a'.repeat(64)}`, url: null, block },
      });
    let data: Overview = { ...read, asOf: { block: '10', at: new Date().toISOString() }, savings: { ...saved, worth: '1000' }, moves: [] };
    // The first is heard of again, and the last two lie in the same block.
    const come = [out('one', '300', '11'), out('two', '200', '12'), out('one', '300', '11'), out('three', '50', '12')];
    const savings = asksSavings({
      api: () =>
        partial<ApiClient>({
          scopedRest: async <T>() => ({ ok: true, data: { id: 'x', need: '1', state: 'there', move: come.shift() } }) as ApiResult<T>,
        }),
      userId: { read: () => 'twice', watch: () => () => undefined },
      read: (() => ({ read: () => ({ data, failure: null, at: Date.now() }), watch: () => () => undefined })) as SavingsDeps['read'],
      again: () => undefined,
    });
    const worth = () => {
      const now = savings.said.read();
      return 'value' in now ? now.value.savings?.worth : null;
    };
    const seen = [];
    for (const payment of ['a', 'b', 'c', 'd']) {
      expect(await savings.bring(payment, '1')).toBeNull();
      seen.push(worth());
    }
    expect(seen).toEqual(['700', '500', '500', '450']);
    // Read at their block or later, the savings say it themselves.
    data = { ...data, asOf: { block: '11', at: new Date().toISOString() }, savings: { ...saved, worth: '700' } };
    expect(savings.said.read()).toMatchObject({ value: { savings: { worth: '450' } } });
    data = { ...data, asOf: { block: '12', at: new Date().toISOString() }, savings: { ...saved, worth: '450' } };
    expect(savings.said.read()).toMatchObject({ value: { savings: { worth: '450' } } });
  });
  // Catches: $900 to spend on $600, because $300 had just moved and stood in both answers (red team, 31 Dec 2026).
  it('counts money that moves between the wallet and savings once, whichever of the two is read first', () => {
    const { savings } = service();
    const at = (free: string, canLeaveNow: string): Overview => ({
      ...overviews.on,
      free,
      savings: { ...saved, canLeaveNow },
    });
    const both = (mine: string, one: Overview): number =>
      Number(mine) + Number(savings.canCome({ data: one, failure: null, at: Date.now() }, mine));
    const [before, after] = [at('100', '500'), at('400', '200')];
    expect([both('100', before), both('400', before), both('400', after), both('100', after)]).toEqual([600, 600, 600, 300]);
    // Read before it came back, the wallet's figure lacks it. A later answer of the savings says how much, and an earlier one nothing.
    const [then, late] = ['2026-12-31T10:00:00.000Z', '2026-12-31T10:00:04.000Z'],
      later: Overview & { asOf: { block: string; at: string } } = { ...after, asOf: { block: '2', at: late }, freeAt: undefined };
    const rise = (one: Overview | null, free: string | null, freeAt: string | null) => savings.cameSince(one, { free, freeAt });
    expect(rise(later, '100', then)).toBe('300');
    // Its own figure of the wallet can be of a later moment than the rest, and that moment counts.
    expect(rise({ ...later, asOf: { block: '1', at: then }, freeAt: late }, '100', then)).toBe('300');
    expect(rise({ ...later, freeAt: then }, '100', then)).toBe('0');
    expect([
      rise(later, '100', later.asOf.at),
      rise({ ...later, asOf: { block: '1', at: '2026-12-31T09:59:58.000Z' } }, '100', then),
      rise(later, '500', then),
      rise(later, '100', null),
      rise(later, null, then),
      rise({ ...later, free: null }, '100', then),
      rise({ ...later, asOf: null }, '100', then),
      rise(null, '100', then),
    ]).toEqual(Array(8).fill('0'));
    // The other way round, into savings.
    expect([both('400', after), both('100', before), both('400', before)]).toEqual([600, 600, 600]);
    // They paid it all a moment ago: what is left in savings stays theirs to pay with, and nothing is below zero.
    expect(both('0', before)).toBe(500);
    expect(both('900', before)).toBe(900);
  });
});

// Catches: savings at the wallet they had before that are never ended for good, because the open wallet was asked for the signature of the other.
it('asks the wallet that savings lie at to end them, and no other', async () => {
  const before = overviews.elsewhere.elsewhere,
    dollars = { chainId: 84532, token: TOKEN };
  const off = async (person: string) => {
    const signed: unknown[] = [],
      handed: unknown[] = [];
    const data = { toSign: [{ part: 'stop', typedData: stopTypedData(AT, person as `0x${string}`, 3n) }] };
    const savings = createSavings(
      partial<RoomDeps>({
        api: () =>
          partial<ApiClient>({
            scopedRest: async <T>(_: string, path: string, __: unknown, { body }: { body?: unknown } = {}) => {
              const overview = { ...overviews.elsewhere, dollars };
              if (path === '/v1/off/sign') handed.push(body);
              return { ok: true, data: path === '/v1/off' ? { ...data, overview } : overview } as ApiResult<T>;
            },
          }),
        userId: { read: () => 'me', watch: () => () => undefined },
        address: { read: () => ME, watch: () => () => undefined },
        alone: async (_, work) => ({ done: await work() }),
        sign: async (_, __, by) => (signed.push(by), { status: 'signed', signature: '0x5' }),
        read: () => ({ read: () => ({ data: null, failure: null, at: 0 }), watch: () => () => undefined }),
        again: () => undefined,
      }),
    );
    return { said: await savings.off(), signed, handed };
  };
  expect(await off(before)).toEqual({ said: null, signed: [before], handed: [{ signature: '0x5' }] });
  expect(await off(ME)).toMatchObject({ said: { refused: 'next.savings_differ' }, signed: [], handed: [] });
});

/** A service that remembers, and wallets that are opened and closed: savings that are off at the wallet `lies`. */
function offAt(lies: string) {
  let signed = false,
    on = false,
    losing = 0,
    open: string | null = null;
  const asked: string[] = [],
    questions: unknown[] = [],
    elsewhere = lies === ME ? null : lies,
    user = `off-${crypto.randomUUID()}`,
    read = { data: { ...overviews.off, canSignStop: true }, failure: null, at: Date.now() - 1 };
  const words = (): unknown => ({
    toSign: on || signed ? [] : [{ part: 'stop', typedData: stopTypedData(AT, lies as `0x${string}`, 3n) }],
    overview: { ...overviews.off, elsewhere, dollars: { chainId: 84532, token: TOKEN } },
  });
  const savings = createSavings(
    partial<RoomDeps>({
      api: () =>
        partial<ApiClient>({
          scopedRest: async <T>(_: string, path: string, __: unknown, { method = 'GET' }: { method?: string } = {}) => {
            asked.push(`${method} ${path}`);
            if (path === '/v1/off') return { ok: true, data: words() } as ApiResult<T>;
            if (on) return { ok: false, reason: 'error', code: 'savings.not_on', message: 'On again.' } as ApiResult<T>;
            signed = true;
            return (losing-- > 0 ? lost : { ok: true, data: overviews.off }) as ApiResult<T>;
          },
        }),
      userId: { read: () => user, watch: () => () => undefined },
      address: { read: () => (open === null ? ME : EVE), watch: () => () => undefined },
      brought: { read: () => open, watch: () => () => undefined },
      alone: async (_, work) => ({ done: await work() }),
      sign: async (_, __, by) => (questions.push(by), { status: 'signed', signature: '0x5' }),
      read: (() => ({ read: () => read, watch: () => () => undefined })) as RoomDeps['read'],
      again: () => undefined,
    }),
  );
  return {
    savings,
    asked,
    questions,
    opens: (name: string | null) => void (open = name),
    loses: (times: number) => void (losing = times),
    switchedOn: () => void (on = true),
  };
}
const SIGN = ['GET /v1/off', 'POST /v1/off/sign'];

// Catches: savings that were switched off while MetaMask was open and are never ended for good, a second signature for the same end, and savings switched
// off once more because the end of the ones before was asked for.
describe('the one signature that is left after savings were switched off', () => {
  it('is asked for at the wallet we made, once', async () => {
    const at = offAt(ME);
    expect(at.savings.waits.read()).toMatchObject({ value: 'Sign once to end your approval for deposits.' });
    at.opens('MetaMask');
    expect(await at.savings.off()).toBeNull();
    expect(await at.savings.end()).toMatchObject({ refused: 'next.savings_ours', words: expect.stringContaining('Nothing was signed.') });
    expect(at.questions).toEqual([]);
    at.opens(null);
    at.asked.length = 0;
    expect(await at.savings.end()).toBeNull();
    expect(at.asked).toEqual(SIGN);
    // What was read before it doesn't bring the line back.
    expect(at.savings.waits.read()).toMatchObject({ value: null });
    expect(await at.savings.end()).toBeNull();
    expect([at.questions.length, at.asked.at(-1)]).toEqual([1, 'GET /v1/off']);
  });
  it('is the one of the wallet they had before, whichever is open', async () => {
    const at = offAt(EVE);
    at.opens('MetaMask');
    expect(await at.savings.end()).toBeNull();
    expect([at.questions, at.asked]).toEqual([[EVE], SIGN]);
  });
  it('isn’t asked for again when its answer got lost', async () => {
    vi.useFakeTimers();
    try {
      const at = offAt(ME);
      at.loses(20);
      const first = at.savings.end();
      await vi.runAllTimersAsync();
      expect(await first).not.toBeNull();
      expect(await at.savings.end()).toBeNull();
      expect(at.questions.length).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
  it('ends nothing that was switched on again meanwhile', async () => {
    const at = offAt(ME);
    at.switchedOn();
    expect(await at.savings.end()).toBeNull();
    expect([at.questions, at.asked]).toEqual([[], ['GET /v1/off']]);
  });
});

// Catches: MetaMask asked to sign for the dollars of another wallet, and "the request doesn't match" under savings that were just switched off.
it('asks nothing of a wallet they brought: on says why, and off is off', async () => {
  const asked: string[] = [],
    sign = vi.fn<RoomDeps['sign']>();
  const savings = createSavings(
    partial<RoomDeps>({
      api: () =>
        partial<ApiClient>({
          scopedRest: async <T>(_: string, path: string) => {
            asked.push(path);
            return {
              ok: true,
              data: { toSign: [{ part: 'stop', typedData: stopTypedData(AT, ME, 3n) }], overview: overviews.on },
            } as ApiResult<T>;
          },
        }),
      userId: { read: () => 'me', watch: () => () => undefined },
      address: { read: () => EVE, watch: () => () => undefined },
      brought: { read: () => 'MetaMask', watch: () => () => undefined },
      alone: async (_, work) => ({ done: await work() }),
      sign,
      read: () => ({ read: () => ({ data: null, failure: null, at: 0 }), watch: () => () => undefined }),
      again: () => undefined,
    }),
  );
  expect(await savings.on({ keep: '200', most: '10000' })).toMatchObject({ refused: 'next.savings_ours' });
  expect(asked).toEqual([]);
  expect(await savings.off()).toBeNull();
  expect(asked).toEqual(['/v1/off']);
  expect(sign).not.toHaveBeenCalled();
});
