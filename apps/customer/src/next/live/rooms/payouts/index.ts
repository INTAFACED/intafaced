/**
 * The payout desk, joined to its service. Every call is the signed-in person's own; what isn't theirs answers there like what isn't there. This file comes
 * with every signed-in Home, because a payout can wait for somebody, so what checks a signature is fetched only for a yes.
 */
import {
  ROOM_APPROVER,
  ROOM_JOIN,
  ROOM_JOIN_READ,
  ROOM_OPEN,
  ROOM_PAYOUT_ASK,
  ROOM_PAYOUT_GO_ON,
  ROOM_PAYOUT_LIST,
  ROOM_PAYOUT_MAKE,
  ROOM_PAYOUT_READ,
  ROOM_PAYOUT_SIGN,
  ROOM_PAYOUT_STOP,
  ROOM_PAYOUT_WITHDRAW,
  ROOM_READ,
  type DeskRoom,
  type RoomPayout as Served,
} from '@intafaced/payout-desk-contract/room';
import type { ZodType } from 'zod';
import { walletTypedData } from '../../../../features/trade/venue-api';
import type { ApiResult } from '../../../../shared/api';
import type { Refused } from '../../../plug';
import type { Payouts, PayoutsPart, RoomPayout } from '../../../plug/rooms/payouts';
import { later } from '../../later';
import { said } from '../../orders/words';
import { press } from '../../pay/asked';
import { live, LOADING, map, type Answer, type Get } from '../../store';
import type { RoomDeps } from '../index';

const LOOKS_MS = 10_000,
  AWAY_MS = 60_000,
  TRIES_MS = [600, 1_500, 3_000];
export const AWAY = 'Your payout desk can’t be reached right now. Try again in a moment.';
const UNHEARD = 'No answer yet. Look at this payout again in a moment. However often you approve it, it goes out only once.';
const UNSAID = 'Something about this line needs a look.';
const no = (refused: string, words: string): Refused => ({ refused, words });
const OTHER = no('next.other_account', 'Another account or wallet is open now. Nothing was signed.');
const LEFT = no('next.left', 'You went back before it was signed. Nothing was approved.');
type No = Extract<ApiResult<unknown>, { ok: false }>;
const isLost = (one: No): boolean => one.reason === 'uncertain' || one.reason === 'unreachable' || one.reason === 'invalid_response';
/** The service says why in plain words. */
const refusalOf = (one: No, away = AWAY): Refused =>
  no(one.code ?? `next.${one.reason}`, one.code?.startsWith('payout_desk.') ? said(one.message, away) : away);

/** What the service found in a list, in its own plain words. Whoever is in a newer payout as well stands beside their line, too. */
export const payoutOf = ({ problems, newer, ...one }: Served): RoomPayout => ({
  ...one,
  problems: [
    ...problems.map(({ line, level, code, message, earlier }) => ({
      line,
      level,
      says: said(message, UNSAID),
      paidBefore: earlier !== undefined,
      ...(code === 'amount_too_fine' ? { isTooFine: true } : {}),
    })),
    ...newer.map(({ line, message }) => ({ line, level: 'warning' as const, says: said(message, UNSAID), paidBefore: false })),
  ],
});
export const waitsSays = (room: DeskRoom): string | null => {
  const all = room.payouts.filter((one) => one.waitsForMe),
    [one] = all;
  if (!one) return null;
  return all.length === 1 ? `${one.title} waits for your approval.` : `${all.length} payouts wait for your approval.`;
};
/** Whether this is still the list that was read: every address, amount and name, in the same order. */
const isSameList = (a: RoomPayout, b: RoomPayout): boolean =>
  a.total === b.total &&
  a.people === b.people &&
  a.lines.length === b.lines.length &&
  a.lines.every((one, i) => {
    const other = b.lines[i]!;
    return one.address === other.address && one.amount === other.amount && one.name === other.name;
  });

type Deps = Pick<RoomDeps, 'api' | 'userId' | 'address' | 'made' | 'brought' | 'sign' | 'alone' | 'read' | 'again' | 'moved'> & {
  readonly wait?: (ms: number) => Promise<void>;
};
export function createPayouts(deps: Deps): PayoutsPart {
  const { userId, address, sign, alone } = deps,
    wait = deps.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms))),
    signs = later(() => import('./may-sign')),
    keyOf = (user: string): string => `next-payouts:${user}`,
    at = (path: string, more: Record<string, string>): string =>
      path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(more[name] ?? ''));
  interface Call<T> {
    readonly method: string;
    readonly path: string;
    readonly output: ZodType<T>;
  }
  const call = <T>({ method, path, output }: Call<T>, more: Record<string, string> = {}, body?: unknown, signal?: AbortSignal) =>
    deps.api().scopedRest('firm-payouts', at(path, more), output, {
      ...(method === 'POST' ? { method: 'POST', body: body ?? {} } : {}),
      ...(signal ? { signal } : {}),
    });
  /** Each of these calls is the same one when it comes again, so one whose answer got lost is sent once more. */
  async function sure<T>(ask: () => Promise<ApiResult<T>>): Promise<ApiResult<T>> {
    let last = await ask();
    for (const ms of TRIES_MS) {
      if (last.ok || !isLost(last)) return last;
      await wait(ms);
      last = await ask();
    }
    return last;
  }
  const again = (): void => {
    const user = userId.read();
    if (user !== null) deps.again(keyOf(user));
  };
  /** For whoever pressed. An answer that comes after somebody else signed in is nobody's here. */
  async function mine<T>(ask: () => Promise<ApiResult<T>>, away?: string): Promise<Payouts<T>> {
    const user = userId.read();
    if (user === null) return no('next.signed_out', 'Sign in first.');
    const one = await sure(ask);
    if (userId.read() !== user) return OTHER;
    again();
    return one.ok ? { is: one.data } : refusalOf(one, away);
  }
  let looked = '';
  const payout = async (ask: () => Promise<ApiResult<Served>>): Promise<Payouts<RoomPayout>> => {
    const one = await mine(ask);
    return 'refused' in one ? one : { is: payoutOf(one.is) };
  };
  const now = (get: Get): Answer<DeskRoom> => {
    const user = get(userId);
    if (user === null) return { missing: 'unread', why: 'Sign in to see your payout desk.', over: true };
    const one = get(deps.read(keyOf(user), (signal) => call(ROOM_READ, {}, undefined, signal), LOOKS_MS, undefined, AWAY_MS));
    if (one.data) return { value: one.data, at: one.at, ...(one.failure ? { late: true } : {}) };
    return one.failure ? { missing: 'unread', why: AWAY } : LOADING;
  };
  const whose = (get: Get): string => get(userId) ?? '';

  /** The list is fixed first, where it isn't yet. What comes back has to be the one they read, and only then their wallet is asked. */
  async function approve(
    seen: RoomPayout,
    payAgainFor: string | undefined,
    person: string,
    isMine: () => boolean,
    left: AbortSignal | undefined,
  ): Promise<Payouts<RoomPayout>> {
    const { id } = seen;
    let one = seen;
    if (seen.state === 'draft') {
      const asked = await sure(() =>
        call(
          ROOM_PAYOUT_ASK,
          { id },
          {
            version: seen.version,
            acceptWarnings: seen.warnings,
            ...(payAgainFor === undefined ? {} : { payAgainFor }),
          },
        ),
      );
      if (!asked.ok) return refusalOf(asked);
      one = payoutOf(asked.data);
    }
    if (one.version !== seen.version || !isSameList(seen, one))
      return no('next.payout_differs', 'This list was changed on another device. Nothing was signed. Read it again.');
    const wrong = (await signs.get()).wrongPayout(one, person);
    if (wrong) return no('next.payout_differs', wrong);
    if (!isMine()) return OTHER;
    const { toSign } = one;
    const answer = await sign(
      { kind: 'typedData', typedData: walletTypedData(toSign as Parameters<typeof walletTypedData>[0]) },
      toSign!.domain.chainId,
      undefined,
      left,
    );
    if (left?.aborted) return LEFT;
    if (answer.status === 'rejected') return no('next.wallet_rejected', 'You declined in your wallet. Nothing was approved.');
    if (answer.status !== 'signed')
      return no('next.wallet_failed', answer.status === 'failed' ? answer.message : 'Your wallet didn’t sign it. Nothing was approved.');
    if (!isMine()) return OTHER;
    const done = await sure(() => call(ROOM_PAYOUT_SIGN, { id }, { version: one.version, signature: answer.signature }));
    return done.ok ? { is: payoutOf(done.data) } : refusalOf(done, UNHEARD);
  }

  /** Their wallet says that what it signed for a cancelled payout is never paid. Once the network has that, its dollars are free again. */
  async function release(seen: RoomPayout, person: string, isMine: () => boolean): Promise<Payouts<RoomPayout>> {
    let last = seen;
    for (const one of seen.held) {
      if (!one.toStop) continue;
      const wrong = (await signs.get()).wrongStop(one, seen, person);
      if (wrong) return no('next.payout_differs', wrong);
      if (!isMine()) return OTHER;
      const { toStop, version } = one,
        answer = await sign(
          { kind: 'typedData', typedData: walletTypedData(toStop as Parameters<typeof walletTypedData>[0]) },
          toStop.domain.chainId,
        );
      if (answer.status === 'rejected') return no('next.wallet_rejected', 'You declined in your wallet. Nothing was released.');
      if (answer.status !== 'signed')
        return no('next.wallet_failed', answer.status === 'failed' ? answer.message : 'Your wallet didn’t sign it. Nothing was released.');
      if (!isMine()) return OTHER;
      const done = await sure(() => call(ROOM_PAYOUT_STOP, { id: seen.id }, { version, signature: answer.signature }));
      if (!done.ok) return refusalOf(done);
      last = payoutOf(done.data);
    }
    return { is: last };
  }
  /** One thing at a time for the wallet that is open now, and only while it and whoever is signed in stay the same. */
  async function asWallet(work: (person: string, isMine: () => boolean) => Promise<Payouts<RoomPayout>>): Promise<Payouts<RoomPayout>> {
    const [user, person] = [userId.read(), address.read()];
    if (user === null) return no('next.signed_out', 'Sign in first.');
    if (person === null) return no('next.no_wallet', 'Open your wallet first.');
    const isMine = (): boolean => userId.read() === user && address.read() === person,
      done = await alone(person, () => work(person, isMine));
    again();
    deps.moved();
    if (userId.read() !== user) return OTHER;
    return done ? done.done : no('next.elsewhere', 'Your wallet has an open request in another tab. Finish it first.');
  }

  return {
    owner: userId,
    wallets: { open: address, made: deps.made },
    now: live(whose, now),
    waits: live<string | null>(whose, (get) => map(now(get), waitsSays)),
    open: (name, approver) => mine(() => call(ROOM_OPEN, {}, { name, approver })),
    approver: (approver) => mine(() => call(ROOM_APPROVER, {}, { approver })),
    invitation: (code) => mine(() => call(ROOM_JOIN_READ, { code })),
    join: (code) => mine(() => call(ROOM_JOIN, { code })),
    async look(id) {
      const user = userId.read(),
        one = await call(ROOM_PAYOUT_READ, { id });
      if (user === null || userId.read() !== user) return null;
      if (one.ok) {
        // What goes on with it goes on in the list beside it as well.
        const now = `${id} ${one.data.state} ${one.data.final} ${one.data.held.length}`;
        if (looked !== now && looked.startsWith(id)) {
          again();
          deps.moved();
        }
        looked = now;
        return payoutOf(one.data);
      }
      if (one.code === 'payout_desk.payout_not_found') return null;
      throw new Error(AWAY);
    },
    make: (id, title, list) => payout(() => call(ROOM_PAYOUT_MAKE, {}, { id, title, list })),
    change: ({ id, version }, list) => payout(() => call(ROOM_PAYOUT_LIST, { id }, { version, list })),
    // A late yes to a list that they went back from pays nobody. One to a stop still counts.
    approve: (seen, payAgainFor) =>
      press(deps, ({ left }) => asWallet((person, isMine) => approve(seen, payAgainFor, person, isMine, left))),
    async takeBack(id) {
      const user = userId.read();
      const done = await payout(() => call(ROOM_PAYOUT_WITHDRAW, { id }));
      if ('refused' in done || !done.is.held.some((one) => one.toStop)) return done;
      // It is cancelled, whatever becomes of this. Where its dollars stay kept, the page says so and offers it again.
      const free = await asWallet((person, isMine) => release(done.is, person, isMine));
      if (userId.read() !== user) return OTHER;
      return 'refused' in free ? done : free;
    },
    release: (seen) => asWallet((person, isMine) => release(seen, person, isMine)),
    goOn: (id) => payout(() => call(ROOM_PAYOUT_GO_ON, { id })),
  };
}
