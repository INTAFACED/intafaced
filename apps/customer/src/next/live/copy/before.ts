/**
 * What an account that somebody only looks at did before it was read. It costs our service many questions at the exchange, so it is asked for only
 * while something on the screen shows it, and once it is there it stays: nothing of the past changes.
 */
import type { z } from 'zod';
import { ACCOUNT_COPY_BEFORE } from '@intafaced/contracts/trade-account-copy-procedures';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Known, Live } from '../../plug.ts';
import type { Before } from '../../plug/copy.ts';
import { cell } from '../cell.ts';
import type { Store } from '../store.ts';
import { BEFORE_AGAIN, BEFORE_GONE, BEFORE_MISSING, BEFORE_MANY } from './words.ts';

type Answer = z.output<typeof ACCOUNT_COPY_BEFORE.output>;
type Told = NonNullable<Answer['before']>;
/** Null: nobody can be asked right now. */
export type AskBefore = (reading: string) => Promise<ApiResult<Answer> | null>;

const SOON_MS = 700;
const SOON_ASKED = 15;
const COMING_MS = 3_000;
const LOST_MS = 5_000;
/** Our service itself asks the exchange again only after a minute. */
const LATER_MS = 61_000;
const pause = (ms: number) => new Promise<void>((go) => setTimeout(go, ms));

/** For somebody who is signed in. */
export const beforeOfOwn =
  (api: () => ApiClient, owner: Store<{ readonly address: string | null }>): AskBefore =>
  async (reading) => {
    const { address } = owner.read();
    return address === null ? null : api().call(ACCOUNT_COPY_BEFORE, { owner: address, reading });
  };

/** The same trade has the same name while older ones are still being read. A lent account's trades have only their day, and come all at once. */
const nameOf = (closed: Told['closed'], i: number): string => {
  const { symbol, closedAt } = closed[i]!,
    same = closed.slice(i + 1).filter((x) => x.symbol === symbol && x.closedAt === closedAt).length;
  return `${symbol} ${closedAt} ${same}`;
};
const toldOf = ({ state, from, closed, fills, lent }: Told): Before => ({
  ...((state === 'coming' || state === 'missing') && from !== null && { older: state }),
  from: from === null ? null : Date.parse(from),
  closed: closed.map(({ symbol, closedAt, ...one }, i) => ({
    ...one,
    id: nameOf(closed, i),
    market: symbol,
    at: Date.parse(closedAt),
  })),
  fills: lent ? null : fills.map(({ symbol, made, at, ...one }) => ({ ...one, market: symbol, profit: made, at: Date.parse(at) })),
});

export function beforeOf(reading: string, ask: AskBefore): Live<Before> {
  const now = cell<Before>();
  let watchers = 0;
  let asking = false;
  let over = false;
  /** The newest page as it was told last. The same words again change nothing on the screen. */
  let page = '';

  /** What is known after this answer, and how long until the next question. Null: there is none. */
  function after(answer: ApiResult<Answer> | null, asked: number): { known: Known<Before>; next: number | null } {
    // What was told of the newest trades stays right when the rest doesn't come.
    const so = now.read();
    if (!answer?.ok) return { known: so.is === 'known' ? so : { is: 'unknown', why: BEFORE_AGAIN }, next: LOST_MS };
    const { before } = answer.data;
    if (before === null) {
      // Nobody reads the older ones any more, so nothing says that they are on their way, or that no trade closed.
      if (so.is !== 'known' || so.value.closed.length === 0) return { known: { is: 'unknown', why: BEFORE_GONE }, next: null };
      const { older: _over, ...value } = so.value;
      return { known: { ...so, value }, next: null };
    }
    if (before.state === 'here') return { known: { is: 'known', value: toldOf(before), at: Date.now() }, next: null };
    const next = before.state !== 'coming' ? LATER_MS : asked < SOON_ASKED ? SOON_MS : COMING_MS;
    // The newest page comes with the account. A long history takes our service minutes in a busy hour, or doesn't come, and nobody waits for that.
    if (before.closed.length + before.fills.length > 0) {
      const told = JSON.stringify(before);
      const same = told === page && so.is === 'known';
      page = told;
      return { known: same ? so : { is: 'known', value: toldOf(before), at: Date.now() }, next };
    }
    if (so.is === 'known') return { known: so, next };
    if (before.state === 'coming') return { known: { is: 'loading' }, next };
    return { known: { is: 'unknown', why: before.state === 'missing' ? BEFORE_MISSING : BEFORE_MANY }, next };
  }
  async function follow(): Promise<void> {
    if (asking || over) return;
    asking = true;
    for (let asked = 1; watchers > 0 && !over; asked++) {
      const { known, next } = after(await ask(reading), asked);
      now.set(known);
      over = next === null;
      if (next !== null) await pause(next);
    }
    asking = false;
  }
  return {
    read: now.read,
    watch(onChange) {
      const own = now.watch(onChange);
      watchers += 1;
      void follow();
      return () => {
        own();
        watchers -= 1;
      };
    },
  };
}
