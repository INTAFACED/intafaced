import { accessSync, constants, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, vi } from 'vitest';
import type { VenueIntent, VenueSubmitOutcome } from '@intafaced/venue-contracts';
import type * as Practice from './practice.testkit.js';
import type * as Signing from './signing.js';

/** Where Linux keeps files in memory. Anywhere else the ordinary directory for temporary files does the same, only slower. */
function inMemory(): string {
  try {
    accessSync('/dev/shm', constants.W_OK);
    return '/dev/shm';
  } catch {
    return tmpdir();
  }
}

/**
 * The practice testkit for a random run: the same worlds and the same steps, without two waits that are not the exchange's own work.
 *
 * - **The disk.** The exchange writes a real file and opens that same file again after a restart, as in every other world. Only the disk under
 *   it is memory: a run waits for the disk some hundred times and cuts no power, so nothing it proves comes from that wait.
 * - **Who signed.** Working that out from a signature is about half of a run's time, and for one that a wallet of the test has just made over
 *   this very digest the answer is known: that wallet. So the first signature of each wallet, and every one that no wallet of the test made
 *   (another digest, one changed character), goes through the exchange's real check. The others get its answer.
 */
export async function practiceForRandomRuns() {
  /** The wallet behind each signature that the test made, by the digest and the signature together. */
  const madeBy = new Map<string, string>();
  /** The wallets the exchange has worked out for itself once. */
  const workedOut = new Set<string>();
  const nameOf = (digest: string, signature: string) => `${digest} ${signature}`;

  // The files of this package share a worker, so the exchange may be loaded already. These runs load one of their own, and no other file gets it.
  vi.resetModules();
  vi.doMock('./signing.js', async (importOriginal) => {
    const real = await importOriginal<typeof Signing>();
    const signerOf: typeof real.signerOf = async (digest, signature) => {
      const known = madeBy.get(nameOf(digest, signature));
      if (known !== undefined && workedOut.has(known)) return known;
      const signer = await real.signerOf(digest, signature);
      if (signer !== null) workedOut.add(signer);
      return signer;
    };
    return { ...real, signerOf };
  });
  let kit: typeof Practice;
  try {
    kit = await import('./practice.testkit.js');
  } finally {
    vi.doUnmock('./signing.js');
    vi.resetModules();
  }

  /** For the test that is running now: its file goes when that test ends. */
  const world = (): Practice.World => {
    const dir = mkdtempSync(join(inMemory(), 'practice-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    return kit.world({ path: join(dir, 'accounts.sqlite') });
  };
  const send = async (w: Practice.World, who: Practice.Person, intent: VenueIntent): Promise<VenueSubmitOutcome> => {
    const { prepared, signature } = await kit.signed(w, who, intent);
    madeBy.set(nameOf(prepared.digest, signature.signature), who.account.owner.toLowerCase());
    return w.venue.submit(prepared, signature);
  };
  return { ...kit, world, send };
}
