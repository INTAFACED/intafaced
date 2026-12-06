/**
 * KYC capability gates at the user-venue door (I-kyc-compliance-07): reads the person's live capabilities from
 * svc-identity's `kyc.gates.read` (`IDENTITY_KYC_GATES_READ`), per order that adds exposure, and keeps no copy.
 * Refuses when `trade_crypto` is `inactive` (switched off by compliance), when it is not `active`, or when the read
 * fails (fail closed). Cancels, reduce-only orders, withdrawals and grants stay open so funds are never stranded.
 */
import {
  KYC_CAPABILITIES,
  type KycCapability,
  type KycCapabilityState,
  type KycGatesOutput,
} from '@intafaced/contracts/identity-kyc-capabilities';
import { IDENTITY_KYC_GATES_READ } from '@intafaced/contracts/identity-kyc-procedures';
import { trpcRecordReply, trpcRecordRequest } from '@intafaced/contracts/procedure-trpc';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';

export interface KycGatesRead {
  /** The person's live capabilities now. Throws `KycGatesUnavailable` when identity can't say. */
  read(userId: string): Promise<KycGatesOutput>;
}

export class KycGatesUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KycGatesUnavailable';
  }
}

const READ_MS = 3_000;

export function createIdentityKycGatesRead(options: {
  readonly baseUrl: string;
  readonly internalSecret: string;
  readonly s2s?: { signer: ServiceSigner; mode: ServiceAuthMode };
  readonly fetchFn?: typeof globalThis.fetch;
}): KycGatesRead {
  const sign = serviceCallSigner({
    service: 'svc-trade',
    audience: IDENTITY_KYC_GATES_READ.service,
    legacySecret: options.internalSecret,
    s2s: options.s2s,
  });
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  return {
    async read(userId) {
      const sent = trpcRecordRequest(IDENTITY_KYC_GATES_READ, options.baseUrl, { userId });
      let response: Response;
      try {
        response = await fetchFn(sent.url, {
          method: sent.method,
          headers: sign('', { method: sent.method, url: new URL(sent.url), contentType: '' }),
          signal: AbortSignal.timeout(READ_MS),
        });
      } catch {
        throw new KycGatesUnavailable('identity did not answer the kyc.gates.read check');
      }
      if (!response.ok) {
        throw new KycGatesUnavailable(`identity refused the kyc.gates.read check (${response.status})`);
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new KycGatesUnavailable('identity answered kyc.gates.read with unreadable JSON');
      }
      const reply = trpcRecordReply(IDENTITY_KYC_GATES_READ, body);
      if (!reply) {
        throw new KycGatesUnavailable('identity answered kyc.gates.read off its published contract');
      }
      if (reply.userId.toLowerCase() !== userId.toLowerCase()) {
        throw new KycGatesUnavailable('identity answered kyc.gates.read for another person');
      }
      return reply;
    },
  };
}

/** For tests: every capability defaults to `active`, overridden per `(userId, capability)`. */
export class MemoryKycGatesRead implements KycGatesRead {
  private readonly overrides = new Map<string, KycCapabilityState>();
  mapped = true;
  down = false;

  setState(userId: string, capability: KycCapability, state: KycCapabilityState): void {
    this.overrides.set(`${userId.toLowerCase()}:${capability}`, state);
  }

  async read(userId: string): Promise<KycGatesOutput> {
    if (this.down) throw new KycGatesUnavailable('TEST: identity down');
    const id = userId.toLowerCase();
    return {
      userId: id,
      mapped: this.mapped,
      capabilities: KYC_CAPABILITIES.map((capability) => ({
        capability,
        state: this.overrides.get(`${id}:${capability}`) ?? (this.mapped ? 'active' : 'unrequested'),
        grantedAt: this.mapped ? 'basic' : null,
        reasonCode: null,
        reasonText: null,
        changedAt: null,
      })),
    };
  }
}
