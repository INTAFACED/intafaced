import type { ApiClient } from '../../../shared/api';
import { giveBackUnsent, ifTryIsFree, waitTries, type WaitTry } from '../../notifications/plain';
import type { VenueApi } from '../venue-api';
import { didNothing, findOutAll } from './find-out';
import { neverArrived } from './never-arrived';
import { waitProofOf } from './wait-proof';

export interface FoundWait {
  readonly wait: WaitTry;
  /** The order it left as. */
  readonly name: string;
  /** Also where nobody can find out any more: it was signed, so nobody may call it unsent. */
  readonly arrived: boolean;
}

/**
 * Orders that waited, left here, and had no answer. The exchange and our service say what became of each. One that arrived nowhere, and
 * can't any more, asks again. One that is on its way in any tab right now is left to that tab.
 */
export async function findOutWaits(
  asking: {
    readonly api: ApiClient;
    readonly venue: VenueApi;
    readonly userId: string;
    /** This page is still sending the order of this name again. */
    readonly isOnItsWay?: (name: string) => boolean;
  },
  found: (one: FoundWait) => void,
): Promise<void> {
  const { api, venue, userId, isOnItsWay = () => false } = asking;
  const tries = waitTries(userId);
  // Only those: a turn taken for any other would keep our service from being told that it sent nothing.
  const lost = tries.list().filter((one) => one.is !== 'unsent' && waitProofOf(one) !== null);
  for (const each of lost)
    await ifTryIsFree(each, async () => {
      const wait = tries.of(each.by);
      const sent = wait && wait.is !== 'unsent' ? waitProofOf(wait) : null;
      if (!wait || !sent || isOnItsWay(sent.name)) return;
      const end = await findOutAll({ api, venue, owner: sent.owner }, { sent: [sent.proof], since: wait.at });
      // The page that sent it is gone, or had no answer.
      if (end.is === 'waiting') return wait.is === 'out' ? tries.put({ ...wait, is: 'lost' }) : undefined;
      const arrived = end.is === 'elsewhere' || (end.is === 'reached' && !didNothing(end.order));
      if (arrived) tries.drop(wait.by);
      else {
        tries.put({ ...wait, is: 'unsent', told: false, proof: null });
        if ('id' in sent.proof) neverArrived(sent.proof.id);
      }
      found({ wait, name: sent.name, arrived });
    });
  void giveBackUnsent(api, userId);
}
