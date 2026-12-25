import type { Known, Order } from '../plug.ts';
import { cmp } from './dec.ts';

/** An order can keep its id when changed. An untouched field must not undo that change. */
function sameOrder(a: Order, b: Order): boolean {
  return (
    (['market', 'side', 'kind', 'closesOnly', 'role', 'waitsFor'] as const).every((k) => a[k] === b[k]) &&
    (['size', 'price', 'trigger', 'stop', 'target'] as const).every((k) => {
      const x = a[k],
        y = b[k];
      return x == null || y == null ? x == null && y == null : cmp(x, y) === 0;
    })
  );
}

/** Compare what the form was opened on at the last press. A partial fill alone leaves both inputs intact.
 * The review accounts for fills and checks them again before sending. */
export function orderEditProblem(orders: Known<readonly Order[]>, shown: Order): string | null {
  if (orders.is !== 'known')
    return orders.is === 'unknown' ? 'Your orders can’t be read right now.' : 'Your orders are being checked. Try again in a moment.';
  const now = orders.value.find((x) => x.id === shown.id);
  if (!now) return 'This order isn’t open any more.';
  return sameOrder(shown, now) ? null : 'This order changed. Open it again to see what changed.';
}
