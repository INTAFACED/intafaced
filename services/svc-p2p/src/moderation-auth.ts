import type { Principal } from '@intafaced/auth';
import { P2pError, isNaturalPersonId } from './p2p-service.js';

export function parseModeratorUserIds(raw: string | undefined | null): readonly string[] {
  if (raw == null || raw.trim() === '') return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(/[\s,]+/)) {
    if (part === '') continue;
    const id = part.toLowerCase();
    if (!isNaturalPersonId(id)) {
      throw new Error(
        `P2P_MODERATOR_USER_IDS entry "${part}" is not a lowercase canonical UUID — refusing to start with a broken moderator allowlist`,
      );
    }
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function isModerationConfigured(moderatorUserIds: readonly string[]): boolean {
  return moderatorUserIds.length > 0;
}

export function isModerator(principal: Pick<Principal, 'userId' | 'scopes' | 'kid'>, moderatorUserIds: readonly string[]): boolean {
  if (principal.kid) return false;
  if (principal.scopes.includes('admin:compliance')) return true;
  if (!isNaturalPersonId(principal.userId)) return false;
  return moderatorUserIds.includes(principal.userId.toLowerCase());
}

export function assertModerator(principal: Pick<Principal, 'userId' | 'scopes' | 'kid'>, moderatorUserIds: readonly string[]): void {
  if (isModerator(principal, moderatorUserIds)) return;

  if (principal.kid) {
    throw new P2pError(
      'A human moderator using an interactive session must rule on a P2P dispute; API keys cannot adjudicate escrow.',
      'p2p.not_a_moderator',
    );
  }

  if (!isModerationConfigured(moderatorUserIds)) {
    throw new P2pError(
      'P2P moderation is not configured — set P2P_MODERATOR_USER_IDS to the natural-person ids of human moderators (admin:compliance remains valid when a principal holds it). Escrow stays held; no automatic ruling.',
      'p2p.moderation_unreachable',
    );
  }

  throw new P2pError(
    'Moderator authority required — your session is not on P2P_MODERATOR_USER_IDS and does not hold admin:compliance',
    'p2p.not_a_moderator',
  );
}
