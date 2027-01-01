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
      const [address = '', chain = ''] = key.split(':');
      const node = looksFor(address, Number(chain));
      // To themselves: who gets it changes nothing about a plain payment, and the review asks for the very one.
      const fee = node && (await estimateCallFee(node, Number(chain), { from: address, ...callOf({ token: null, address }, 1n) }));
      return fee?.known
        ? { ok: true as const, data: { value: fee.amount as Dec, asOf: new Date().toISOString() } }
        : { ok: false as const, reason: 'unreachable' as const, message: AWAY };
    },
    60_000,
  ),
);
export const ownFee = (address: string, chainId: number) => of(`${address.toLowerCase()}:${chainId}`);
