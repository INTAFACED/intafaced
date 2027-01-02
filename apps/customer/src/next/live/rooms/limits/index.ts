/** What may leave this person, what still can, and what a transfer was for. svc-money knows all three, and nothing of it is worked out here. */
import {
  forSchema,
  openSchema,
  wardSchema,
  type OpenPayments,
  type Receipt,
  type Sending,
  type SignedAlone,
} from '@intafaced/money-contract/schemas';
import type { ZodType } from 'zod';
import type { ApiResult } from '../../../../shared/api';
import type { Dec, Refused } from '../../../plug.ts';
import type { LimitsPart, Paid, WhatFor } from '../../../plug/rooms/limits.ts';
import type { RoomDeps } from '../index.ts';
import { NO_RAISE } from '../../../base/stopped.ts';
import { live, LOADING, map, perKeyLately, type Answer, type Get } from '../../store.ts';

const OPEN_MS = 20_000;
/** A transfer that is a few seconds old may not be known there yet. What an old one was for never changes, only what came back of it. */
const FOR_MS = 30_000;
const AWAY_MS = 60_000;
export const AWAY = 'This can’t be read right now. We keep trying.';
export const NOT_NOW = 'What it was for isn’t known right now.';
/** The front door says it of a service that isn't there at all. Then nobody here ever paid through it, so there is nothing to know. */
const NOT_THERE = 'edge.upstream_unwired';

const OVER = { final: 'arrived', arrived: 'arrived', later: 'later', taken: 'on its way', released: 'over' } as const;
const time = (at: string): number => Date.parse(at);
export const paidOf = (one: Receipt): Paid => ({
  id: one.id,
  title: one.what.title,
  payee: one.what.payee,
  kind: one.what.kind,
  // What really moved, once it has: somebody can have signed twice for one payment, and the smaller one went.
  amount: one.fact?.amount ?? one.amount,
  state: OVER[one.state],
  from: one.validFrom === null ? null : time(one.validFrom),
  at: one.fact ? time(one.fact.at) : time(one.takenAt),
  refunded: one.refunded,
});

const short = (to: string): string => `${to.slice(0, 6)}…${to.slice(-4)}`;
/** Nobody can say more of it than to which address it goes, how much, and until when. */
export const signedOf = (one: SignedAlone, now = Date.now()): Paid => {
  const from = one.validFrom === null ? null : time(one.validFrom);
  return {
    id: one.id,
    title: '',
    payee: short(one.to),
    kind: 'signed',
    amount: one.amount,
    state: from !== null && from > now ? 'later' : 'on its way',
    from,
    until: time(one.diesAt),
    at: time(one.signedAt),
    refunded: '0',
  };
};

/** Sent, or turned down on its way: nothing but the network says which, and it hasn't. */
export const sentOf = (one: Sending): Paid => ({
  id: one.id,
  title: '',
  payee: one.to && short(one.to),
  kind: 'sent',
  amount: one.amount,
  state: 'on its way',
  from: null,
  at: time(one.askedAt),
  refunded: '0',
});

export function createLimits({ api, userId, read, again }: Pick<RoomDeps, 'api' | 'userId' | 'read' | 'again'>): LimitsPart {
  const ask = <T>(
      path: string,
      schema: ZodType<T>,
      more: { method?: 'POST'; body?: unknown; signal?: AbortSignal; query?: { transaction: string } },
    ) => api().scopedRest('money', path, schema, more),
    whose = (get: Get): string => get(userId) ?? '',
    openKey = (user: string): string => `next-money-open:${user}`,
    /** An answer that comes after somebody else signed in isn't theirs. */
    mine = async <T>(user: string, asked: Promise<ApiResult<T>>): Promise<ApiResult<T>> => {
      const one = await asked;
      return userId.read() === user ? one : { ok: false, reason: 'aborted', message: '' };
    },
    openOf = (user: string) =>
      read(openKey(user), (signal) => mine(user, ask('/v1/open', openSchema, { signal })), OPEN_MS, undefined, AWAY_MS),
    opened = (get: Get): Answer<OpenPayments> => {
      const user = get(userId);
      if (user === null) return { missing: 'unread', why: 'Sign in to see it.', over: true };
      const one = get(openOf(user));
      if (one.data) return { value: one.data, at: one.at, ...(one.failure ? { late: true } : {}) };
      return one.failure ? { missing: 'unread', why: AWAY } : LOADING;
    },
    forOf = (user: string, transaction: string) =>
      read(
        `next-money-for:${user}:${transaction}`,
        async (signal) => {
          const one = await mine(user, ask('/v1/for', forSchema, { signal, query: { transaction } }));
          return !one.ok && one.code === NOT_THERE ? { ok: true as const, data: { paid: [], refundOf: [] } } : one;
        },
        FOR_MS,
        undefined,
        AWAY_MS,
      );

  async function say<T>(path: string, schema: ZodType<T>, body: unknown): Promise<true | Refused> {
    const user = userId.read();
    if (user === null) return { refused: 'next.signed_out', words: 'Sign in first.' };
    const one = await ask(path, schema, { method: 'POST', body });
    // Whatever came of it, the page shows what the service has now, and not what was pressed.
    again(openKey(user));
    // The form that pays says too whether payments go: `keyOf` in live/pay.
    again(`next-people-pay:${user}`);
    if (one.ok) return true;
    return {
      refused: one.code ?? `next.${one.reason}`,
      words:
        one.code === 'money.frozen'
          ? NO_RAISE
          : one.reason === 'uncertain'
            ? 'No response, so this limit isn’t confirmed. Check again in a moment.'
            : 'This can’t be reached right now, and nothing changed. Try again in a moment.',
    };
  }
  /** One transaction can carry more than one payment, and a network's list doesn't number them: the amount says which one a line is. */
  const whatWas = perKeyLately((key) =>
    live<WhatFor>(whose, (get) => {
      const user = get(userId),
        [tx = '', moved = ''] = key.split(' '),
        cameBack = !moved.startsWith('-'),
        amount = moved.replace('-', '');
      if (user === null) return { value: null, at: 0 };
      const one = get(forOf(user, tx));
      if (!one.data) return one.failure ? { missing: 'unread', why: NOT_NOW } : LOADING;
      const its = cameBack
          ? one.data.refundOf.filter(({ refundedBy }) => refundedBy.some((by) => by.id.split(':')[1] === tx && by.amount === amount))
          : one.data.paid.filter(({ fact }) => fact?.amount === amount),
        [first, ...others] = its;
      // Two of the same size in one transaction, for two things: nobody can say which of them this line is.
      if (first && others.some(({ what }) => what.title !== first.what.title || what.payee !== first.what.payee))
        return { missing: 'unread', why: NOT_NOW, over: true };
      return {
        value: first ? { is: cameBack ? 'refund' : 'paid', of: paidOf(first) } : null,
        at: one.at,
        ...(one.failure ? { late: true } : {}),
      };
    }),
  );
  return {
    ward: live(whose, (get) =>
      map(opened(get), ({ ward }) => ({
        offSince: ward.offSince === null ? null : time(ward.offSince),
        day: ward.day,
        // An older service names only one, and then it is both.
        start: ward.start === undefined ? ward.most : ward.start,
        most: ward.most,
        wentOut: ward.used,
        left: ward.left,
        frees: ward.frees.map(({ from, amount }) => ({ from: time(from), amount })),
        next: ward.next && { day: ward.next.day, from: time(ward.next.from) },
      })),
    ),
    // What stands in a block has left, also while the network could still take that block back.
    open: live(whose, (get) =>
      map(opened(get), ({ open, signed, sending }) => [
        ...sending.map(sentOf),
        ...signed.map((one) => signedOf(one)),
        ...open.filter((one) => one.fact === null).map(paidOf),
      ]),
    ),
    whatFor: (transaction, moved) => whatWas(`${transaction.toLowerCase()} ${moved}`),
    off: () => say('/v1/off', openSchema, {}),
    on: () => say('/v1/on', wardSchema, {}),
    day: (amount: Dec | null) => say('/v1/day', wardSchema, { day: amount }),
  };
}
