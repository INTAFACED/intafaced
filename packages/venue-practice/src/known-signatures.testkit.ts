import type { Hex } from 'viem';

/** Who made each signature of the test's own wallets, by the digest and the signature together. */
const madeBy = new Map<string, string>();
/** The wallets whose signature the exchange has worked out for itself once. */
const workedOut = new Set<string>();
const nameOf = (digest: string, signature: string) => `${digest} ${signature}`;

export function remember(digest: string, signature: string, address: string): void {
  madeBy.set(nameOf(digest, signature), address.toLowerCase());
}

/**
 * The exchange's own check of who signed, for a random run. Working that out from a signature is most of such a run's time, and for one that
 * a wallet of the test has just made over this very digest the answer is known: that wallet. So the first signature of each wallet, and every
 * one that no wallet of the test made (another digest, one changed character), goes through the real check; the others get its answer.
 */
export function withKnownSignatures<T extends { readonly signerOf: (digest: Hex, signature: string) => Promise<string | null> }>(
  real: T,
): T {
  const signerOf = async (digest: Hex, signature: string): Promise<string | null> => {
    const known = madeBy.get(nameOf(digest, signature));
    if (known !== undefined && workedOut.has(known)) return known;
    const signer = await real.signerOf(digest, signature);
    if (signer !== null) workedOut.add(signer);
    return signer;
  };
  return { ...real, signerOf };
}
