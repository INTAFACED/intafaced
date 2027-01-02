/**
 * A deposit over Circle leaves the wallet on one network and comes into the account on another, under a transaction of that one. No list ties the two
 * together, so they are found by what both say: the amount less Circle's fee, and the time. Each that came stands for one that left, the oldest first.
 */
import { add, dec, sub, ZERO } from '../../../data/decimal';
import type { Dec, Time } from '../../plug';
import type { DoorIn } from '../../../features/protocol/plain';
import type { Arrival } from '../account';
import type { Passed } from './moved';

export interface Sent {
  /** The transaction it left the wallet in. */
  readonly hash: string;
  readonly amount: Dec;
  readonly at: Time;
  /** What Circle keeps of it, as far as that is known. */
  readonly fee: Dec;
}
/** Two clocks: the network's or this device's, and the exchange's. */
const APART_MS = 2 * 60_000;
/** External: a fast transfer takes under a minute. One that Circle holds back is carried over once the network is final. */
const LATEST_MS = 24 * 3_600_000;

/** The same list, where what came over Circle is named by the transaction it left the wallet in. */
export function namedBySent(came: readonly Arrival[], sent: readonly Sent[]): readonly Arrival[] {
  const names = new Map<Arrival, string>();
  const oldest = came
    .filter((one) => !one.arrivalId.startsWith('granted:'))
    .sort((a, b) => Date.parse(a.arrivedAt) - Date.parse(b.arrivedAt));
  for (const { hash, amount, at, fee } of [...sent].sort((a, b) => a.at - b.at)) {
    // what Circle keeps can have been a little more or less when it left
    const most = add(dec(fee) ?? ZERO, dec(fee) ?? ZERO);
    const it = oldest.find((one) => {
      const [kept, later] = [sub(dec(amount) ?? ZERO, dec(one.amount) ?? ZERO), Date.parse(one.arrivedAt) - at];
      return !names.has(one) && kept > ZERO && kept <= most && later > -APART_MS && later < LATEST_MS;
    });
    if (it) names.set(it, hash);
  }
  return names.size === 0
    ? came
    : came.map((one) => (names.has(one) ? { ...one, kind: 'deposit' as const, arrivalId: `circle:${names.get(one)!}` } : one));
}

/** What the wallet paid into Circle's contract, as its own list says it. */
export const overCircle = (passed: readonly Passed[], { address, circle }: DoorIn): Sent[] =>
  passed.flatMap((one) =>
    one.way === 'out' && one.sure && !one.failed && one.with.toLowerCase() === address.toLowerCase()
      ? [{ hash: one.hash, amount: one.amount, at: one.at, fee: circle?.fee ?? '0' }]
      : [],
  );
