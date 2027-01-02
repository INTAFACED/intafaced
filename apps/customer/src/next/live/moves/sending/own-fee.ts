/** What a network takes now for sending its own coin out of a wallet: it comes off that very coin, so the form has to know it before anybody presses. */
import { estimateCallFee } from '../../../../features/protocol/embedded-wallet/venue-deposit';
import type { Dec } from '../../../plug';
import { read } from '../../services';
import { perKey } from '../../store';
import { looksFor } from './pay';
import { callOf } from './person';

const AWAY = 'The network doesn’t say what it takes right now.';
const of = perKey((key) =>
  read(
    `next-own-fee:${key}`,
    async () => {
      const [from = '', chain = '', address = ''] = key.split(':');
      const node = looksFor(from, Number(chain));
      const fee = node && (await estimateCallFee(node, Number(chain), { from, ...callOf({ token: null, address }, 1n) }));
      return fee?.known
        ? { ok: true as const, data: { value: fee.amount as Dec, asOf: new Date().toISOString() } }
        : { ok: false as const, reason: 'unreachable' as const, message: AWAY };
    },
    60_000,
  ),
);
/** Who gets it counts: a contract takes more than an ordinary address. Before anybody is named it is asked as if they sent it to themselves. */
export const ownFee = (from: string, chainId: number, to: string = from) => of(`${from}:${chainId}:${to}`.toLowerCase());
