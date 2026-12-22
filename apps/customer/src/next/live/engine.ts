import { venueApi } from '../../features/trade/plain';
import { createAccess, type Access, type Allow } from './access';
import { createOrders } from './orders/engine';
import { createPerson } from './person';
import { createWallet, type WalletNow } from './wallet';
import type { Live, Refused, Who } from '../plug';

/**
 * The part of the plug that does something: `preview`, `review`, `send` and `holds`, and what they need to be allowed.
 * A screen gets this and nothing behind it: no client, no wallet that signs, no way to prepare or submit by itself.
 */
export function createEngine() {
  const person = createPerson();
  const wallet = createWallet();
  const access = createAccess(person, wallet);
  const orders = createOrders({
    api: person.api,
    venue: () => venueApi(person.api()),
    status: access.status,
    acting: access.acting,
  });
  return {
    who: person.who as Live<Who>,
    wallet: { now: wallet.now as Live<WalletNow>, connect: wallet.connect },
    access: { now: access.now as Live<Access>, allow: (what: Allow): Promise<Refused | null> => access.allow(what) },
    orders,
    start(): () => void {
      const stops = [person.start(), wallet.start(), access.start(), orders.start()];
      return () => {
        for (const stop of stops) stop();
      };
    },
  };
}
export type Engine = ReturnType<typeof createEngine>;
