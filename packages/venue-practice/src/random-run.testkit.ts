import { accessSync, constants, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import type { VenueIntent, VenueSubmitOutcome } from '@intafaced/venue-contracts';
import { remember } from './known-signatures.testkit.js';
import { signed, world, type Person, type World } from './practice.testkit.js';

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
 * The world of one random run, for the test that is running now. Its exchange writes a real file and opens that same file again after a
 * restart, as every other world does. Only the disk under it is memory: a run waits for the disk some hundred times and cuts no power, so
 * nothing it proves comes from that wait.
 */
export function randomRun(): World {
  const dir = mkdtempSync(join(inMemory(), 'practice-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return world({ path: join(dir, 'accounts.sqlite') });
}

/** Signs what the exchange prepared and sends it, as `send` of the practice testkit does, and keeps who signed it. */
export async function sendKnown(w: World, who: Person, intent: VenueIntent): Promise<VenueSubmitOutcome> {
  const { prepared, signature } = await signed(w, who, intent);
  remember(prepared.digest, signature.signature, who.account.owner);
  return w.venue.submit(prepared, signature);
}
