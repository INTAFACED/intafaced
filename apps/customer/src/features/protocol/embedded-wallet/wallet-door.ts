/** What our service does for a wallet that signs: it counts, says what it handed in, and hands in. */
import { IDENTITY_EMBEDDED_WALLET_KEPT } from '@intafaced/contracts/identity-embedded-wallet-procedures';
import { PROTOCOL_EMBEDDED_WALLET_REFUSALS, WALLET_NODE_DOWN } from '@intafaced/contracts/protocol-embedded-wallet';
import {
  WALLET_KEY_SIGN_IN_AGAIN,
  WALLET_SEND_CLOSED,
  WALLET_SEND_FEE,
  WALLET_SEND_FREEZE_UNREAD,
  WALLET_SEND_FROZEN,
  WALLET_SEND_LIMIT_UNREAD,
  WALLET_SEND_OFF,
  WALLET_SEND_OVER_DAY,
  WALLET_SEND_REAL_NETWORK,
  WALLET_SEND_STOPPED,
  WALLET_SEND_TOO_MANY,
  WALLET_SEND_TWICE,
  type ProtocolEmbeddedWalletHandedIn,
} from '@intafaced/contracts/protocol-embedded-wallet-send';
import {
  PROTOCOL_EMBEDDED_WALLET_AGAIN,
  PROTOCOL_EMBEDDED_WALLET_CLOSE,
  PROTOCOL_EMBEDDED_WALLET_HANDED_IN,
  PROTOCOL_EMBEDDED_WALLET_MAY_SIGN,
  PROTOCOL_EMBEDDED_WALLET_OPEN,
  PROTOCOL_EMBEDDED_WALLET_SEND,
} from '@intafaced/contracts/protocol-wallet-send-procedures';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Handed } from './last-sent';
import type { WalletDoor } from './owner-transaction';
import type { ClientFailure } from './provider-client';

// All that a page needs only once somebody sends comes in one piece.
export { nextNumber, stillOut, whatBecame } from './owner-transaction';
export { lostWords, payWords, providerWords } from './owner-words';
export { canStillLand, fateByHash, fateOf, nextOf, offerAhead, staysIn } from './what-became';

const keepSessionFor = PROTOCOL_EMBEDDED_WALLET_REFUSALS;

const FAILS: Readonly<Record<string, ClientFailure>> = {
  [WALLET_SEND_REAL_NETWORK]: 'real_network',
  [WALLET_SEND_TOO_MANY]: 'busy',
  [WALLET_SEND_FEE]: 'fee_rose',
  [WALLET_SEND_CLOSED]: 'in_doubt',
  [WALLET_SEND_TWICE]: 'twice',
  [WALLET_SEND_FROZEN]: 'frozen',
  [WALLET_SEND_FREEZE_UNREAD]: 'freeze_unread',
  [WALLET_SEND_OFF]: 'off',
  [WALLET_SEND_STOPPED]: 'stopped',
  [WALLET_SEND_OVER_DAY]: 'over_day',
  [WALLET_SEND_LIMIT_UNREAD]: 'limit_unread',
  [WALLET_KEY_SIGN_IN_AGAIN]: 'sign_in_again',
  [WALLET_NODE_DOWN]: 'down',
  'wallet.paid_signatures_spent': 'share_used',
  'wallet.paid_signatures_gone': 'spent',
  'edge.rate_limited': 'busy',
};
/** Only what our service or its door turned away in so many words surely went nowhere. */
const turnedAway = (result: Extract<ApiResult<unknown>, { ok: false }>): boolean =>
  PROTOCOL_EMBEDDED_WALLET_REFUSALS.some((code) => code === result.code) ||
  (result.reason !== 'uncertain' && (result.sent === false || result.reason === 'unauthorized' || result.reason === 'forbidden'));

function handedOf(said: ApiResult<{ handedIn: ProtocolEmbeddedWalletHandedIn[] }>): readonly Handed[] | null {
  if (!said.ok) return null;
  const now = Date.now();
  return said.data.handedIn.map(({ agoMs, maxFeePerGas, maxPriorityFeePerGas, ...one }) => ({
    ...one,
    maxFeePerGas: BigInt(maxFeePerGas),
    maxPriorityFeePerGas: BigInt(maxPriorityFeePerGas),
    at: now - agoMs,
  }));
}

/** `forget`: what the page knows of how many are left isn't right any more. */
export function walletDoor(api: Pick<ApiClient, 'call'>, forget: () => void): WalletDoor {
  return {
    async maySign(what) {
      const said = await api.call(PROTOCOL_EMBEDDED_WALLET_MAY_SIGN, what, { keepSessionFor });
      // What is left is another number now, and whoever looks at it next has to see that one.
      if (said.ok) forget();
      return said.ok ? null : (FAILS[said.code ?? ''] ?? (turnedAway(said) ? 'refused' : 'down'));
    },
    handedIn: async (chainId, wallet, from) =>
      handedOf(await api.call(PROTOCOL_EMBEDDED_WALLET_HANDED_IN, { chainId, wallet, from }, { keepSessionFor })),
    open: async (chainId, press, from) =>
      handedOf(await api.call(PROTOCOL_EMBEDDED_WALLET_OPEN, { chainId, ...press, from }, { keepSessionFor })),
    async close(chainId, press) {
      const said = await api.call(PROTOCOL_EMBEDDED_WALLET_CLOSE, { chainId, ...press }, { keepSessionFor });
      return said.ok ? said.data : null;
    },
    async again(chainId, wallet) {
      await api.call(PROTOCOL_EMBEDDED_WALLET_AGAIN, { chainId, wallet }, { keepSessionFor });
    },
    async kept() {
      const said = await api.call(IDENTITY_EMBEDDED_WALLET_KEPT, undefined, { keepSessionFor });
      return said.ok ? said.data.wallet : null;
    },
    async handIn(chainId, id, signed) {
      const said = await api.call(PROTOCOL_EMBEDDED_WALLET_SEND, { id, chainId, signed }, { keepSessionFor });
      if (said.ok) {
        forget();
        return { is: 'sent' };
      }
      if (!turnedAway(said)) return { is: 'unknown' };
      // Signed out meanwhile is no word of the network.
      const signedOut = said.reason === 'unauthorized' || said.reason === 'forbidden';
      return { is: 'no', failure: FAILS[said.code ?? ''] ?? (signedOut ? 'refused' : 'chain') };
    },
  };
}
