import { BlockList, isIP } from 'node:net';

export interface EdgeTrustProxy {
  readonly enabled: boolean;
  readonly entries: readonly string[];
  readonly fastifyTrustProxy: false | ((address: string, hop: number) => boolean);
  isTrustedPeer(remoteAddress: string | null | undefined): boolean;
}

const DISABLED: EdgeTrustProxy = {
  enabled: false,
  entries: [],
  fastifyTrustProxy: false,
  isTrustedPeer: () => false,
};

function addEntry(blockList: BlockList, entry: string): boolean {
  if (!entry) return false;
  if (entry.includes('/')) {
    const parts = entry.split('/');
    if (parts.length !== 2) return false;
    const [addr, prefixRaw] = parts;
    if (!addr || !prefixRaw || !/^\d+$/.test(prefixRaw)) return false;
    const prefix = Number(prefixRaw);
    const v = isIP(addr);
    if (v === 4) {
      if (prefix < 1 || prefix > 32) return false;
      blockList.addSubnet(addr, prefix, 'ipv4');
      return true;
    }
    if (v === 6) {
      if (prefix < 1 || prefix > 128) return false;
      blockList.addSubnet(addr, prefix, 'ipv6');
      return true;
    }
    return false;
  }
  const v = isIP(entry);
  if (v === 4) {
    blockList.addAddress(entry, 'ipv4');
    return true;
  }
  if (v === 6) {
    const lower = entry.toLowerCase();
    if (lower.startsWith('::ffff:')) {
      const v4 = entry.slice(7);
      if (isIP(v4) === 4) {
        blockList.addAddress(v4, 'ipv4');
        return true;
      }
    }
    blockList.addAddress(entry, 'ipv6');
    return true;
  }
  return false;
}

export function parseEdgeTrustProxy(raw: string | undefined): EdgeTrustProxy {
  if (raw === undefined) return DISABLED;
  const trimmed = raw.trim();
  if (trimmed === '') return DISABLED;

  const entries = trimmed.split(',').map((part) => part.trim());
  const blockList = new BlockList();
  for (const entry of entries) {
    if (!addEntry(blockList, entry)) {
      throw new Error(
        `Invalid EDGE_TRUST_PROXY entry "${entry}": expected comma-separated IPv4/IPv6 addresses or CIDRs (no "true" or hop count)`,
      );
    }
  }

  const isTrustedPeer = (remoteAddress: string | null | undefined): boolean => {
    if (!remoteAddress) return false;
    const candidate = remoteAddress.trim();
    const v = isIP(candidate);
    if (v === 4) return blockList.check(candidate, 'ipv4');
    if (v === 6) return blockList.check(candidate, 'ipv6');
    return false;
  };

  return {
    enabled: true,
    entries,
    fastifyTrustProxy: (address: string) => isTrustedPeer(address),
    isTrustedPeer,
  };
}

export function edgeTrustProxyValid(raw: string | undefined): boolean {
  try {
    parseEdgeTrustProxy(raw);
    return true;
  } catch {
    return false;
  }
}

let cachedRaw: string | undefined;
let cachedPolicy: EdgeTrustProxy = DISABLED;

export function isTrustedProxyPeerFromEnv(raw: string | undefined, remoteAddress: string | null | undefined): boolean {
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    try {
      cachedPolicy = parseEdgeTrustProxy(raw);
    } catch {
      cachedPolicy = DISABLED;
    }
  }
  return cachedPolicy.isTrustedPeer(remoteAddress);
}
