import { z } from 'zod';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { DEFINITE_POST_REFUSAL_CODES } from '@intafaced/ledger-client';
import { LEDGER_OPERATOR_REVERSE, type OperatorReverseCall } from '@intafaced/ledger-client/operator-reverse';

export type ReverseOutcome =
  | { readonly kind: 'posted'; readonly txId: string }
  | { readonly kind: 'refused'; readonly code: string; readonly reversedBy: string | null }
  | { readonly kind: 'retry'; readonly code: string };

export interface ReversalLedger {
  reverse(call: OperatorReverseCall, expectedKey: string): Promise<ReverseOutcome>;
}

const DOOR_ANSWERS: Readonly<Partial<Record<string, 'refused' | 'retry'>>> = {
  'ledger.tx_not_found': 'refused',
  'ledger.reversal_already_reversed': 'refused',
  'ledger.reversal_final': 'refused',
  'ledger.frozen': 'retry',
};

export function refusalNeedsOnlySend(code: string): boolean {
  return DOOR_ANSWERS[code] === undefined && DEFINITE_POST_REFUSAL_CODES.has(code);
}

const LEDGER_REPLY_LOST = 'ledger.reply_lost' as const;
const LEDGER_REPLY_INVALID = 'ledger.reply_invalid' as const;

const TIMEOUT_MS = 15_000;
const REFUSAL_BODY = z.object({ code: z.string().optional(), reversedBy: z.string().optional() });
const TX_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function reverseOutcomeOf(
  call: OperatorReverseCall,
  expectedKey: string,
  answer: { readonly status: number; readonly body: unknown },
): ReverseOutcome {
  const { status, body } = answer;
  if (status >= 200 && status < 300) {
    const receipt = LEDGER_OPERATOR_REVERSE.output.safeParse(body);
    if (!receipt.success || receipt.data.idempotencyKey !== expectedKey || receipt.data.reverses !== call.originalTxId.toLowerCase())
      return { kind: 'retry', code: LEDGER_REPLY_INVALID };
    return { kind: 'posted', txId: receipt.data.txId };
  }
  const refusal = REFUSAL_BODY.safeParse(body);
  const code = refusal.success ? (refusal.data.code ?? null) : null;
  if (code !== null && (DOOR_ANSWERS[code] === 'refused' || refusalNeedsOnlySend(code))) {
    const named =
      refusal.success && refusal.data.reversedBy !== undefined && TX_ID.test(refusal.data.reversedBy) ? refusal.data.reversedBy : null;
    return { kind: 'refused', code, reversedBy: code === 'ledger.reversal_already_reversed' ? named : null };
  }
  return { kind: 'retry', code: code ?? `http.${status}` };
}

export function createReversalLedger(options: {
  ledgerUrl?: string;
  secret?: string;
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
  fetcher?: typeof fetch;
}): ReversalLedger | undefined {
  const credentialed = Boolean(options.secret && options.secret.length >= 32) || options.s2s?.mode === 'keypair';
  let base: string | null = null;
  try {
    const url = new URL(options.ledgerUrl ?? '');
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash)
      base = url.href.replace(/\/$/, '');
  } catch {}
  if (base === null || !credentialed) return undefined;
  const sign = serviceCallSigner({ service: 'svc-ops', audience: 'svc-ledger', legacySecret: options.secret ?? '', s2s: options.s2s });
  const target = `${base}${LEDGER_OPERATOR_REVERSE.path}`;
  return {
    async reverse(call, expectedKey) {
      const body = JSON.stringify(LEDGER_OPERATOR_REVERSE.input.parse(call));
      let status: number;
      let parsed: unknown = null;
      try {
        const response = await (options.fetcher ?? fetch)(target, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: {
            'content-type': 'application/json',
            ...sign(body, { method: 'POST', url: new URL(target), contentType: 'application/json' }),
          },
          body,
        });
        status = response.status;
        parsed = await response.json().catch(() => null);
      } catch {
        return { kind: 'retry', code: LEDGER_REPLY_LOST };
      }
      return reverseOutcomeOf(call, expectedKey, { status, body: parsed });
    },
  };
}
