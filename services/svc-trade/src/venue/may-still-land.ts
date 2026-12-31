import { VENUE_ORDER_FINAL } from '@intafaced/venue-contracts';
import { engineActor } from './protections.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';

/**
 * Whether an order of something that was turned off may still do anything. One that nobody signed yet is called back with the question, so it can't
 * leave any more. Of one that was signed only the exchange knows.
 */
export async function mayStillLand(
  door: Pick<UserVenueDoor, 'withdrawUnsent' | 'orderByKey'>,
  userId: string,
  actionKey: string,
): Promise<boolean> {
  const actor = engineActor(userId, 'none');
  const back = await door.withdrawUnsent(actor, actionKey);
  if (back === 'busy') return true;
  if (back !== 'signed') return false;
  try {
    const { state, order } = await door.orderByKey(actor, actionKey);
    if (state === 'refused') return false;
    return state !== 'accepted' || (order !== null && !VENUE_ORDER_FINAL[order.status]);
  } catch (error) {
    if (error instanceof UserVenueDoorError && error.code === 'trade.venue_action_unknown') return false;
    throw error;
  }
}
