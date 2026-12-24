/** Who answers for a network, and how a deposit leaves the person's own wallet: the one we made for them, or the one their browser brings. */
import { depositTransaction } from '../../../../features/protocol/embedded-wallet/venue-deposit';
import type { ClientFailure, NodeRead } from '../../../../features/protocol/embedded-wallet/provider-client';
import { createEmbeddedWalletApi, embeddedWalletClient } from '../../../../features/protocol/plain';
import { api, made, walletNow } from '../../services';
import { sign } from '../../wallet';
import type { Node, Paid, Pay } from './send';

const ours = (address: string) => {
  const now = made.read();
  return now?.wallet?.address.toLowerCase() === address.toLowerCase() ? now : null;
};

/**
 * The wallet we made reads through our own service, any other through the browser it lives in. Where our service can't answer for that
 * network, the wallet that is open here still can.
 */
export function nodeFor(address: string, chainId: number): Node | null {
  const { connected, address: at, chainId: on } = walletNow.read();
  const here = connected && on === chainId && at?.toLowerCase() === address.toLowerCase() ? connected.provider : null;
  const open: Node | null = here && ((method, params) => here.request({ method, params }));
  if (!ours(address)) return open;
  const read = createEmbeddedWalletApi(api.read()).read;
  return async (method, params) =>
    (await read(method as Parameters<NodeRead>[0], params, chainId)) ?? (open ? await open(method, params) : null);
}

const WORDS: Readonly<Record<ClientFailure, string>> = {
  down: 'The service that keeps your wallet didn’t answer. Nothing left. Try again.',
  passkey: 'Your passkey didn’t confirm it. Nothing left.',
  refused: 'Your wallet didn’t send it. Nothing left.',
  busy: 'Your wallet is asked too often right now. Nothing left. Try again in a minute.',
  unsupported: 'Your wallet can’t send this. Nothing left.',
  spent: 'The service that keeps your wallet has reached its limit for now. Nothing left. Try again later.',
  chain: 'The network turned it down before it was sent. Nothing left.',
  in_doubt: 'An earlier payment from your wallet has no answer yet. Nothing more was sent.',
};
const no = (refused: string, words: string): Paid => ({ is: 'no', refused, words });

export const pay: Pay = async (route, owner, units, count) => {
  const transaction = depositTransaction(route, owner, units, count);
  const own = ours(owner);
  if (own?.wallet && own.provider) {
    const client = embeddedWalletClient(own.provider, own.wallet, createEmbeddedWalletApi(api.read()).read);
    if (!client) return no('next.wallet_away', 'The service that keeps this wallet can’t be reached here. Nothing left. Try again later.');
    const sent = await client.sendTransaction(own.wallet.providerWalletId, transaction);
    if (sent.ok) return { is: 'sent', hash: sent.data.hash };
    if (sent.failure === 'down' && !sent.nothingSent) return { is: 'lost' };
    return no(`wallet.${sent.failure}`, WORDS[sent.failure]);
  }
  const { to, data } = transaction;
  const sent = await sign({ kind: 'transaction', to, data, nonce: `0x${count.toString(16)}` }, route.chainId);
  if (sent.status === 'sent') return { is: 'sent', hash: sent.hash };
  if (sent.status === 'rejected') return no('next.wallet_rejected', 'You turned it down in your wallet. Nothing left.');
  // a wallet that ran out of time or broke off may still have sent it
  if (sent.status === 'failed' && (sent.reason === 'timeout' || sent.reason === 'wallet_error')) return { is: 'lost' };
  return no('next.wallet_failed', sent.status === 'failed' ? sent.message : 'Your wallet didn’t send it. Nothing left.');
};
