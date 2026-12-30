/** What our service does for a wallet that signs: it counts, says what it handed in, and hands in. */
import { PROTOCOL_EMBEDDED_WALLET_REFUSALS, WALLET_NODE_DOWN } from '@intafaced/contracts/protocol-embedded-wallet';
import { WALLET_SEND_FEE, WALLET_SEND_REAL_NETWORK, WALLET_SEND_TOO_MANY } from '@intafaced/contracts/protocol-embedded-wallet-send';
import {
  PROTOCOL_EMBEDDED_WALLET_CLOSE,
  PROTOCOL_EMBEDDED_WALLET_HANDED_IN,
  PROTOCOL_EMBEDDED_WALLET_MAY_SIGN,
  PROTOCOL_EMBEDDED_WALLET_SEND,
} from '@intafaced/contracts/protocol-wallet-send-procedures';
import type { ProtocolEmbeddedWalletHandedInOutput } from '@intafaced/contracts/protocol-embedded-wallet-send';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { WalletDoor } from './owner-transaction';
import type { ClientFailure } from './provider-client';

const keepSessionFor = PROTOCOL_EMBEDDED_WALLET_REFUSALS;

const FAILS: Readonly<Record<string, ClientFailure>> = {
  [WALLET_SEND_REAL_NETWORK]: 'real_network',
  [WALLET_SEND_TOO_MANY]: 'busy',
  [WALLET_SEND_FEE]: 'fee_rose',
  [WALLET_NODE_DOWN]: 'down',
  'wallet.paid_signatures_spent': 'share_used',
  'wallet.paid_signatures_gone': 'spent',
  'edge.rate_limited': 'busy',
};
/** Only what our service or its door turned away in so many words surely went nowhere. */
const turnedAway = (result: Extract<ApiResult<unknown>, { ok: false }>): boolean =>
  PROTOCOL_EMBEDDED_WALLET_REFUSALS.some((code) => code === result.code) ||
  (result.reason !== 'uncertain' && (result.sent === false || result.reason === 'unauthorized' || result.reason === 'forbidden'));

function toldOf(said: ApiResult<ProtocolEmbeddedWalletHandedInOutput>): Awaited<ReturnType<WalletDoor['handedIn']>> {
  if (!said.ok) return null;
  const now = Date.now();
  const { wallet, closed, handedIn } = said.data;
  return {
    wallet,
    closed,
    handed: handedIn.map(({ agoMs, maxFeePerGas, maxPriorityFeePerGas, ...one }) => ({
      ...one,
      maxFeePerGas: BigInt(maxFeePerGas),
      maxPriorityFeePerGas: BigInt(maxPriorityFeePerGas),
      at: now - agoMs,
    })),
  };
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
    handedIn: async (chainId) => toldOf(await api.call(PROTOCOL_EMBEDDED_WALLET_HANDED_IN, { chainId }, { keepSessionFor })),
    close: async (chainId, one) => toldOf(await api.call(PROTOCOL_EMBEDDED_WALLET_CLOSE, { chainId, ...one }, { keepSessionFor })),
    async handIn(chainId, signed, closed) {
      const said = await api.call(PROTOCOL_EMBEDDED_WALLET_SEND, { chainId, signed, closed }, { keepSessionFor });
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
