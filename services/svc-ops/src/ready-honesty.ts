import { z } from 'zod';
import { OPS_IDENTITY_UNWIRED, OPS_SUPPORT_UNWIRED } from './codes.js';

const OPS_IDENTITY_UNPROBED = 'ops.identity_unprobed' as const;
const OPS_SUPPORT_UNPROBED = 'ops.support_unprobed' as const;
const OPS_SOURCE_HARDCODED_ABSENT = 'hardcoded-absent' as const;

export type OpsHardcodedAbsentSource = typeof OPS_SOURCE_HARDCODED_ABSENT;

const identityHonestySchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('absent'), code: z.literal(OPS_IDENTITY_UNWIRED) }),
  z.object({ status: z.literal('configured'), code: z.literal(OPS_IDENTITY_UNPROBED) }),
]);

const supportHonestySchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('absent'), code: z.literal(OPS_SUPPORT_UNWIRED) }),
  z.object({ status: z.literal('configured'), code: z.literal(OPS_SUPPORT_UNPROBED) }),
]);

export type IdentityHonesty = z.infer<typeof identityHonestySchema>;
export type SupportHonesty = z.infer<typeof supportHonestySchema>;

function urlIsSet(url: string | undefined): boolean {
  return (url?.trim() ?? '').length > 0;
}

function identityUrlHonesty(url: string | undefined): IdentityHonesty {
  if (!urlIsSet(url)) return { status: 'absent', code: OPS_IDENTITY_UNWIRED };
  return { status: 'configured', code: OPS_IDENTITY_UNPROBED };
}

function supportUrlHonesty(url: string | undefined): SupportHonesty {
  if (!urlIsSet(url)) return { status: 'absent', code: OPS_SUPPORT_UNWIRED };
  return { status: 'configured', code: OPS_SUPPORT_UNPROBED };
}

export function opsReadyUrlHonesty(env: { IDENTITY_URL?: string; SUPPORT_URL?: string }): {
  identityUrlConfigured: boolean;
  supportUrlConfigured: boolean;
  identity: IdentityHonesty;
  support: SupportHonesty;
  identitySource: OpsHardcodedAbsentSource;
  supportSource: OpsHardcodedAbsentSource;
} {
  return {
    identityUrlConfigured: urlIsSet(env.IDENTITY_URL),
    supportUrlConfigured: urlIsSet(env.SUPPORT_URL),
    identity: identityUrlHonesty(env.IDENTITY_URL),
    support: supportUrlHonesty(env.SUPPORT_URL),
    identitySource: OPS_SOURCE_HARDCODED_ABSENT,
    supportSource: OPS_SOURCE_HARDCODED_ABSENT,
  };
}
