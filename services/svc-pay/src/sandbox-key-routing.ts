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

/**
 * pay.public-api step 4 — sandbox keys (ADR 2026-08-07 §2.5).
 *
 * Sandbox is a rail posture, not a second deployment. A sandbox principal
 * routes to the sandbox rail; a live principal may not name one.
 * The same key stamps an immutable sandbox flag on the payment.
 * `sandbox-ledger-guard.ts` then refuses that flag on any live account.
 * `assertRailMayMoveValue` remains the second gate for value-leaving
 * capabilities — this helper is the REST translation that picks the rail
 * before PayService runs.
 *
 * No invent rates. No live acquirer. No parallel sandbox stack.
 */

export type KeyEnv = 'live' | 'sandbox';

/** Known sandbox rail id used by the card sandbox adapter. */
export const DEFAULT_SANDBOX_RAIL_ID = 'card-sandbox';

/**
 * Heuristic for "this rail id is a sandbox simulation".
 *
 * Prefer exact id match; also catch the `*-sandbox` naming convention used
 * by fixtures. Live adapters must never use that suffix.
 */
export function isSandboxRailId(railId: string): boolean {
  if (railId === DEFAULT_SANDBOX_RAIL_ID) return true;
  return railId.endsWith('-sandbox');
}

/**
 * Disclose sandbox vs live from the rail id. Missing rail is NOT live —
 * that default is how a sandbox payment looks live on the wire.
 */
export function paymentModeFromRail(railAdapter: string | null | undefined): 'live' | 'sandbox' {
  if (!railAdapter || !railAdapter.trim()) {
    throw new PayError(
      'Payment rail is missing so mode cannot be disclosed. Refusing rather than reporting live. NOTHING WAS ATTEMPTED.',
      'pay.rail_mode_undisclosed',
    );
  }
  return isSandboxRailId(railAdapter) ? 'sandbox' : 'live';
}

/**
 * Sandbox keys must not observe live payments. Apply on GET / mutate / create
 * responses. List filters instead of throwing the whole page.
 */
export function assertSandboxKeyDoesNotLookLive(keyEnv: KeyEnv | undefined, railAdapter: string | null | undefined): void {
  if (keyEnv !== 'sandbox') return;
  if (paymentModeFromRail(railAdapter) === 'live') {
    throw new PayError(
      'A sandbox API key must not observe a live payment. Mint a live key for live rails. NOTHING WAS ATTEMPTED.',
      'pay.sandbox_looks_live',
    );
  }
}

/**
 * The sandbox fence on a merchant record that has no sandbox mode: balances, payment links, webhook endpoints and
 * deliveries, PayFac grants. The edge serves a sandbox key on the pay door's sandbox host, so svc-pay is the one place
 * that keeps it off live records. A session or a live key passes; a sandbox key is refused before anything is read.
 */
export function refuseSandboxKey(keyEnv: string | undefined): void {
  if (keyEnv !== 'sandbox') return;
  throw new PayError(
    'A sandbox API key cannot read or change this merchant record: it is live, and has no sandbox mode. Use a live key. NOTHING WAS ATTEMPTED.',
    'pay.sandbox_key_refused',
  );
}

/**
 * Resolve which rail a merchant REST createPayment may use, given the
 * principal's key environment and the rail the body named.
 *
 * - `sandbox` key → always the sandbox rail (body cannot escalate to live).
 * - `live` key (or missing key_env — treated as live) → body rail, but
 *   sandbox rails are refused. Absence is never upgraded to sandbox.
 */
export function resolveMerchantRail(input: { keyEnv: KeyEnv | undefined; requestedRail: string; sandboxRailId?: string }): string {
  const sandboxRail = input.sandboxRailId ?? DEFAULT_SANDBOX_RAIL_ID;
  const env: KeyEnv = input.keyEnv === 'sandbox' ? 'sandbox' : 'live';

  if (!input.requestedRail || !input.requestedRail.trim()) {
    throw new PayError('railAdapter is required', 'pay.validation_failed');
  }
  const requested = input.requestedRail.trim();

  if (env === 'sandbox') {
    // Sandbox key: force the sandbox rail. Caller may name it or something
    // else; they do not get a live rail under a sandbox credential.
    return sandboxRail;
  }

  // Live key (or session without key_env): may not use a sandbox rail.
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

/** The tRPC calls that scope their record by the key's mode, so a sandbox key may make them: the payment calls, as on REST. */
export const SANDBOX_SCOPED_CALLS: ReadonlySet<string> = new Set(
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

/**
 * The sandbox fence on svc-pay's tRPC door, applied once where each request's context is made: a request from a sandbox
 * key that names any call outside `SANDBOX_SCOPED_CALLS` is refused whole, before any call runs. A new call is fenced
 * unless it is added to that set, and a call is added only once it scopes its record by mode.
 */
export function fenceSandboxKeyCalls<C extends { principal: Principal | null }>(ctx: C, calls: readonly { path: string }[] | undefined): C {
  if (ctx.principal?.key_env !== 'sandbox') return ctx;
  if (calls && calls.length > 0 && calls.every((call) => SANDBOX_SCOPED_CALLS.has(call.path))) return ctx;
  const refusal = new PayError(
    'A sandbox API key can make only the payment calls, which keep sandbox and live apart. Use a live key. NOTHING WAS ATTEMPTED.',
    'pay.sandbox_key_refused',
  );
  throw new TRPCError({ code: 'FORBIDDEN', message: `${refusal.code}: ${refusal.message}`, cause: refusal });
}
