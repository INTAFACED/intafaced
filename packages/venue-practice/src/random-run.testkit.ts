import { accessSync, constants, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, vi } from 'vitest';
import type { Hex } from 'viem';
import type { VenueIntent, VenueSubmitOutcome } from '@intafaced/venue-contracts';
import type * as Practice from './practice.testkit.js';
import type * as Signing from './signing.js';

/** The chain that the practice testkit names. With any other the exchange would refuse every signature made here. */
const CHAIN_ID = 421_614;

/** Where Linux keeps files in memory. Anywhere else the ordinary directory for temporary files does the same, only slower. */
function inMemory(): string {
  try {
    accessSync('/dev/shm', constants.W_OK);
    return '/dev/shm';
  } catch {
    return tmpdir();
  }
}

type WorldOver = Omit<NonNullable<Parameters<typeof Practice.world>[0]>, 'path'>;
/** `times`: the same signed action arrives so often, as when an answer got lost. The answer is the last one's. */
interface SentTimes {
  readonly intent: VenueIntent;
  readonly times: number;
}
type RandomRuns = Omit<typeof Practice, 'world' | 'send'> & {
  readonly world: (over?: WorldOver) => Practice.World;
  readonly send: (w: Practice.World, who: Practice.Person, intent: VenueIntent) => Promise<VenueSubmitOutcome>;
  readonly sendTimes: (w: Practice.World, who: Practice.Person, sent: SentTimes) => Promise<VenueSubmitOutcome>;
};

/**
 * The practice testkit for a random run: the same worlds and the same steps, without what is not the exchange's own work.
 *
 * - **The disk.** The exchange writes a real file and opens that same file again after a restart, as in every other world. Only the disk under
 *   it is memory: a run waits for the disk some hundred times and cuts no power, so nothing it proves comes from that wait.
 * - **The same sums again.** One action's text is hashed by the exchange when it prepares it, by the wallet, and by the exchange when it
 *   arrives, and the second day of a seed signs what the first one signed. The same text has the same digest, and the same wallet makes the
 *   same signature over it, so each is worked out once. Any other text is hashed for itself.
 * - **Who signed.** Working that out from a signature is about half of a run's time, and for one that a wallet of the test has just made over
 *   this very digest the answer is known: that wallet. So the first signature of each wallet, and every one that no wallet of the test made
 *   (another digest, one changed character), goes through the exchange's real check. The others get its answer.
 */
export async function practiceForRandomRuns(): Promise<RandomRuns> {
  const digests = new Map<string, Hex>();
  /** By the wallet and the digest. */
  const signatures = new Map<string, Hex>();
  /** The wallet behind each signature that the test made, by the digest and the signature together. */
  const madeBy = new Map<string, string>();
  /** The wallets the exchange has worked out for itself once. */
  const workedOut = new Set<string>();

  // The files of this package share a worker, so the exchange may be loaded already. These runs load one of their own, and no other file gets it.
  vi.resetModules();
  vi.doMock('./signing.js', async (importOriginal) => {
    const real = await importOriginal<typeof Signing>();
    const digestOf: typeof real.digestOf = (typedData) => {
      const text = JSON.stringify(typedData);
      const digest = digests.get(text) ?? real.digestOf(typedData);
      digests.set(text, digest);
      return digest;
    };
    const signerOf: typeof real.signerOf = async (digest, signature) => {
      const known = madeBy.get(`${digest} ${signature}`);
      if (known !== undefined && workedOut.has(known)) return known;
      const signer = await real.signerOf(digest, signature);
      if (signer !== null) workedOut.add(signer);
      return signer;
    };
    return { ...real, digestOf, signerOf };
  });
  let kit: typeof Practice;
  let signing: typeof Signing;
  try {
    [kit, signing] = [await import('./practice.testkit.js'), await import('./signing.js')];
  } finally {
    vi.doUnmock('./signing.js');
    vi.resetModules();
  }

  /** For the test that is running now: its file goes when that test ends. */
  const world = (over: WorldOver = {}): Practice.World => {
    const dir = mkdtempSync(join(inMemory(), 'practice-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    return kit.world({ ...over, path: join(dir, 'accounts.sqlite') });
  };

  const sendTimes = async (w: Practice.World, who: Practice.Person, { intent, times }: SentTimes): Promise<VenueSubmitOutcome> => {
    const prepared = await w.venue.prepare(who.account, who.signer, intent);
    // What the wallet is shown is built here once more: the venue takes the signature only if it is what it prepared.
    const digest = signing.digestOf(signing.practiceTypedData(w.venue.venue.id, CHAIN_ID, prepared));
    const { address } = who.wallet;
    const signature = signatures.get(`${address} ${digest}`) ?? (await who.wallet.sign({ hash: digest }));
    signatures.set(`${address} ${digest}`, signature);
    madeBy.set(`${digest} ${signature}`, address.toLowerCase());
    const arrive = () => w.venue.submit(prepared, { digest: prepared.digest, signature, signedBy: address });
    for (let n = 1; n < times; n++) await arrive();
    return arrive();
  };
  const send = (w: Practice.World, who: Practice.Person, intent: VenueIntent) => sendTimes(w, who, { intent, times: 1 });
  return { ...kit, world, send, sendTimes };
}
