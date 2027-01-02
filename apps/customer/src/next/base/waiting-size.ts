/** How much of an order still waits. */
import { sub } from './dec.ts';
import type { Dec, Order } from '../plug.ts';

/** Only this much can still fill. Details and edits keep the original size alongside what filled. */
export const waitingSize = (o: Pick<Order, 'size' | 'filled'>): Dec =>
  typeof o.filled === 'string' ? sub(o.size, o.filled) : o.filled.remaining;
