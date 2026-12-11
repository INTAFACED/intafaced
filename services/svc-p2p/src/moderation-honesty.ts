import type { z } from 'zod';
import type { P2P_MODERATION } from '@intafaced/contracts/p2p-procedures';

const P2P_MODERATION_UNREACHABLE = 'p2p.moderation_unreachable' as const;
export const P2P_MODERATION_UNPROBED = 'p2p.moderation_unprobed' as const;

export type ModerationHonesty = z.infer<typeof P2P_MODERATION>;

function moderationHonesty(configured: boolean): ModerationHonesty {
  if (!configured) {
    return { status: 'absent', code: P2P_MODERATION_UNREACHABLE };
  }
  return { status: 'configured', code: P2P_MODERATION_UNPROBED };
}

export function moderationOnPublicDoor(configured: boolean): {
  moderationConfigured: boolean;
  moderation: ModerationHonesty;
} {
  return {
    moderationConfigured: configured,
    moderation: moderationHonesty(configured),
  };
}
