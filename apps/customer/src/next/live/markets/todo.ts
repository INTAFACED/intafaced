/** What waits for this person: an order that needs them now, and the first steps of somebody new. */
import { dec, ZERO } from '../../../data/decimal';
import type { Account, Fill, Hold, Holding, Known, Live, Past, Position, Who } from '../../plug';
import type { Alerts, Todo } from '../../plug/markets';
import type { Wait } from '../../plug/waits';
import { asKnown } from '../market';
import { has, live, LOADING, type Answer, type Get, type Store } from '../store';

export interface TodoReads {
  userId: Store<string | null>;
  who: Store<Known<Who>>;
  /** They are signed in and have no trading account yet: then there is no money, no trade and nothing to read. */
  bare: Store<boolean>;
  account: Store<Known<Account>>;
  holdings: Store<Known<readonly Holding[]>>;
  positions: Store<Known<readonly Position[]>>;
  fills: Store<Known<readonly Fill[]>>;
  past: Store<Known<readonly Past[]>>;
  alerts: Store<Known<Alerts>>;
  holds: Store<Known<readonly Hold[]>>;
  waits: Store<Known<readonly Wait[]>>;
}

const more = (one: string | null | undefined): boolean => (dec(one) ?? ZERO) > ZERO;
/** One place that shows it is enough. That it isn't so takes all of them. */
function saysYes(places: readonly Answer<boolean>[]): Answer<boolean> {
  const yes = places.find((one) => has(one) && one.value);
  return yes ?? places.find((one) => !has(one)) ?? places[0] ?? LOADING;
}

export function createTodo(reads: TodoReads): Live<readonly Todo[]> {
  const ask =
    <T>(one: Store<Known<T>>, yes: (value: T) => boolean) =>
    (get: Get): Answer<boolean> => {
      const now = asKnown(get(one));
      return has(now) ? { ...now, value: yes(now.value) } : now;
    };
  const money = [ask(reads.account, (one) => more(one.equity)), ask(reads.holdings, (every) => every.some((one) => more(one.amount)))];
  const traded = [
    ask(reads.positions, (every) => every.length > 0),
    ask(reads.fills, (every) => every.length > 0),
    ask(reads.past, (every) => every.some((one) => one.ended === 'filled')),
  ];
  const STEPS = [
    { id: 'money', title: 'Add money', words: 'The first dollars to trade with.', places: money },
    { id: 'trade', title: 'Make a first trade', words: 'A small one is enough.', places: traded },
    {
      id: 'alert',
      title: 'Set a price alert',
      words: 'It rings when the price gets there.',
      places: [ask(reads.alerts, (one) => one.list.length > 0)],
    },
  ];

  return live<readonly Todo[]>(
    (get) => get(reads.userId) ?? '',
    (get) => {
      if (get(reads.userId) === null) {
        // while the page still finds out who is there, nobody is told to sign in
        const who = asKnown(get(reads.who));
        return has(who) ? { missing: 'unread', why: 'Sign in to see it.' } : who;
      }
      const [held, waits, bare] = [asKnown(get(reads.holds)), asKnown(get(reads.waits)), get(reads.bare)];
      const steps = STEPS.map(({ places, ...step }) => {
        const is: Answer<boolean> = bare && step.id !== 'alert' ? { value: false, at: Infinity } : saysYes(places.map((one) => one(get)));
        return { is, step: { ...step, kind: 'start', state: has(is) ? (is.value ? 'done' : 'open') : 'unknown' } satisfies Todo };
      });
      const urgent = [
        ...(has(held) ? held.value : []).map((one): Todo => ({
          id: `hold:${one.market}`,
          kind: 'now',
          title: 'Order unconfirmed',
          words: one.words,
          state: 'open',
        })),
        ...(has(waits) ? waits.value : [])
          .filter((one) => one.state === 'ready' && one.draft)
          .map((one): Todo => ({
            id: `wait:${one.id}`,
            kind: 'now',
            title: 'Your order is ready',
            words: `${one.words}: ${one.act}`,
            state: 'open',
          })),
      ];
      // what is urgent doesn't wait for the rest
      const loading = steps.some(({ is }) => !has(is) && is.missing === 'loading');
      if (loading && urgent.length === 0) return LOADING;
      const first = loading || steps.every(({ step }) => step.state === 'done') ? [] : steps.map(({ step }) => step);
      const times = steps.flatMap(({ is }) => (has(is) && is.at > 0 && is.at < Infinity ? [is.at] : []));
      return { value: [...urgent, ...first], at: Math.min(Date.now(), ...times) };
    },
  );
}
