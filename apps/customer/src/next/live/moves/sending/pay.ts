/** Who answers for a network, and how a payment leaves the person's own wallet: the one we made for them, or the one their browser brings. */
import type { ClientFailure, NodeRead } from '../../../../features/protocol/embedded-wallet/provider-client';
import { createEmbeddedWalletApi, embeddedWalletClient } from '../../../../features/protocol/plain';
import { api, made, walletNow } from '../../services';
import { said } from '../../orders/words';
import { sign } from '../../wallet';
import { FROZEN } from './frozen';
import type { Node, Paid, Pay } from './send';

const ours = (address: string) => {
  const now = made.read();
  return now?.wallet?.address.toLowerCase() === address.toLowerCase() ? now : null;
};

/** Whether `pay` can have this one take the place of what hangs in that wallet. One that their browser brings decides that itself. */
export const paysAhead = (address: string): boolean => ours(address)?.provider?.test === true;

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
  frozen: FROZEN,
  freeze_unread: 'We couldn’t check whether your account is frozen, so nothing left your wallet. Try again in a moment.',
  sign_in_again: 'Sign in again first. Nothing left your wallet.',
  off: 'You stopped payments from your wallet, so nothing left it. “What can leave” turns them on again.',
  over_day: 'That is more than your limit for a day lets go now. Nothing left. “What can leave” shows how much still can.',
  limit_unread: 'We couldn’t check your limit for a day, so nothing left your wallet. Try again in a moment.',
  in_doubt: 'An earlier payment from your wallet has no answer yet. Nothing more was sent.',
  twice: 'You sent exactly this before, and it went out or still can. Nothing more was sent. Look at where that one is first.',
};
const no = (refused: string, words: string): Extract<Paid, { is: 'no' }> => ({ is: 'no', refused, words });

export const pay: Pay = async (call, owner, count, how) => {
  const own = ours(owner);
  if (own?.wallet && own.provider) {
    const wallets = createEmbeddedWalletApi(api.read());
    const client = embeddedWalletClient(own.provider, own.wallet, wallets.read, wallets.ticketFor);
    if (!client) return no('next.wallet_away', 'The service that keeps this wallet can’t be reached here. Nothing left. Try again later.');
    const sent = await client.sendTransaction(own.wallet.providerWalletId, {
      ...call,
      nonce: count,
      ...(how?.urgent ? { urgent: true } : {}),
    });
    if (sent.ok) return { is: 'sent', hash: sent.data.hash };
    if (sent.failure === 'down' && !sent.nothingSent) return { is: 'lost' };
    const at = sent.failure === 'twice' ? sent.at : undefined;
    return { ...no(`wallet.${sent.failure}`, WORDS[sent.failure]), ...(at === undefined ? {} : { at }) };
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
