/** What the savings service says, and the money it brings back for a payment. Both the room and a payment ask here, so there is one answer. */
import { fillSchema, overviewSchema, type Move, type Overview } from '@intafaced/savings-contract';
import type { ZodType } from 'zod';
import { dec, str, sub, sumOf, ZERO, type Scaled } from '../../../../data/decimal';
import type { ApiClient, ApiResult } from '../../../../shared/api';
import type { Dec, Refused } from '../../../plug';
import { said } from '../../orders/words';
import { heardOfSavings, readSavings } from '../../money/savings';
import type { Reading } from '../../services';
import { live, LOADING, type Answer, type Store } from '../../store';

export interface SavingsDeps {
  readonly api: () => ApiClient;
  readonly userId: Store<string | null>;
  readonly read: <T>(key: string, load: (signal: AbortSignal) => Promise<ApiResult<T>>, everyMs: number) => Store<Reading<T>>;
  readonly again: (...keys: string[]) => void;
  /** Money of theirs came or went, so what shows the wallet reads it now. */
  readonly moved?: (() => void) | undefined;
  readonly wait?: ((ms: number) => Promise<void>) | undefined;
}
type No = Extract<ApiResult<unknown>, { ok: false }>;
const LOOKS_MS = 5_000,
  /** So long the service keeps what is there for a payment that hasn't gone yet (`spokenFor` in its overview). */
  PAYING_MS = 120_000,
  /** A move that didn't happen by then never does. */
  MOVE_MS = 180_000,
  /** So long somebody waits for their own money before they hear that it takes longer. */
  PATIENCE_MS = 60_000,
  LOOK_AGAIN_MS = 700,
  /** An older figure is no promise. */
  LATE_MS = 60_000,
  /** One look that got lost changes no figure: the last answer still counts until the next two should have come. */
  MISSED_MS = 15_000,
  /** More of them never come out before the savings are read again. */
  CAME_MOST = 50,
  TRIES_MS = [600, 1_500, 3_000];
export const AWAY = 'Your savings can’t be reached right now. Try again in a moment.';
export const no = (refused: string, words: string): Refused => ({ refused, words });
const lost = (one: No): boolean => one.reason === 'uncertain' || one.reason === 'unreachable' || one.reason === 'invalid_response';
/** The service says why in plain words. */
export const refusalOf = (one: No): Refused =>
  no(one.code ?? `next.${one.reason}`, one.code?.startsWith('savings.') ? said(one.message, AWAY) : AWAY);

/** What the wallet's own service says is free there, and of which moment. */
interface Read {
  readonly free?: Dec | null;
  readonly freeAt?: string | null;
}
/** When the service last answered, by person. On a quiet network an answer can be word for word the one before, and it is of now all the same. */
const heard = new Map<string, number>();
/**
 * What came out for payments of this device, by person. It hears of it before the next look at the savings, and so can the wallet. Two can come out between
 * two looks, so each is kept until the savings were read after its block.
 */
const cameHere = (() => {
  let all: ReadonlyMap<string, readonly Move[]> = new Map();
  const tells = new Set<() => void>();
  return {
    read: () => all,
    watch: (tell: () => void) => (tells.add(tell), () => void tells.delete(tell)),
    add(user: string, move: Move): void {
      all = new Map(all).set(user, [...(all.get(user) ?? []).filter((one) => one.id !== move.id), move].slice(-CAME_MOST));
      for (const tell of tells) tell();
    },
  };
})();
/**
 * The same savings once this move is out of them, where they were read before its block. For what they have, never for what can be paid with. They stay as of
 * the block they were read at: what else moved since, nobody has said.
 */
export function since(now: Overview, move: Move | undefined): Overview {
  const block = move?.transaction?.block;
  if (!move || !block || move.way !== 'out' || !now.asOf || !now.savings || BigInt(block) <= BigInt(now.asOf.block)) return now;
  const units = dec(move.amount)!,
    { savings } = now,
    less = (from: Dec): Dec => {
      const left = sub(dec(from)!, units);
      return str(left < ZERO ? ZERO : left);
    },
    // Told as on its way already, so it is out of what can leave.
    wasGoing = now.moves.some((one) => one.id === move.id && one.state === 'sending');
  return {
    ...now,
    savings: {
      ...savings,
      worth: less(savings.worth),
      canLeaveNow: wasGoing ? savings.canLeaveNow : less(savings.canLeaveNow),
      takenOut: str(sumOf([dec(savings.takenOut)!, units])),
    },
    moves: [move, ...now.moves.filter((one) => one.id !== move.id)],
  };
}

export function asksSavings(deps: SavingsDeps) {
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const call = <T>(schema: ZodType<T>, path: string, body?: unknown, signal?: AbortSignal): Promise<ApiResult<T>> =>
    deps
      .api()
      .scopedRest('savings', path, schema, { ...(body === undefined ? {} : { method: 'POST', body }), ...(signal ? { signal } : {}) });
  /** Each call carries an id of its own or says how things shall be, so the same one again is the same one. */
  async function sure<T>(ask: () => Promise<ApiResult<T>>): Promise<ApiResult<T>> {
    let last = await ask();
    for (const ms of TRIES_MS) {
      if (last.ok || !lost(last)) return last;
      await wait(ms);
      last = await ask();
    }
    return last;
  }
  const keyOf = (user: string): string => `next-savings:${user}`;
  const ask = (signal?: AbortSignal): Promise<ApiResult<Overview>> => call(overviewSchema, '/v1/overview', undefined, signal);
  const reading = (user: string): Store<Reading<Overview>> =>
    deps.read(
      keyOf(user),
      async (signal) => {
        const [asked, answer] = [performance.now(), await ask(signal)];
        // Said once the answer itself is there to be read.
        if (answer.ok) heard.set(user, Date.now());
        if (answer.ok) setTimeout(() => signal.aborted || readSavings(user, answer.data, asked));
        return answer;
      },
      LOOKS_MS,
    );
  const said = live(
    (get) => get(deps.userId) ?? '',
    (get): Answer<Overview> => {
      const user = get(deps.userId);
      if (user === null) return { missing: 'unread', why: 'Sign in to see your savings.', over: true };
      const one = get(reading(user));
      if (one.data && !one.failure) heardOfSavings(user, one.data);
      if (one.data)
        return {
          value: (get(cameHere).get(user) ?? []).reduce(since, one.data),
          at: heardAt(user, one),
          ...(one.failure ? { late: true } : {}),
        };
      return one.failure ? { missing: 'unread', why: AWAY } : LOADING;
    },
  );
  /** Of when the last answer is: when it came, however long ago the network had its last block. The service says itself when it can't see the network. */
  const heardAt = (user: string, one: Pick<Reading<Overview>, 'at'>): number => Math.max(heard.get(user) ?? 0, one.at);
  const again = (): void => {
    const user = deps.userId.read();
    if (user !== null) deps.again(keyOf(user));
    deps.moved?.();
  };
  /**
   * What can be back in the wallet this second, beside the `mine` that the wallet's own service says is free there. "0": nothing. Null: nobody can say,
   * because it wasn't read, not all of it, or too long ago to go by.
   * The two services answer in turn, so money on its way between the wallet and savings could stand in both answers. The savings service knows both places
   * at one moment. So together they are never more than it says, and whatever moves in between is counted once.
   * `at`: when the service said it (`heardAt`).
   * `coming`: what is on its way out already and nobody else needs (`spare`). It counts until the wallet has more than the savings know of: then it is there.
   */
  function canCome(
    { data: one, failure, at }: Pick<Reading<Overview>, 'data' | 'failure' | 'at'>,
    mine: Dec,
    coming: Scaled = ZERO,
  ): Dec | null {
    if (one && !one.wallet) return '0';
    if (!one?.asOf || !one.savings || one.free === null) return null;
    if (Date.now() - at > (failure ? MISSED_MS : LATE_MS)) return null;
    const [can, free, there] = [one.savings.canLeaveNow, one.free, mine].map((x) => dec(x)!) as [Scaled, Scaled, Scaled];
    if (there <= free) return str(sumOf([can, coming]));
    const beside = sub(sumOf([free, can, coming]), there);
    return str(beside < ZERO ? ZERO : beside < can ? beside : can);
  }
  /** What comes out already, for something else or for their level. Once the pool doesn't count it any more, it lies in the wallet. */
  function comingOut({ savings, moves }: Overview): Scaled {
    if (!savings) return ZERO;
    const leaving = sumOf(moves.flatMap((one) => (one.way === 'out' && one.state === 'sending' ? [dec(one.amount)!] : [])));
    return leaving <= sub(dec(savings.worth)!, dec(savings.canLeaveNow)!) ? leaving : ZERO;
  }
  /**
   * Of that, what the wallet surely doesn't hold yet. The service reads the wallet a moment later than the moves, so one that still stands as on its way can
   * lie there already. Null: nobody can say.
   */
  function notHere(one: Overview): Scaled | null {
    const [leaving, coming] = [comingOut(one), one.coming === undefined ? comingOut(one) : dec(one.coming)];
    return coming === null ? null : coming < leaving ? coming : leaving;
  }
  /**
   * Of that, what no other payment needs, for a line that nobody confirms. A wallet that was read later and has less may have had it and paid it on: nothing
   * is counted until the savings are read again. Nor is it while the service doesn't say it.
   */
  function spare(one: Overview, { free: mine, freeAt: read }: Read): Scaled {
    const [coming, others, free, has] = [one.coming == null ? null : notHere(one), dec(one.spokenFor), dec(one.free), dec(mine ?? null)];
    if (coming === null || others === null || free === null || has === null || coming <= others) return ZERO;
    const isLater = !read || Date.parse(read) > Date.parse(one.freeAt ?? one.asOf?.at ?? '');
    return isLater && has < free ? ZERO : sub(coming, others);
  }
  /**
   * What came into the wallet after its own service read it, by a savings answer of a later moment: "0" where that isn't later. Without it, money that has just
   * come out of savings would be missing on both sides until the wallet is read again.
   */
  function cameSince(one: Overview | null, { free, freeAt }: Read): Dec {
    const [now, then] = [dec(one?.free ?? null), dec(free ?? null)];
    if (!one?.asOf || now === null || then === null || !freeAt || Date.parse(one.freeAt ?? one.asOf.at) <= Date.parse(freeAt)) return '0';
    return now > then ? str(sub(now, then)) : '0';
  }
  /** What each payment asked for lately. The service counts it among what other payments still need, and for the payment itself it isn't one of them. */
  const needs = new Map<string, { readonly need: Dec; readonly until: number }>();
  const needOf = (payment: string): Dec => {
    const one = needs.get(payment);
    return one && one.until > Date.now() ? one.need : '0';
  };
  /** For which payment money is being brought back, and under which id. Once it is known what became of it, the next try is a new one. */
  const asking = new Map<string, string>();
  /**
   * So that `need` is free in the wallet before this payment goes out. Null: it is. Whoever asks again before there is an answer never brings it twice.
   * `pays`: the number the payment is signed with. By it the service knows whose money that is, and when it has gone.
   */
  async function bring(payment: string, need: Dec, pays?: string): Promise<Refused | null> {
    const user = deps.userId.read(),
      id = asking.get(payment) ?? crypto.randomUUID();
    asking.set(payment, id);
    const began = Date.now(),
      until = began + PATIENCE_MS;
    needs.set(payment, { need, until: began + MOVE_MS + PAYING_MS });
    let one = await sure(() => call(fillSchema, '/v1/fills', { id, need, ...(pays === undefined ? {} : { pays }) }));
    // The service keeps it from the moment it is there, and that is after the last look that still said "coming".
    let notYet = began;
    while (one.ok && one.data.state === 'coming' && Date.now() < until) {
      await wait(LOOK_AGAIN_MS);
      const asked = Date.now(),
        next = await call(fillSchema, `/v1/fills/${id}`);
      if (next.ok || !lost(next)) one = next;
      if (next.ok && next.data.state === 'coming') notYet = asked;
    }
    if (one.ok ? one.data.state !== 'coming' : !lost(one)) asking.delete(payment);
    if (one.ok ? one.data.state === 'not_there' : !lost(one)) needs.delete(payment);
    else if (one.ok && one.data.state !== 'coming') needs.set(payment, { need, until: notYet + PAYING_MS });
    if (!one.ok) return refusalOf(one);
    if (one.data.state === 'enough') return null;
    if (user !== null && one.data.move) cameHere.add(user, one.data.move);
    again();
    if (one.data.state === 'there') return null;
    return one.data.state === 'coming'
      ? no('next.savings_slow', 'Your money is still on its way out of your savings. Nothing was paid. Try again in a moment.')
      : no('next.savings_short', 'Your savings couldn’t pay it out just now. Nothing was paid, and nothing is lost. Try again.');
  }
  return { call, sure, ask, reading, said, again, heardAt, canCome, comingOut, notHere, spare, cameSince, bring, needOf };
}
