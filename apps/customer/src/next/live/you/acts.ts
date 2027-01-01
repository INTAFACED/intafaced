/** What somebody can change of their account. It comes in a file of its own, at the first free moment or with the first press. */
import type { ApiClient } from '../../../shared/api';
import type { Answer, Person, Settings } from '../../plug/person';
import { has, type Store } from '../store';
import { readClosing } from './closing';
import type { Whole } from './index';
import { createOrders, type OrdersDeps } from './orders';

export type Acts = Pick<Person, 'before' | 'do' | 'prove' | 'again' | 'over' | 'closing'>;

export function createActs({
  api,
  userId,
  changed,
  settings,
  freezesHere,
  stopsToo,
  tradesAlone,
  person,
}: {
  readonly api: () => ApiClient;
  readonly userId: Store<string | null>;
  readonly changed: () => void;
  readonly settings: (change: Partial<Settings>) => Answer;
  readonly freezesHere: (is: boolean) => void;
  readonly stopsToo: NonNullable<OrdersDeps['stopsToo']>;
  readonly tradesAlone: NonNullable<OrdersDeps['tradesAlone']>;
  readonly person: Whole;
}): Acts {
  const { reads, walletOrder, endTrading } = person.behind;
  const orders = createOrders({
    api,
    settings,
    freezesHere,
    stopsToo,
    tradesAlone,
    userId: () => userId.read(),
    reads,
    changed,
    standing() {
      const now = person.standing.read();
      return 'value' in now ? now.value : null;
    },
  });
  return {
    async closing() {
      const now = reads.closing.now.read(),
        said = await readClosing(api(), has(now) ? now.value : null);
      orders.waits('waitDays' in said ? said.waitDays : null);
      return said;
    },
    before: (order) => endTrading.before(order) ?? orders.before(order),
    do: (order) => walletOrder(order) ?? endTrading.order(order) ?? orders.do(order),
    prove: orders.prove,
    again: orders.again,
    over: orders.over,
  };
}
