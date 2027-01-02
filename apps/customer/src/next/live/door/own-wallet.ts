/**
 * The wallet of whoever came in with one click, made and connected without a question where the service that keeps it asks no passkey. One that asks
 * for a passkey is left as it is: the page asks for it when it is needed, and `choose` is told when they can have a second one that asks for none.
 */
import {
  connectWallet,
  createEmbeddedWalletApi,
  createVenueWalletApi,
  embeddedWalletClient,
  walletMaker,
} from '../../../features/protocol/plain';
import type { ApiClient } from '../../../shared/api';
import { mayHaveHappened } from '../you/parts';

const PAUSE_MS = 3_000;
const LISTEN_MS = 60_000;

type Step = 'again' | 'over';
async function once(api: ApiClient, make: ReturnType<typeof walletMaker>, made: () => void, choose?: () => void): Promise<Step> {
  const embedded = createEmbeddedWalletApi(api);
  const now = await embedded.status();
  if (!now.ok) return mayHaveHappened(now) ? 'again' : 'over';
  if (now.data.second) choose?.();
  if (!now.data.provider?.noPasskey) return 'over';
  let { wallet, provider } = now.data;
  if (!wallet) {
    const answer = await make(embedded);
    if (answer.status !== 'made') return answer.status === 'refused' && mayHaveHappened(answer.failure) ? 'again' : 'over';
    wallet = answer.wallet;
    provider = answer.provider ?? provider;
    made();
  }
  const own = wallet;
  const client = embeddedWalletClient(provider, own, embedded.read, embedded.door, embedded.ticketFor);
  if (!client) return 'over';
  const venue = createVenueWalletApi(api);
  const { address, providerWalletId } = own;
  // One made a moment ago can't be connected yet: nobody waits for that to be asked.
  if (now.data.wallet) {
    const opened = await venue.status();
    if (!opened.ok) return mayHaveHappened(opened) ? 'again' : 'over';
    const lives = opened.data.connections.some(
      (one) => one.address.toLowerCase() === address.toLowerCase() && one.status === 'live' && Date.parse(one.expiresAt) > Date.now(),
    );
    if (lives) return 'over';
  }
  const answer = await connectWallet(venue, address, async (request) => {
    const signed = await client.signMessage(providerWalletId, request.kind === 'message' ? request.message : '');
    return signed.ok
      ? { status: 'signed', signature: signed.data.signature }
      : { status: 'failed', reason: 'wallet_error', message: signed.failure };
  });
  return answer.status === 'refused' && mayHaveHappened(answer.failure) ? 'again' : 'over';
}

/** `made` is told as soon as there is one. A minute of missed answers, and then the page goes on without it. */
export async function ownWallet(api: ApiClient, made: () => void, choose?: () => void): Promise<void> {
  const make = walletMaker();
  for (const until = Date.now() + LISTEN_MS; (await once(api, make, made, choose)) === 'again' && Date.now() < until;)
    await new Promise((go) => setTimeout(go, PAUSE_MS));
}
