/** Who answers for a network, and how a payment leaves the person's own wallet: the one we made for them, or the one their browser brings. */
import type { NodeRead } from '../../../../features/protocol/embedded-wallet/provider-client';
import { readNonce } from '../../../../features/protocol/embedded-wallet/venue-deposit';
import { createEmbeddedWalletApi, embeddedWalletClient } from '../../../../features/protocol/plain';
import { api, made, walletNow } from '../../services';
import { said } from '../../orders/words';
import { sign } from '../../wallet';
import type { Became, Next, Node, Paid, Pay, Waits } from './send';

/** The wallet we made for them, or the one that was made before it: both are ours, and both go the same way. */
const ours = (address: string) => {
  const now = made.read();
  return [now, now?.first].find((one) => one?.wallet?.address.toLowerCase() === address.toLowerCase()) ?? null;
};

/** Whether it is a wallet that we made, and not one that their browser brings. It stays ours while nobody can say who signs for it. */
export const paysItself = (address: string): boolean => ours(address) !== null;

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
  // Undefined: nobody answered. That is another thing than null, the node's word that there is nothing.
  return async (method, params) => {
    const answer = await read(method as Parameters<NodeRead>[0], params, chainId);
    return answer ?? (open ? await open(method, params) : answer);
  };
}

/** It was sent, so nobody says that nothing left, and it is over. */
const TOOK_ITS_PLACE =
  'Another transaction of your wallet went in instead of this one, so this one can’t go in any more. Do it again if you still want it.';
const no = (refused: string, words: string): Paid => ({ is: 'no', refused, words });

const clientOf = (address: string) => {
  const own = ours(address);
  if (!own?.wallet) return null;
  const { read, door } = createEmbeddedWalletApi(api.read());
  return { client: own.provider && embeddedWalletClient(own.provider, own.wallet, read, door), id: own.wallet.providerWalletId };
};
const wordsOf = () => import('../../../../features/protocol/embedded-wallet/wallet-door').catch(() => null);

/**
 * The number that the next payment takes. Of the wallet we made our service knows what waits under it, and whether that gives its number back. It says nothing
 * about what is on its way.
 */
export const next: Next = async (address, chainId) => {
  const own = clientOf(address);
  if (own) return (await own.client?.next?.(chainId)) ?? null;
  const node = nodeFor(address, chainId);
  return node && readNonce(node as Parameters<typeof readNonce>[0], address);
};

/** Of a wallet that they brought only the network can be asked, and that is all there is to know. */
export const waits: Waits = async (address, chainId) => {
  const own = clientOf(address);
  if (own) return (await own.client?.waits?.(chainId)) ?? null;
  const node = nodeFor(address, chainId);
  const used = await node?.('eth_getTransactionCount', [address, 'latest']).catch(() => null);
  const sent = node && (await readNonce(node as Parameters<typeof readNonce>[0], address));
  return typeof used === 'string' && /^0x[0-9a-f]+$/i.test(used) && sent !== null ? sent > Number(used) : null;
};

/** What became of a payment whose answer got lost. Null: only the network can be asked, because it isn't a wallet that we made. */
export const became: Became = async (call, owner, count) => {
  const own = clientOf(owner);
  // As long as nobody has said which wallet we made for them, it can be this one.
  if (!own) return made.read() === null ? { is: 'unknown', words: null } : null;
  const now = await own.client?.became?.({ ...call, nonce: count }).catch(() => null);
  if (!now) return { is: 'unknown', words: null };
  if (now.ok) return { is: 'sent', hash: now.data.hash };
  if (now.nothingSent) return { is: 'never' };
  if (now.failure === 'replaced') return { is: 'replaced' };
  return {
    is: 'unknown',
    words: now.look ? ((await wordsOf())?.lostWords(now) ?? null) : null,
    ...(now.waits ? { until: now.waits.until } : {}),
  };
};

export const pay: Pay = async (call, owner, count) => {
  const own = clientOf(owner);
  if (own) {
    const { client } = own;
    if (!client) return no('next.wallet_away', 'The service that keeps this wallet can’t be reached here. Nothing left. Try again later.');
    const sent = await client.sendTransaction(own.id, { ...call, nonce: count });
    if (sent.ok) return { is: 'sent', hash: sent.data.hash };
    if (sent.failure === 'replaced' && !sent.nothingSent) return no('wallet.replaced', TOOK_ITS_PLACE);
    const words = await wordsOf();
    if (!sent.nothingSent) {
      const why = words?.lostWords(sent);
      return { is: 'lost', ...(why ? { words: why } : {}) };
    }
    return no(`wallet.${sent.failure}`, words?.payWords(sent.failure, sent.waits) ?? 'Your wallet didn’t send it. Nothing left.');
  }
  const { chainId, ...asked } = call;
  const sent = await sign({ kind: 'transaction', ...asked, nonce: `0x${count.toString(16)}` }, chainId);
  if (sent.status === 'sent') return { is: 'sent', hash: sent.hash };
  if (sent.status === 'rejected') return no('next.wallet_rejected', 'You turned it down in your wallet. Nothing left.');
  // a wallet that ran out of time or broke off may still have sent it
  if (sent.status === 'failed' && (sent.reason === 'timeout' || sent.reason === 'wallet_error')) return { is: 'lost' };
  return no(
    'next.wallet_failed',
    sent.status === 'failed'
      ? said(sent.message, 'Your wallet didn’t send it. Nothing left.')
      : 'Your wallet didn’t send it. Nothing left.',
  );
};
