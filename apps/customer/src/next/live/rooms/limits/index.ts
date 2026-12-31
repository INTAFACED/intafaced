/** What may leave this person, what still can, and what a transfer was for. svc-money knows all three, and nothing of it is worked out here. */
import { forSchema, openSchema, wardSchema, type OpenPayments, type Receipt } from '@intafaced/money-contract/schemas';
import type { ZodType } from 'zod';
import type { ApiResult } from '../../../../shared/api';
import type { Dec, Refused } from '../../../plug.ts';
import type { LimitsPart, Paid, WhatFor } from '../../../plug/rooms/limits.ts';
import type { RoomDeps } from '../index.ts';
import { live, LOADING, map, perKeyLately, type Answer, type Get } from '../../store.ts';

const OPEN_MS = 20_000;
/** A transfer that is a few seconds old may not be known there yet. What an old one was for never changes, only what came back of it. */
const FOR_MS = 30_000;
const AWAY_MS = 60_000;
export const AWAY = 'This can’t be read right now. We keep trying.';
export const NOT_NOW = 'What it was for isn’t known right now.';
/** The front door says it of a service that isn't there at all. Then nobody here ever paid through it, so there is nothing to know. */
const NOT_THERE = 'edge.upstream_unwired';
/** "84532:0x12ab/1", as Activity names what the network shows. */
const LINE = /^(\d+:0x[0-9a-f]{64})\/(\d+)$/i;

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

export function createLimits({ api, userId, read, again }: Pick<RoomDeps, 'api' | 'userId' | 'read' | 'again'>): LimitsPart {
  const ask = <T>(
      path: string,
      schema: ZodType<T>,
      more: { method?: 'POST'; body?: unknown; signal?: AbortSignal; query?: { transfer: string } },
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
    forOf = (user: string, transfer: string) =>
      read(
        `next-money-for:${user}:${transfer}`,
        async (signal) => {
          const one = await mine(user, ask('/v1/for', forSchema, { signal, query: { transfer } }));
          return !one.ok && one.code === NOT_THERE ? { ok: true as const, data: { paid: null, refundOf: null } } : one;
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
    if (one.ok) return true;
    return {
      refused: one.code ?? `next.${one.reason}`,
      words:
        one.reason === 'uncertain'
          ? 'No answer came, so it isn’t certain that this holds. Look here again in a moment.'
          : 'This can’t be reached right now, and nothing changed. Try again in a moment.',
    };
  }
  return {
    ward: live(whose, (get) =>
      map(opened(get), ({ ward }) => ({
        offSince: ward.offSince === null ? null : time(ward.offSince),
        day: ward.day,
        most: ward.most,
        wentOut: ward.used,
        left: ward.left,
        frees: ward.frees.map(({ from, amount }) => ({ from: time(from), amount })),
        next: ward.next && { day: ward.next.day, from: time(ward.next.from) },
      })),
    ),
    // What stands in a block has left, also while the network could still take that block back.
    open: live(whose, (get) => map(opened(get), ({ open }) => open.filter((one) => one.fact === null).map(paidOf))),
    whatFor: perKeyLately((line) =>
      live<WhatFor>(whose, (get) => {
        const user = get(userId),
          [, tx, log] = LINE.exec(line) ?? [];
        if (user === null || !tx) return { value: null, at: 0 };
        const one = get(forOf(user, `${tx.toLowerCase()}:${log}`));
        if (!one.data) return one.failure ? { missing: 'unread', why: NOT_NOW } : LOADING;
        const { paid, refundOf } = one.data;
        return {
          value: paid ? { is: 'paid', of: paidOf(paid) } : refundOf ? { is: 'refund', of: paidOf(refundOf) } : null,
          at: one.at,
          ...(one.failure ? { late: true } : {}),
        };
      }),
    ),
    off: () => say('/v1/off', openSchema, {}),
    on: () => say('/v1/on', wardSchema, {}),
    day: (amount: Dec | null) => say('/v1/day', wardSchema, { day: amount }),
  };
}
