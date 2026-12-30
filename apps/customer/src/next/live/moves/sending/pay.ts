/** Who answers for a network, and how a payment leaves the person's own wallet: the one we made for them, or the one their browser brings. */
import type { ClientFailure, NodeRead, WaitsFor } from '../../../../features/protocol/embedded-wallet/provider-client';
import { createEmbeddedWalletApi, embeddedWalletClient } from '../../../../features/protocol/plain';
import { api, made, walletNow } from '../../services';
import { said } from '../../orders/words';
import { sign } from '../../wallet';
import type { Node, Paid, Pay } from './send';

/** The wallet we made for them, or the one that was made before it: both are ours, and both go the same way. */
const ours = (address: string) => {
  const now = made.read();
  return [now, now?.first].find((one) => one?.wallet?.address.toLowerCase() === address.toLowerCase()) ?? null;
};

/** Whether `pay` asks the wallet we made, and not one that their browser brings. */
export const paysItself = (address: string): boolean => {
  const own = ours(address);
  return !!own?.wallet && !!own.provider;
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
  // Undefined: nobody answered. That is another thing than null, the node's word that there is nothing.
  return async (method, params) => {
    const answer = await read(method as Parameters<NodeRead>[0], params, chainId);
    return answer ?? (open ? await open(method, params) : answer);
  };
}

type Loaded = typeof import('../../../../features/protocol/embedded-wallet/owner-words');
/** `more`: what is said of a day or a time, loaded once something failed. Without it the rest is still true. */
const WORDS: Readonly<Record<ClientFailure, (more: Loaded | null, waits?: WaitsFor) => string>> = {
  down: () => 'The service that keeps your wallet didn’t answer. Nothing left. Try again.',
  passkey: () =>
    'Your passkey didn’t confirm it. Nothing left. If it isn’t on this device, press again and point the phone that has it at the code your browser shows.',
  refused: () => 'Your wallet didn’t send it. Nothing left.',
  busy: () => 'Your wallet is asked too often right now. Nothing left. Try again in a minute.',
  unsupported: () => 'Your wallet can’t send this. Nothing left.',
  spent: (more) => `${more?.spentWords() ?? 'Your wallet can confirm nothing more this month.'} Nothing left.`,
  share_used: (more) => `${more?.shareUsedWords() ?? 'Your wallet has confirmed all it can this month.'} Nothing left.`,
  chain: () => 'The network turned it down before it was sent. Nothing left.',
  in_doubt: (more, waits) =>
    more?.waitsWords(waits) ?? 'An earlier transaction of your wallet is still on its way. Nothing more was sent. Try again in a minute.',
  replaced: () =>
    'Another transaction of your wallet went in instead of this one. Nothing of this one left. Do it again if you still want it.',
  fee_rose: () => 'The network’s fee went up in that moment. Nothing left. Press again.',
  real_network: () => 'This wallet sends test money only for now. Nothing left.',
  fee: () => 'Your wallet has too little ETH there for the network’s fee. Nothing left. Add some, then press again.',
  not_as_shown: () => 'What came back signed wasn’t what you confirmed, so we didn’t hand it on. Nothing left.',
};
/** It was sent, so nobody says that nothing left, and it is over. */
const TOOK_ITS_PLACE =
  'Another transaction of your wallet went in instead of this one, so this one can’t go in any more. Do it again if you still want it.';
const no = (refused: string, words: string): Paid => ({ is: 'no', refused, words });

export const pay: Pay = async (call, owner, count) => {
  const own = ours(owner);
  if (own?.wallet && own.provider) {
    const { read, door } = createEmbeddedWalletApi(api.read());
    const client = embeddedWalletClient(own.provider, own.wallet, read, door);
    if (!client) return no('next.wallet_away', 'The service that keeps this wallet can’t be reached here. Nothing left. Try again later.');
    const sent = await client.sendTransaction(own.wallet.providerWalletId, { ...call, nonce: count });
    if (sent.ok) return { is: 'sent', hash: sent.data.hash };
    if (sent.failure === 'replaced' && !sent.nothingSent) return no('wallet.replaced', TOOK_ITS_PLACE);
    const words = await import('../../../../features/protocol/embedded-wallet/owner-words').catch(() => null);
    if (!sent.nothingSent) {
      const why = sent.waits && words?.waitsWords(sent.waits);
      return { is: 'lost', ...(why ? { words: why } : {}) };
    }
    return no(`wallet.${sent.failure}`, WORDS[sent.failure](words, sent.waits));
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
