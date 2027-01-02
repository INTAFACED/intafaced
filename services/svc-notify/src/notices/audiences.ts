import { z } from 'zod';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { NOTICE_AUDIENCES } from '@intafaced/contracts/notify-call-schemas';

export type NoticeAudience = (typeof NOTICE_AUDIENCES)[number];
export type MemberAudience = Exclude<NoticeAudience, 'everyone'>;

export function isNoticeAudience(value: string): value is NoticeAudience {
  return (NOTICE_AUDIENCES as readonly string[]).includes(value);
}

export interface AudienceMembership {
  audiencesOf(userId: string): Promise<ReadonlySet<MemberAudience>>;
}

export class AudienceUnavailableError extends Error {
  readonly code = 'notify.notice_audience_unavailable';
  constructor(why: string) {
    super(`Notice audience membership could not be read: ${why}`);
    this.name = 'AudienceUnavailableError';
  }
}

const reputationBody = z.object({ merchant: z.boolean().nullable() });

function createP2pMerchantMembership(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
): AudienceMembership {
  const base = baseUrl.replace(/\/+$/, '');
  const sign = serviceCallSigner({ service: 'svc-notify', audience: 'svc-p2p', legacySecret: internalSecret, s2s });
  return {
    async audiencesOf(userId) {
      const target = `${base}/internal/reputation/${encodeURIComponent(userId)}`;
      let response: Response;
      try {
        response = await fetchFn(target, {
          method: 'GET',
          redirect: 'error',
          headers: sign('', { method: 'GET', url: new URL(target), contentType: '' }),
          signal: AbortSignal.timeout(3_000),
        });
      } catch {
        throw new AudienceUnavailableError('p2p did not answer');
      }
      if (!response.ok) throw new AudienceUnavailableError(`p2p refused (${response.status})`);
      const body = reputationBody.safeParse(await response.json().catch(() => null));
      if (!body.success) throw new AudienceUnavailableError('p2p answered out of shape');
      return new Set<MemberAudience>(body.data.merchant === true ? ['p2p-merchants'] : []);
    },
  };
}

export function audienceMembershipFromEnv(
  env: { P2P_URL?: string | undefined; INTERNAL_SERVICE_SECRET?: string | undefined },
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): AudienceMembership | null {
  const url = env.P2P_URL?.trim() ?? '';
  const secret = env.INTERNAL_SERVICE_SECRET?.trim() ?? '';
  if (!url || secret.length < 32) return null;
  return createP2pMerchantMembership(url, secret, s2s);
}
export { NOTICE_AUDIENCES };
