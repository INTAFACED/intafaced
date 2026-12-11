import type { Hex } from 'viem';

export interface ChainIdentity {
  readonly chainId: number;
  readonly genesisHash: Hex;
}

export function fromAnotherChain(stored: string | null | undefined, current: ChainIdentity): boolean {
  return stored != null && stored.toLowerCase() !== current.genesisHash;
}

const CHAIN_IDENTITY_TTL_MS = 10_000;

export type ChainIdentityReader = (opts?: { fresh?: boolean }) => Promise<ChainIdentity>;

export function chainIdentityReader(
  chain: { readonly config: { readonly chainId: number }; genesisHash(): Promise<Hex> },
  ttlMs: number = CHAIN_IDENTITY_TTL_MS,
  now: () => number = Date.now,
): ChainIdentityReader {
  let held: { at: number; read: Promise<ChainIdentity> } | null = null;
  return (opts) => {
    const t = now();
    if (!opts?.fresh && held && t - held.at < ttlMs) return held.read;
    const read = chain
      .genesisHash()
      .then((genesisHash) => ({ chainId: chain.config.chainId, genesisHash: genesisHash.toLowerCase() as Hex }));
    const entry = { at: t, read };
    held = entry;
    read.catch(() => {
      if (held === entry) held = null;
    });
    return read;
  };
}
