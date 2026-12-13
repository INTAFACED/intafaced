import type { EmailProof, ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { emailProofSchema } from '@intafaced/contracts/identity';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { TradeError } from './types.js';

const READ_TIMEOUT_MS = 5_000;

export interface EmailProofSource {
  get(userId: string): Promise<EmailProof['emailProof']>;
}

export function createEmailProofClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): EmailProofSource {
  const url = baseUrl.replace(/\/$/, '');
  const sign = serviceCallSigner({ service: 'svc-trade', audience: 'svc-identity', legacySecret: internalSecret, s2s });
  const authHeaders = (target: string) => sign('', { method: 'GET', url: new URL(target), contentType: 'application/json' });

  return {
    async get(userId: string) {
      let response: Response;
      try {
        const target = `${url}/internal/email-proof/${encodeURIComponent(userId)}`;
        response = await fetch(target, {
          method: 'GET',
          headers: { 'content-type': 'application/json', ...authHeaders(target) },
          signal: AbortSignal.timeout(READ_TIMEOUT_MS),
        });
      } catch (err) {
        throw new TradeError(`email proof unavailable: ${(err as Error).message}`, 'trade.identity_unavailable');
      }
      if (!response.ok) {
        throw new TradeError(`email proof unavailable (${response.status})`, 'trade.identity_unavailable');
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new TradeError('email proof answer was not JSON', 'trade.identity_unavailable');
      }
      const parsed = emailProofSchema.safeParse(body);
      if (!parsed.success) {
        throw new TradeError('email proof answer did not match the published contract', 'trade.identity_unavailable');
      }
      if (parsed.data.userId.toLowerCase() !== userId.toLowerCase()) {
        throw new TradeError('email proof answer named another user', 'trade.identity_unavailable');
      }
      return parsed.data.emailProof;
    },
  };
}

export async function assertEmailProved(source: EmailProofSource | undefined, userId: string): Promise<void> {
  if (!source) throw new TradeError('email proof source is not wired', 'trade.identity_unavailable');
  if ((await source.get(userId)) !== 'accepted') {
    throw new TradeError('prove your email before placing an order', 'trade.email_proof_required');
  }
}
