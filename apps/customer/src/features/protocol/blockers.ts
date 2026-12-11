import {
  blockersFor,
  chainReasonWords,
  INTACHAIN_P1_GO,
  isServiceNotConnected,
  KNOWN_NETWORKS,
  networkLabel,
  plainReason,
  PROTOCOL_ACTIONS,
  standingBlockers,
  type Blocker,
  type BlockerCode,
  type BlockerSource as Source,
  type ProtocolAction,
  type ProtocolSnapshot,
} from '@intafaced/contracts/protocol-blockers';

export {
  blockersFor,
  chainReasonWords,
  INTACHAIN_P1_GO,
  isServiceNotConnected,
  KNOWN_NETWORKS,
  networkLabel,
  plainReason,
  PROTOCOL_ACTIONS,
};
export type { Blocker, BlockerCode, ProtocolAction, ProtocolSnapshot, Source };

export type Slug = 'chain' | 'dex' | 'protocol';
export interface SubTab {
  id: string;
  actions: readonly ProtocolAction[];
}
export const SUBNAV: Record<Slug, readonly SubTab[]> = {
  chain: [
    { id: 'status', actions: [] },
    { id: 'blocks', actions: [] },
    { id: 'validators', actions: ['stake', 'unstake'] },
    { id: 'audit', actions: [] },
  ],
  dex: [
    { id: 'swap', actions: ['swap'] },
    { id: 'pools', actions: ['createPool'] },
    { id: 'positions', actions: ['addLiquidity', 'removeLiquidity'] },
    { id: 'venue', actions: [] },
    { id: 'lend', actions: [] },
  ],
  protocol: [
    { id: 'overview', actions: ['smartAccount', 'sessionKey'] },
    { id: 'contracts', actions: ['launchToken'] },
    { id: 'audit', actions: [] },
    { id: 'rails', actions: ['bridge'] },
  ],
};
export function tabFromSubPath(slug: Slug, subPath: string | undefined): string {
  const parts = (subPath ?? '').split('/').filter(Boolean);
  const first = parts[0] === slug ? parts[1] : parts[0];
  return SUBNAV[slug].find((tab) => tab.id === first)?.id ?? SUBNAV[slug][0]!.id;
}

export function roomStandingBlockers(slug: Slug): BlockerCode[] {
  const codes = SUBNAV[slug].flatMap((tab) => tab.actions.flatMap((action) => standingBlockers(action).map((found) => found.code)));
  return [...new Set(codes)];
}
