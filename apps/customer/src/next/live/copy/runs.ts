/** More dollars, beginning again, and the accounts from before (`plug/runs.ts`). Our service does it. This says what stands there and carries a press to it. */
import type { z } from 'zod';
import {
  PRACTICE_RUNS_ADD,
  PRACTICE_RUNS_BACK,
  PRACTICE_RUNS_GET,
  PRACTICE_RUNS_START,
  type practiceRunsViewSchema,
} from '@intafaced/contracts/trade-practice-runs-procedures';
import { accountChanged, accountTurn, watchAccountTurns } from '../../../shared/account-stands';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { cmp, sub } from '../../base/dec.ts';
import type { Dec } from '../../plug';
import type { Run, RunsAnswer, RunsNow, RunsPart } from '../../plug/runs';
import { cell } from '../cell';
import { cents } from '../orders/words';
import type { Store } from '../store';
import { lost, waitVisible } from './index';
import { NO_WALLET } from './words';

type View = z.output<typeof practiceRunsViewSchema>;
type No = NonNullable<View['refused']>;

export interface RunsDeps {
  api(): ApiClient;
  readonly owner: Store<{ readonly address: string | null; readonly unknown: boolean }>;
  /** Another account stands there now, so everything that was read before is over. */
  changed(): void;
  /** Dollars were added to the one that stands there: its money is read again, and nothing else ends. */
  came(): void;
  /** Does it while no tab of this browser moves money of this wallet. Null: one of them still does. */
  alone<T>(owner: string, work: () => Promise<T>): Promise<{ done: T } | null>;
  /** Whether a deposit from this browser has no answer yet. It was meant for the account that stands there now. */
  unanswered(owner: string): boolean;
}

/** While somebody looks at it: what holds it back may end at any moment, and money may arrive. */
const EVERY_MS = 4_000;
/** So long a press goes on by itself while our service doesn't answer. */
const INSIST_MS = 45_000;
const INSIST_EVERY_MS = 1_000;

const NOT_READ = 'This can’t be read right now. We keep asking.';
const NOT_DONE = 'That didn’t work, and nothing has changed. Try again in a moment.';
const NO_ANSWER =
  'Our own server didn’t answer, so we don’t know whether that worked. Look again in a moment before you press it once more.';
const BUSY = 'Your last press is still on its way.';
const ELSEWHERE = 'Your account was changed in another window or on another device just before. What stands here now is that one.';
const HOLDS: Readonly<Record<NonNullable<View['holds']>, string>> = {
  still_open: 'First close what is open and cancel the orders that wait. This account can’t be put aside before that.',
  money_on_its_way: 'Money is on its way to this account or from it. Once that has arrived, it can be put aside.',
  still_owed: 'You still owe dollars you borrowed on this account. Pay them back first, then it can be put aside.',
  still_working:
    'Something still trades for you by itself here: a stop on a coin, an order in parts, a repeated buy or an agent. End it first, then this account can be put aside.',
};
const UNANSWERED_DEPOSIT =
  'Your wallet hasn’t said yet whether your last deposit went out. Once that is known, this account can be put aside. Nothing has changed.';
const ADDED_ELSEWHERE =
  'Dollars were added in another window or on another device just before, and this press added none. Press again if you want more.';
const no = (why: No, { least, most }: { readonly least: Dec; readonly most: Dec }): string =>
  why === 'not_an_amount'
    ? `Whole dollars, from $${cents(least)} to $${cents(most)}.`
    : why === 'not_kept'
      ? 'That account can’t be brought back any more.'
      : HOLDS[why];

/** What ideas that trade by themselves hold is theirs too, so what is said of an account is said of both together. */
const runOf = ({ run, startedAt, strategies, ...one }: View['now']): Run => ({
  id: run,
  began: Date.parse(startedAt),
  ...one,
  ...strategies?.whole,
  ...(strategies ? { withIdeas: { worth: strategies.worth } } : {}),
});
const nowOf = ({ now, kept, add, least, most, holds }: View): RunsNow => ({
  now: runOf(now),
  aside: kept.map(({ keptAt, ...one }) => ({ ...runOf(one), since: Date.parse(keptAt) })),
  add: { least: add.least, most: add.most },
  least,
  most,
  holds: holds && HOLDS[holds],
});

export function createRuns({ api, owner, changed, came, alone, unanswered }: RunsDeps): RunsPart {
  const now = cell<RunsNow | null>();
  let whose: string | null = null;
  let view: View | null = null;
  /** Each look has its own number. A press, or another person, makes every older answer late. */
  let turn = 0;
  let watching = 0;
  let pressing = false;
  let changes = 0;

  const show = (of: string, next: View) => {
    const before = view;
    view = next;
    now.set({ is: 'known', value: nowOf(next), at: Date.now() });
    if (before && before.stands !== next.stands) {
      accountChanged(of, next.stands);
      changes = accountTurn(of);
      changed();
    } else if (before && before.add.nth !== next.add.nth) came();
  };

  async function follow(mine: number, of: string): Promise<void> {
    while (mine === turn && watching > 0) {
      if (!pressing) {
        const answer = await api().call(PRACTICE_RUNS_GET, { owner: of });
        if (mine !== turn) return;
        if (answer.ok) show(of, answer.data);
        else if (view === null) now.set({ is: 'unknown', why: NOT_READ });
      }
      await waitVisible(EVERY_MS);
    }
  }

  /** Another person, another wallet, or another account behind the same one: what was known is over. */
  function look(again = false): void {
    const { address } = owner.read();
    const seen = address === null ? 0 : accountTurn(address);
    if (!again && address === whose && seen === changes) return;
    if (pressing && address === whose) return;
    if (address !== whose) {
      view = null;
      now.set(address === null ? { is: 'known', value: null, at: Date.now() } : { is: 'loading' });
    }
    [whose, changes] = [address, seen];
    const mine = ++turn;
    if (address !== null) void follow(mine, address);
  }

  /**
   * It names what it saw, so it is sent again until our service answers, and does its thing once. `end` says it in words. Null: what stands there then
   * is not the work of this press, but of another window that was faster.
   */
  async function press(
    /** Another account takes the place of this one, so no deposit may be between a tab and the network meanwhile. */
    leaves: boolean,
    send: (to: ApiClient, whom: { readonly owner: string; readonly turn: string }, seen: View) => Promise<ApiResult<View>>,
    end: (then: View, was: View) => string | null,
    wrong: (then: View) => { readonly least: Dec; readonly most: Dec } = (then) => then,
  ): Promise<RunsAnswer> {
    const [was, of] = [view, owner.read().address];
    if (!was || of === null || of !== whose) return { result: 'refused', words: NO_WALLET };
    if (pressing) return { result: 'refused', words: BUSY };
    pressing = true;
    turn++;
    const go = async (): Promise<RunsAnswer> => {
      for (const until = Date.now() + INSIST_MS; ;) {
        const answer = await send(api(), { owner: of, turn: was.turn }, was);
        if (owner.read().address !== of) return { result: 'unanswered', words: NO_ANSWER };
        if (answer.ok) {
          const then = answer.data;
          show(of, then);
          if (then.refused) return { result: 'refused', words: no(then.refused, wrong(then)) };
          const words = end(then, was);
          if (words !== null) return { result: 'done', words };
          return { result: 'refused', words: then.turn === was.turn ? ADDED_ELSEWHERE : ELSEWHERE };
        }
        if (!lost(answer)) return { result: 'refused', words: NOT_DONE };
        if (Date.now() >= until) return { result: 'unanswered', words: NO_ANSWER };
        await new Promise((next) => setTimeout(next, INSIST_EVERY_MS));
      }
    };
    try {
      if (!leaves) return await go();
      const answer = await alone(of, async () =>
        unanswered(of) ? ({ result: 'refused', words: UNANSWERED_DEPOSIT } satisfies RunsAnswer) : go(),
      );
      return answer?.done ?? { result: 'refused', words: HOLDS.money_on_its_way };
    } finally {
      pressing = false;
      look(true);
    }
  }

  let stop: () => void = () => undefined;
  return {
    now: {
      read: now.read,
      watch(onChange) {
        if (watching++ === 0) {
          const stops = [owner.watch(() => look()), watchAccountTurns(() => look())];
          stop = () => stops.forEach((each) => each());
          look(true);
        }
        const own = now.watch(onChange);
        return () => {
          own();
          if (--watching > 0) return;
          turn++;
          stop();
        };
      },
    },
    add: (dollars) =>
      press(
        false,
        (to, whom, { add }) => to.call(PRACTICE_RUNS_ADD, { ...whom, nth: add.nth, dollars }),
        (then, was) =>
          then.turn === was.turn && then.add.nth === was.add.nth + 1 && cmp(sub(then.now.added, was.now.added), dollars) === 0
            ? `$${cents(dollars)} added. Your trades and orders are as they were.`
            : null,
        ({ add }) => add,
      ),
    begin: (dollars: Dec) =>
      press(
        true,
        (to, whom) => to.call(PRACTICE_RUNS_START, { ...whom, start: dollars }),
        ({ kept, turn: at, now: { start } }, { stands, turn: before }) =>
          at === before || start === null || cmp(start, dollars) !== 0
            ? null
            : `You begin again with $${cents(dollars)}.${kept.some(({ run }) => run === stands) ? ' Your account from before is put aside, with everything on it.' : ''}`,
      ),
    back: (id) =>
      press(
        true,
        (to, whom) => to.call(PRACTICE_RUNS_BACK, { ...whom, run: id }),
        ({ stands }) => (stands === id ? 'That account is back, as you left it.' : null),
      ),
  };
}
