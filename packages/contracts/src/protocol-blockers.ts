import { z } from 'zod';

type Named = { name: string; note: string; cashless: boolean };
export const KNOWN_NETWORKS: Readonly<Record<number, Named>> = {
  84532: { name: 'Base Sepolia', note: 'Beta money with no cash value.', cashless: true },
  31337: { name: 'Local chain', note: 'Used for automated checks only.', cashless: true },
};
const NAMED_NETWORKS: Readonly<Record<number, Named>> = {
  421614: { name: 'Arbitrum Sepolia', note: 'Beta money with no cash value.', cashless: true },
};
export function networkLabel(chainId: number | null | undefined): Named & { known: boolean } {
  if (chainId === null || chainId === undefined)
    return { name: 'No chain reported', note: 'Not confirmed as INTACHAIN.', cashless: false, known: false };
  const known = Object.hasOwn(KNOWN_NETWORKS, chainId)
    ? KNOWN_NETWORKS[chainId]
    : Object.hasOwn(NAMED_NETWORKS, chainId)
      ? NAMED_NETWORKS[chainId]
      : undefined;
  return known
    ? { ...known, known: true }
    : { name: 'Unrecognised network', note: 'Not confirmed as INTACHAIN.', cashless: false, known: false };
}
export const PROTOCOL_CHAIN_UNPROBED = 'protocol.chain_unprobed' as const;
export const protocolHealthHonestySchema = z.object({
  ok: z.literal(true),
  service: z.literal('svc-protocol'),
  relayEnabled: z.boolean(),
  factoryConfigured: z.boolean(),
  venueVaultConfigured: z.boolean().optional(),
  chain: z.object({
    status: z.literal('unprobed'),
    code: z.literal(PROTOCOL_CHAIN_UNPROBED),
    observedChainId: z.null(),
  }),
});
export type ProtocolHealthHonesty = z.infer<typeof protocolHealthHonestySchema>;

export const isServiceNotConnected = (code: string | undefined): boolean => code === 'edge.upstream_unwired';

export const BLOCKER_CODES = [
  'p1_go',
  'no_chain_service',
  'no_bridge_service',
  'source_down',
  'source_no_reply',
  'source_checking',
  'source_not_connected',
  'chain_unreachable',
  'chain_mismatch',
  'suite_missing',
  'amm_unwired',
  'relay_disabled',
  'venue_not_live',
  'finality_unset',
  'indexer_halted',
  'behind_unknown',
  'no_execution_path',
  'not_audited',
  'network_label',
  'policy_gap',
] as const;
export type BlockerCode = (typeof BLOCKER_CODES)[number];

export interface Blocker {
  code: BlockerCode;
  key: `blk_${BlockerCode}`;
  params: Record<string, string>;
}

export const protocolPredictedAccountSchema = z.object({
  address: z.string(),
  chainId: z.number(),
  factory: z.string(),
  implementation: z.string(),
  deployed: z.boolean(),
});
