import type { EdgeContextOptions } from '@intafaced/contracts';
import { isProductionPosture } from '@intafaced/config';

type EdgeTrust = Pick<EdgeContextOptions, 'edgePublicKey' | 'principalLimits' | 'allowLegacyHmac'>;

const wholeSeconds = (raw: string | undefined): number | undefined => {
  const trimmed = raw?.trim() ?? '';
  return /^[1-9][0-9]*$/.test(trimmed) ? Number.parseInt(trimmed, 10) : undefined;
};

export function edgeTrustFromProcessEnv(env: Record<string, string | undefined>): EdgeTrust {
  const edgePublicKey = env.EDGE_PRINCIPAL_PUBLIC_KEY?.trim();
  if (!edgePublicKey) return {};
  const maxLifetimeSeconds = wholeSeconds(env.EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS);
  const clockSkewSeconds = wholeSeconds(env.EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS);
  return {
    edgePublicKey,
    ...(maxLifetimeSeconds !== undefined && clockSkewSeconds !== undefined
      ? { principalLimits: { maxLifetimeSeconds, clockSkewSeconds } }
      : {}),
    ...(isProductionPosture(env) ? { allowLegacyHmac: false } : {}),
  };
}
