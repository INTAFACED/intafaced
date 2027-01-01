/** Follow a trader against a service that answers in its own contract: whose looks they are, what a press sends, and what it never sends. */
import { expect, it, vi } from 'vitest';
import { DRAWN, DRAWN_FROM } from '@intafaced/follow-contract/drawn';
import { EXAMPLES } from '@intafaced/follow-contract/examples';
import type { ApiResult } from '../../../shared/api';
import type { FollowTerms } from '../../plug/follow';
import type { Reading } from '../services';
import type { Answer, Store } from '../store';
import { followLater } from '../follow-later';
import { later } from '../later';
import { createFollow } from '.';

interface Call {
  readonly module: string;
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}
const ONE = '11111111-1111-4111-8111-111111111111',
  TWO = '22222222-2222-4222-8222-222222222222',
  WHOM = `0x${'ab'.repeat(20)}`,
  TERMS: FollowTerms = { money: '1000', days: 90, delaySeconds: 10, atStart: 'leave', size: 'careful', stop: null };

function followOf(answers: (call: Call) => ApiResult<unknown> | undefined = () => undefined) {
  let user: string | null = ONE;
  const calls: Call[] = [],
    told = new Set<() => void>(),
    kept = new Map<string, { of: Reading<unknown>; load: () => void }>(),
    tell = (): void => told.forEach((one) => one());
  const usual = ({ method, path }: Call): unknown =>
    path === '/v1/looks' && method === 'GET' ? { looks: [] } : path.endsWith('/forget') ? { forgotten: 1 } : EXAMPLES.holder;
  const api = {
    scopedRest: async (module: string, path: string, _schema: unknown, opts: { method?: string; body?: unknown } = {}) => {
      const call = { module, method: opts.method ?? 'GET', path, body: opts.body };
      calls.push(call);
      return answers(call) ?? { ok: true, data: usual(call) };
    },
  };
  const read = <T>(key: string, load: (signal: AbortSignal) => Promise<ApiResult<T>>): Store<Reading<T>> => {
    const go = (): void =>
      void load(new AbortController().signal).then((answer) => {
        kept.get(key)!.of = answer.ok ? { data: answer.data, failure: null, at: 1 } : ({ data: null, failure: answer, at: 1 } as never);
        tell();
      });
    if (!kept.has(key)) {
      kept.set(key, { of: { data: null, failure: null, at: 0 } as Reading<unknown>, load: go });
      go();
    }
    return { read: () => kept.get(key)!.of as Reading<T>, watch: (one) => (told.add(one), () => void told.delete(one)) };
  };
  const follow = createFollow({
    api: () => api as never,
    userId: { read: () => user, watch: (one) => (told.add(one), () => void told.delete(one)) },
    read,
    answered: <T>(one: Reading<{ value: T }>): Answer<T> =>
      one.data ? { value: one.data.value, at: 1 } : one.failure ? { missing: 'unread', why: one.failure.message } : { missing: 'loading' },
    again: (...keys) => keys.forEach((key) => kept.get(key)?.load()),
    // Following one with practice money has its own tests: `copies.test.ts`.
    copying: {} as never,
  });
  return {
    follow,
    calls,
    become(next: string | null) {
      user = next;
      tell();
    },
  };
}

// Catches: whom somebody looks at on the page of the next person on this device, from the answer kept here or from one still on its way.
it('shows nobody whom another person looked at', async () => {
  const { follow, become } = followOf();
  const asked = await follow.ask(WHOM, TERMS);
  if (!asked.ok) throw new Error(asked.words);
  const mine = follow.look(asked.value),
    stop = mine.watch(() => undefined);
  await vi.waitFor(() => expect(mine.read()).toMatchObject({ is: 'known', value: { id: asked.value } }));
  become(null);
  expect(mine.read()).toMatchObject({ is: 'unknown' });
  become(TWO);
  expect(mine.read()).toEqual({ is: 'loading' });
  stop();

  const slow = followOf(),
    late = slow.follow.ask(WHOM, TERMS);
  slow.become(TWO);
  expect(await late).toMatchObject({ ok: false });
});

// Catches: forty answers with their addresses that stay in this browser after the person they belong to has signed out.
it('keeps no answer of somebody who has gone', async () => {
  const { follow, become, calls } = followOf();
  const asked = await follow.ask(WHOM, TERMS);
  if (!asked.ok) throw new Error(asked.words);
  // What is over is asked for no more: it is kept here.
  expect(follow.look(asked.value).read()).toMatchObject({ is: 'known' });
  expect(calls.filter((one) => one.path.endsWith(asked.value))).toHaveLength(0);
  become(null);
  become(ONE);
  expect(follow.look(asked.value).read()).toEqual({ is: 'loading' });
  expect(follow.whose.read()).toMatchObject({ value: ONE });
});

// Catches: a room that begins to follow, or tells the service more than the question.
it('sends one question about public data, and nothing that trades', async () => {
  const { follow, calls } = followOf();
  await follow.ask(WHOM, TERMS);
  await follow.ask(WHOM, { ...TERMS, size: 'theirs' }, true);
  // With a stop nothing is borrowed, so "as large as theirs" asks for no more than their own money.
  await follow.ask(WHOM, { ...TERMS, size: 'theirs', stop: '0.1' }, true);
  await follow.forget('some/one');
  const sent = calls.filter((one) => one.method !== 'GET');
  expect(sent).toEqual([
    {
      module: 'follow',
      method: 'POST',
      path: '/v1/looks',
      body: { address: WHOM, terms: { money: '1000', days: 90, delaySeconds: 10, atStart: 'leave' } },
    },
    {
      module: 'follow',
      method: 'POST',
      path: '/v1/looks',
      body: {
        address: WHOM,
        terms: { money: '1000', days: 90, delaySeconds: 10, atStart: 'leave', mostPerMarket: '50', mostLeverage: '50' },
        again: true,
      },
    },
    {
      module: 'follow',
      method: 'POST',
      path: '/v1/looks',
      body: { address: WHOM, terms: { money: '1000', days: 90, delaySeconds: 10, atStart: 'leave', stop: '0.1' }, again: true },
    },
    { module: 'follow', method: 'POST', path: '/v1/looks/some%2Fone/forget', body: undefined },
  ]);
  expect(new Set(calls.map((one) => one.module))).toEqual(new Set(['follow']));
});

// Catches: a visitor whose question goes out anyway, and a door that isn't shown to them.
it('asks nothing for somebody who isn’t in', async () => {
  const { follow, calls, become } = followOf();
  become(null);
  expect(await follow.ask(WHOM, TERMS)).toMatchObject({ ok: false, door: true });
  expect(calls).toEqual([]);
});

// Catches: a list that the service answers and no page ever shows, because the part that fetches the room's file doesn't hand it on.
it('hands on everything it has to the page, the traders that were drawn among it', async () => {
  const { verdict, cannot, money, between, atTheirs, later: cost } = EXAMPLES.holder.answer!;
  const { made } = EXAMPLES.holder.answer!.trader;
  const drawn = {
    made,
    id: TWO,
    address: WHOM,
    readAt: '2026-12-31T02:00:00.000Z',
    verdict,
    cannot,
    money,
    between,
    atTheirs,
    later: cost,
    few: false,
  };
  const { follow, calls, become } = followOf(({ path }) =>
    path === '/v1/drawn' ? { ok: true, data: { from: 885, of: 50, looks: [drawn, { ...drawn, id: ONE, readAt: null }] } } : undefined,
  );
  const page = followLater(later(async () => follow));
  expect(Object.keys(page).toSorted()).toEqual(Object.keys(follow).toSorted());
  page.drawn!.watch(() => undefined);
  await vi.waitFor(() =>
    expect(page.drawn!.read()).toMatchObject({
      is: 'known',
      value: { from: 885, of: 50, rows: [{ id: TWO, address: WHOM, money, between, made, few: false, readAt: Date.UTC(2026, 11, 31, 2) }] },
    }),
  );
  const asked = calls.length;
  become(null);
  // Whoever isn't signed in sees who was drawn, and nothing of what was read.
  expect(page.drawn!.read()).toMatchObject({ is: 'known', value: { from: DRAWN_FROM, of: 50, rows: [], lot: DRAWN } });
  expect(calls).toHaveLength(asked);
});
