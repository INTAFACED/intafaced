import type { Principal } from '@intafaced/auth';
import {
  PAY_PAYMENT_AUTHORIZE,
  PAY_PAYMENT_CAPTURE,
  PAY_PAYMENT_CREATE,
  PAY_PAYMENT_GET,
  PAY_PAYMENT_HISTORY,
  PAY_PAYMENT_LIST,
  PAY_PAYMENT_REFUND,
} from '@intafaced/contracts/pay-payment-procedures';
import { TRPCError } from '@intafaced/contracts/trpc';
import { PayError } from './payment-service.js';

export type KeyEnv = 'live' | 'sandbox';

export const DEFAULT_SANDBOX_RAIL_ID = 'card-sandbox';

export function isSandboxRailId(railId: string): boolean {
  if (railId === DEFAULT_SANDBOX_RAIL_ID) return true;
  return railId.endsWith('-sandbox');
}

export function paymentModeFromRail(railAdapter: string | null | undefined): 'live' | 'sandbox' {
  if (!railAdapter || !railAdapter.trim()) {
    throw new PayError(
      'Payment rail is missing so mode cannot be disclosed. Refusing rather than reporting live. NOTHING WAS ATTEMPTED.',
      'pay.rail_mode_undisclosed',
    );
  }
  return isSandboxRailId(railAdapter) ? 'sandbox' : 'live';
}

export function assertSandboxKeyDoesNotLookLive(keyEnv: KeyEnv | undefined, railAdapter: string | null | undefined): void {
  if (keyEnv !== 'sandbox') return;
  if (paymentModeFromRail(railAdapter) === 'live') {
    throw new PayError(
      'A sandbox API key must not observe a live payment. Mint a live key for live rails. NOTHING WAS ATTEMPTED.',
      'pay.sandbox_looks_live',
    );
  }
}

export function refuseSandboxKey(keyEnv: string | undefined): void {
  if (keyEnv !== 'sandbox') return;
  throw new PayError(
    'A sandbox API key cannot read or change this merchant record: it is live, and has no sandbox mode. Use a live key. NOTHING WAS ATTEMPTED.',
    'pay.sandbox_key_refused',
  );
}

export function resolveMerchantRail(input: { keyEnv: KeyEnv | undefined; requestedRail: string; sandboxRailId?: string }): string {
  const sandboxRail = input.sandboxRailId ?? DEFAULT_SANDBOX_RAIL_ID;
  const env: KeyEnv = input.keyEnv === 'sandbox' ? 'sandbox' : 'live';

  if (!input.requestedRail || !input.requestedRail.trim()) {
    throw new PayError('railAdapter is required', 'pay.validation_failed');
  }
  const requested = input.requestedRail.trim();

  if (env === 'sandbox') {
    return sandboxRail;
  }

  if (isSandboxRailId(requested)) {
    throw new PayError(
      `Rail "${requested}" is a SANDBOX and a live API key may not use it. ` +
        `Mint a sandbox key (mode=sandbox) to exercise the sandbox rail, or name a live rail. ` +
        `NOTHING WAS ATTEMPTED.`,
      'pay.sandbox_rail_refused',
    );
  }

  return requested;
}

const SANDBOX_SCOPED_CALLS: ReadonlySet<string> = new Set(
  [
    PAY_PAYMENT_CREATE,
    PAY_PAYMENT_AUTHORIZE,
    PAY_PAYMENT_CAPTURE,
    PAY_PAYMENT_REFUND,
    PAY_PAYMENT_GET,
    PAY_PAYMENT_LIST,
    PAY_PAYMENT_HISTORY,
  ].map((record) => record.path),
);

export function fenceSandboxKeyCalls<C extends { principal: Principal | null }>(ctx: C, calls: readonly { path: string }[] | undefined): C {
  if (ctx.principal?.key_env !== 'sandbox') return ctx;
  if (calls && calls.length > 0 && calls.every((call) => SANDBOX_SCOPED_CALLS.has(call.path))) return ctx;
  const refusal = new PayError(
    'A sandbox API key can make only the payment calls, which keep sandbox and live apart. Use a live key. NOTHING WAS ATTEMPTED.',
    'pay.sandbox_key_refused',
  );
  throw new TRPCError({ code: 'FORBIDDEN', message: `${refusal.code}: ${refusal.message}`, cause: refusal });
}
