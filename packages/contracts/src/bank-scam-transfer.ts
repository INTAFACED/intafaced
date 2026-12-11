import { z } from 'zod';
import { serviceCallSigner, type ServiceCallSignerOptions } from './service-auth-http.js';
import type { ServiceName } from './service-keys.js';
import { bankTransferIdSchema } from './bank-transfer-id.js';

export const BANK_SCAM_TRANSFER_PROCEDURE = 'safety.transferSent' as const;

export const BANK_SCAM_TRANSFER_CALLERS: readonly ServiceName[] = ['svc-support'];

export { bankTransferIdSchema };

export const bankScamTransferInputSchema = z
  .object({
    userId: z.string().min(1).max(128),
    transferId: bankTransferIdSchema,
  })
  .strict();
export type BankScamTransferInput = z.infer<typeof bankScamTransferInputSchema>;

export const bankScamTransferSchema = z.object({ sent: z.boolean() }).strict();
export type BankScamTransfer = z.infer<typeof bankScamTransferSchema>;

export type BankScamTransferResult = { state: 'answered'; sent: boolean } | { state: 'unavailable' };

export interface BankScamTransferPort {
  check(input: BankScamTransferInput): Promise<BankScamTransferResult>;
}

const UNAVAILABLE: BankScamTransferResult = { state: 'unavailable' };

export function createBankScamTransferClient(options: {
  bankUrl?: string;
  secret?: string;
  s2s?: ServiceCallSignerOptions['s2s'];
  fetcher?: typeof fetch;
  timeoutMs?: number;
}): BankScamTransferPort {
  let endpoint: string | null = null;
  try {
    const url = new URL(options.bankUrl ?? '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    endpoint = `${url.href.replace(/\/$/, '')}/trpc/${BANK_SCAM_TRANSFER_PROCEDURE}`;
  } catch {
  }
  return {
    async check(raw) {
      if (endpoint === null || !options.secret || options.secret.length < 32) return UNAVAILABLE;
      const parsed = bankScamTransferInputSchema.safeParse(raw);
      if (!parsed.success) return UNAVAILABLE;
      const body = JSON.stringify(parsed.data);
      const sign = serviceCallSigner({ service: 'svc-support', audience: 'svc-bank', legacySecret: options.secret, s2s: options.s2s });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 3000);
      try {
        const response = await (options.fetcher ?? fetch)(endpoint, {
          method: 'POST',
          redirect: 'error',
          signal: controller.signal,
          headers: {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            ...sign(body, { method: 'POST', url: new URL(endpoint), contentType: 'application/json' }),
          },
          body,
        });
        if (!response.ok) return UNAVAILABLE;
        const envelope: unknown = await response.json();
        if (!envelope || typeof envelope !== 'object' || !('result' in envelope)) return UNAVAILABLE;
        const answer = bankScamTransferSchema.safeParse((envelope as { result?: { data?: unknown } }).result?.data);
        return answer.success ? { state: 'answered', sent: answer.data.sent } : UNAVAILABLE;
      } catch {
        return UNAVAILABLE;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
