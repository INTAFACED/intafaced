import type { CampaignParticipant, ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { campaignParticipantSchema } from '@intafaced/contracts/identity';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

export interface ParticipantSource {
  read(userId: string): Promise<CampaignParticipant | null>;
}

export function createParticipantClient(
  baseUrl: string,
  internalSecret: string,
  s2s?: { signer: ServiceSigner; mode: ServiceAuthMode },
): ParticipantSource {
  const url = baseUrl.replace(/\/$/, '');
  const sign = serviceCallSigner({ service: 'svc-campaigns', audience: 'svc-identity', legacySecret: internalSecret, s2s });
  return {
    async read(userId: string): Promise<CampaignParticipant | null> {
      const target = `${url}/internal/campaign-participant/${encodeURIComponent(userId)}`;
      let response: Response;
      try {
        response = await fetch(target, {
          method: 'GET',
          headers: {
            'content-type': 'application/json',
            ...sign('', { method: 'GET', url: new URL(target), contentType: 'application/json' }),
          },
          signal: AbortSignal.timeout(5_000),
        });
      } catch {
        return null;
      }
      if (!response.ok) return null;
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return null;
      }
      const parsed = campaignParticipantSchema.safeParse(body);
      // External: Postgres returns uuids lowercase; the principal's id may carry another case.
      if (!parsed.success || parsed.data.userId.toLowerCase() !== userId.toLowerCase()) return null;
      return parsed.data;
    },
  };
}
