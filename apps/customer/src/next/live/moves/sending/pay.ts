/** Who answers for a network, and how a payment leaves the person's own wallet: the one we made for them, or the one their browser brings. */
import type { NodeRead } from '../../../../features/protocol/embedded-wallet/provider-client';
import { LOST } from '../../../../features/protocol/embedded-wallet/nothing-sent';
import { createEmbeddedWalletApi, embeddedWalletClient } from '../../../../features/protocol/plain';
import { goesThroughUs } from './hands-in';
import { api, made, walletNow } from '../../services';
import { said } from '../../orders/words';
import { sign } from '../../wallet';
import type { Became, Landed, Next, Node, Paid, Pay, Stays, Waits } from './send';

/** The wallet we made for them, or the one that was made before it: both are ours, and both go the same way. */
const ours = (address: string) => {
  const now = made.read();
  return [now, now?.first].find((one) => one?.wallet?.address.toLowerCase() === address.toLowerCase()) ?? null;
};

/** Whether it is a wallet that we made, and not one that their browser brings. It stays ours while nobody can say who signs for it. */
export const paysItself = (address: string): boolean => ours(address) !== null;
/** Whether `pay` can have this one take the place of what hangs in that wallet. One that their browser brings decides that itself. */
export const paysAhead = paysItself;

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

/**
 * The same for whoever only looks and signs, and has nothing sent by the wallet itself: one that they brought is read through our service too, where its money
 * lies on a network that it doesn't reach.
 */
export function looksFor(address: string, chainId: number): Node | null {
  const isByUs = goesThroughUs((one) => one.read(), address, chainId);
  if (isByUs === 'loading') return null;
  if (!isByUs) return nodeFor(address, chainId);
  const { read } = createEmbeddedWalletApi(api.read());
  return (method, params) => read(method as Parameters<NodeRead>[0], params, chainId);
}

/** It was sent, so nobody says that nothing left, and it is over. */
const TOOK_ITS_PLACE =
  'Another transaction of your wallet went in instead of this one, so this one can’t go in any more. Do it again if you still want it.';
const no = (refused: string, words: string): Extract<Paid, { is: 'no' }> => ({ is: 'no', refused, words });

const clientOf = (address: string) => {
  const own = ours(address);
  if (!own?.wallet) return null;
  const { read, door, ticketFor } = createEmbeddedWalletApi(api.read());
  const wallet = { ...own.wallet, sendsOn: made.read()?.sendsOn };
  return { client: own.provider && embeddedWalletClient(own.provider, wallet, read, door, ticketFor), id: wallet.providerWalletId };
};
/** What answers for the wallet comes only once somebody sends or something is out. */
const later = () => import('../../../../features/protocol/embedded-wallet/wallet-door').catch(() => null);
/** As long as nobody has said which wallet we made for them, any address can be that one, and only its own service knows what waits. */
const notSaid = (address: string): boolean => made.read() === null && !ours(address);
const asksOf =
  (node: Node) =>
  (method: string, params: unknown[]): Promise<unknown> =>
    node(method, params).catch(() => undefined);

/**
 * The number that the next payment takes. Of the wallet we made our service knows what waits under it, and whether that gives its number back. It says nothing
 * about what is on its way.
 */
export const next: Next = async (address, chainId, how) => {
  const own = clientOf(address);
  if (own) return (await own.client?.next?.(chainId, how?.urgent)) ?? null;
  const [node, place] = [nodeFor(address, chainId), await later()];
  return node && place ? place.nextOf(asksOf(node), address, how?.urgent) : null;
};

export const waits: Waits = async (address, chainId, taking) => {
  const own = clientOf(address);
  if (own) return (await own.client?.waits?.(chainId, taking)) ?? null;
  const [node, place] = [nodeFor(address, chainId), await later()];
  if (!node || !place || notSaid(address)) return null;
  return place.canStillLand({ ask: asksOf(node), address, handedIn: null }, taking);
};

export const became: Became = async (call, owner, asked) => {
  const own = clientOf(owner);
  const [node, place] = [nodeFor(owner, call.chainId), await later()];
  if (!node || !place) return { is: 'waits', hash: asked.hash ?? null, words: null };
  const wallet = {
    ask: asksOf(node),
    address: owner,
    ours: own && (async (transaction: Parameters<Pay>[0] & { nonce: number }) => (await own.client?.became?.(transaction)) ?? LOST),
  };
  return place.fateOf(wallet, call, notSaid(owner) ? { ...asked, soon: true } : asked);
};

export const landed: Landed = async (owner, chainId, hash) => {
  const [node, place] = [looksFor(owner, chainId), await later()];
  return node && place ? place.fateByHash(asksOf(node), hash) : { is: 'waits', hash, words: null };
};

export const stays: Stays = async (owner, chainId, hash) => {
  const [node, place] = [looksFor(owner, chainId), await later()];
  return !!node && !!place && place.staysIn(asksOf(node), hash);
};

export const pay: Pay = async (call, owner, count, how) => {
  const own = clientOf(owner);
  if (own) {
    const { client } = own;
    if (!client) return no('next.wallet_away', 'The service that keeps this wallet can’t be reached here. Nothing left. Try again later.');
    const sent = await client.sendTransaction(own.id, {
      ...call,
      nonce: count,
      ...(how?.urgent ? { urgent: true } : {}),
      ...(how?.ceiling === undefined ? {} : { ceiling: how.ceiling }),
      ...(how?.raise ? { raise: true } : {}),
    });
    if (sent.ok) return { is: 'sent', hash: sent.data.hash };
    if (sent.failure === 'replaced' && !sent.nothingSent) return no('wallet.replaced', TOOK_ITS_PLACE);
    const words = await later();
    if (!sent.nothingSent) {
      const why = words?.lostWords(sent);
      return { is: 'lost', ...(why ? { words: why } : {}), ...(sent.unraised ? { unraised: sent.unraised } : {}) };
    }
    const at = sent.failure === 'twice' ? sent.waits?.since : undefined;
    return {
      ...no(`wallet.${sent.failure}`, words?.payWords(sent.failure, sent.waits) ?? 'Your wallet didn’t send it. Nothing left.'),
      ...(at === undefined ? {} : { at }),
    };
  }
  const { chainId, ...asked } = call;
  const node = how?.urgent ? nodeFor(owner, chainId) : null;
  // Under a number that is taken a network lets only one in that offers more. What the other one offers nobody has to tell, so this offers a lot more.
  const offer = node && (await (await later())?.offerAhead(asksOf(node), owner, count, call).catch(() => null));
  const sent = await sign({ kind: 'transaction', ...asked, ...offer, nonce: `0x${count.toString(16)}` }, chainId);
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
