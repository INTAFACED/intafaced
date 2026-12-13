import type { TokenPageData } from '@intafaced/contracts/protocol-tokens';

export function balanceOfCall(owner: string): string {
  return `0x70a08231${owner.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
}

export function readUnits(answer: string | null): bigint | null {
  if (answer === null || !/^0x[0-9a-fA-F]{1,64}$/.test(answer)) return null;
  return BigInt(answer);
}

export function deepestPair(pairs: TokenPageData['pairs']): TokenPageData['pairs'][number] | null {
  return pairs.reduce<TokenPageData['pairs'][number] | null>(
    (best, pair) => (best === null || BigInt(pair.reserve) > BigInt(best.reserve) ? pair : best),
    null,
  );
}
