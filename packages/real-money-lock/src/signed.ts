import { isHex, recoverMessageAddress } from 'viem';
import { RealMoneyRefusedError } from './refused.js';
import { parseRelease, type RealMoneyRelease } from './release.js';

/** The release as it lies on the server: the text both signed, and the two signatures a wallet's "sign message" gave. */
export interface SignedRelease {
  readonly text: string;
  readonly signatures: readonly string[];
}

/** The owner's setting: two public addresses, separated by a comma. Blank keeps the lock shut. */
export function foundersFromSetting(setting: string | null | undefined): readonly [string, string] {
  const text = (setting ?? '').trim();
  if (text === '') throw new RealMoneyRefusedError('founders_unset');
  const [one, other, ...more] = text.split(',').map((part) => part.trim().toLowerCase());
  const address = /^0x[0-9a-f]{40}$/;
  if (!one || !other || more.length > 0 || !address.test(one) || !address.test(other) || one === other)
    throw new RealMoneyRefusedError('founders_invalid');
  return [one, other];
}

/** What stands in the release's file. Anything but exactly one text and its signatures is refused. */
export function parseSignedRelease(raw: string | null | undefined): SignedRelease {
  if (raw === null || raw === undefined || raw.trim() === '') throw new RealMoneyRefusedError('release_missing');
  let held: unknown;
  try {
    held = JSON.parse(raw);
  } catch {
    throw new RealMoneyRefusedError('release_unreadable', 'the file is not JSON');
  }
  const text: unknown = typeof held === 'object' && held !== null ? Reflect.get(held, 'text') : undefined;
  const signatures: unknown = typeof held === 'object' && held !== null ? Reflect.get(held, 'signatures') : undefined;
  if (typeof text !== 'string' || !Array.isArray(signatures))
    throw new RealMoneyRefusedError('release_unreadable', 'the file holds no text with signatures');
  return { text, signatures: signatures.map(String) };
}

/** Both founders signed exactly this text. A figure changed afterwards recovers a stranger, and is refused as one. */
export async function signedByBoth(signed: SignedRelease, founders: readonly [string, string]): Promise<RealMoneyRelease> {
  const release = parseRelease(signed.text);
  const given = signed.signatures.filter((signature) => signature.trim() !== '');
  if (given.length !== 2) throw new RealMoneyRefusedError('signature_missing', `it carries ${given.length}`);
  const signers: string[] = [];
  for (const signature of given) {
    const hex = signature.trim();
    let signer: string | null = null;
    try {
      if (isHex(hex) && hex.length === 132) signer = (await recoverMessageAddress({ message: signed.text, signature: hex })).toLowerCase();
    } catch {
      signer = null;
    }
    if (signer === null || !founders.includes(signer)) throw new RealMoneyRefusedError('signature_not_a_founders');
    signers.push(signer);
  }
  if (signers[0] === signers[1]) throw new RealMoneyRefusedError('signed_twice_by_one');
  return release;
}
