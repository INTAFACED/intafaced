import { p2pCancelReasonAllowed, type P2pCancelReason, type P2pCancelledBy } from '@intafaced/contracts/p2p-cancel';

const CODE_MARKER = 'reason:';

export function codedCancelReason(side: 'buyer' | 'seller', code: P2pCancelReason): string {
  return `${side}.${CODE_MARKER}${code}`;
}

export function isCodedCancelText(text: string): boolean {
  return text.trimStart().startsWith(CODE_MARKER);
}

export function resolvedByOf(reason: string | null): P2pCancelledBy {
  if (!reason) return 'seller';
  if (reason.startsWith('moderator:')) return 'moderator';
  if (reason.startsWith('timeout.')) return 'timeout';
  if (reason.startsWith('buyer')) return 'buyer';
  return 'seller';
}

export function cancelReasonOf(trade: {
  status: string;
  resolution: string | null;
  resolutionReason: string | null;
}): { by: P2pCancelledBy; code: P2pCancelReason | null } | null {
  if (trade.status !== 'cancelled' || trade.resolution === 'voided') return null;
  const by = resolvedByOf(trade.resolutionReason);
  const marker = `${by}.${CODE_MARKER}`;
  const reason = trade.resolutionReason ?? '';
  const code = (by === 'buyer' || by === 'seller') && reason.startsWith(marker) ? reason.slice(marker.length) : null;
  return { by, code: code !== null && p2pCancelReasonAllowed(by as 'buyer' | 'seller', code) ? code : null };
}
