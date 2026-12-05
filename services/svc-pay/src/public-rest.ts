import { createHash } from 'node:crypto';
import { credentialAuthority, restPaymentCreationId } from './payment-authority.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import swagger from '@fastify/swagger';
import { requireScope, type Principal, type Scope } from '@intafaced/auth';
import type { EdgeContextOptions, EdgeRequest } from '@intafaced/contracts';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { assertMerchantAreaAccess, refuseAsMissing, type MerchantAreaFence } from './merchant-ownership.js';
import { allowMerchantRead } from './merchant-read-access.js';
import { projectPricingSnapshot } from './team-read-projection.js';
import { maskRailRef, seesClearRailRef } from './merchant-ops/payment-views.js';
import type { MerchantTeamRead } from './merchant-team-read.js';
import { areaForSurface, isPayfacPermissionPort, resolveActorMerchantId, type PayfacPermissionPort } from './payfac-permissions.js';
import { PERMISSION_AREAS, SubMerchantError, refuseSubMerchantWithoutConsent, type PermissionArea } from './submerchants.js';
import { type MerchantWebhookService, type WebhookDeliveryStatus } from './merchant-webhooks.js';
import { PayError, type PayService, type PaymentStatus } from './payment-service.js';
import { SandboxRailRefusal } from './rails/posture.js';
import { PayGuardRefusal } from './seams/guards.js';
import { fingerprintRequest, MemoryRestIdempotencyStore, type RestIdempotencyStore } from './rest-idempotency.js';
import { assertSandboxKeyDoesNotLookLive, paymentModeFromRail, refuseSandboxKey, resolveMerchantRail } from './sandbox-key-routing.js';

/**
 * `pay.public-api` — the merchant REST surface.
 *
 * Law: docs/adr/2026-08-07-pay-public-api-law.md. Every decision below is that
 * ADR's, not this file's; where the two disagree the ADR wins.
 *
 * STEP 1 — reads:
 *   GET /api/pay/v1/payments/:id          scope pay:read
 *   GET /api/pay/v1/payments              scope pay:read   ?merchantId= &status= &limit=
 *   GET /api/pay/v1/balances              scope pay:read   ?merchantId= &assetId=
 *   GET /api/pay/v1/openapi.json          public — the spec
 *
 * STEP 2 — mutations, every POST requires `Idempotency-Key` (ADR §2.2):
 *   POST /api/pay/v1/payments                    scope pay:write
 *   POST /api/pay/v1/payments/:id/authorize      scope pay:write
 *   POST /api/pay/v1/payments/:id/capture        scope pay:write
 *   POST /api/pay/v1/payments/:id/refund         scope pay:refund
 *
 * Payment links (built tRPC rooms — translation only):
 *   POST   /api/pay/v1/payment-links             scope pay:write  + Idempotency-Key
 *   GET    /api/pay/v1/payment-links             scope pay:read   ?merchantId= &limit=
 *   GET    /api/pay/v1/payment-links/:id         scope pay:read   ?merchantId=
 *   DELETE /api/pay/v1/payment-links/:id         scope pay:write  ?merchantId=
 *
 * ── A TRANSLATION, NOT A SECOND IMPLEMENTATION ───────────────────────────
 *
 * The ADR's rule: "any behaviour that differs between REST and tRPC is a defect
 * in the REST layer". So these routes call the same `PayService` methods the
 * tRPC router calls, gate on the same `assertMerchantAreaAccess`, and render
 * amounts through the same `formatAmount`. Nothing here recomputes anything.
 *
 * ── AUTH IS THE MOUNT BOUNDARY, UNCHANGED ────────────────────────────────
 *
 * ADR §2.1: merchants authenticate with `ifc_…` API keys, svc-edge exchanges
 * them at identity, and this service receives a SIGNED PRINCIPAL. It never sees
 * a raw key and there is no second auth path here.
 *
 * ── MONEY ON THE WIRE ────────────────────────────────────────────────────
 *
 * ADR §2.3: decimal strings with an explicit asset. Never minor units, never a
 * number.
 *
 * ── WHAT THIS IS NOT ─────────────────────────────────────────────────────
 *
 * STEP 3 — outbound merchant webhooks (this PR residual after tip #994):
 *   POST   /api/pay/v1/webhook-endpoints              pay:write
 *   GET    /api/pay/v1/webhook-endpoints              pay:read   ?merchantId= &limit=
 *   DELETE /api/pay/v1/webhook-endpoints/:id          pay:write
 *   GET    /api/pay/v1/webhook-deliveries             pay:read   (failure dashboard)
 *
 * STEP 4 — sandbox keys: principal `key_env` from the API-key exchange routes
 * createPayment onto the sandbox rail (`card-sandbox`). A live key may not name
 * a sandbox rail. `assertRailMayMoveValue` remains the second gate for
 * value-leaving caps — REST acquires no exception. No parallel stack.
 *
 * STEP 5 — public docs + merchant quickstart (this residual):
 *   docs/pay/MERCHANT-PUBLIC-API-QUICKSTART.md — callable without monorepo.
 *   OpenAPI description below stays the machine contract (must match behaviour).
 *
 * D26-P1-P2 — PayFac permissions (when `trees` is SubMerchantService):
 *   GET    /api/pay/v1/submerchant-permissions/areas
 *   GET    /api/pay/v1/submerchant-permissions              ?subjectMerchantId=
 *   GET    /api/pay/v1/submerchant-permissions/history      ?subjectMerchantId=
 *   POST   /api/pay/v1/submerchant-permissions/grant
 *   POST   /api/pay/v1/submerchant-permissions/revoke
 *   Same journal + actor-from-principal rules as tRPC `submerchantPermission.*`.
 *
 * Not Class X go-live. Not a live acquirer. Outbound webhooks do not move value.
 */

/**
 * Service-side mount. svc-edge strips `/api/pay` before forwarding
 * (`services/svc-edge/src/routes.ts` — no `preservePath`), so a browser call to
 * `/api/pay/v1/payments` arrives here as `/v1/payments`.
 *
 * Mounting at `/api/pay/v1` 404s every external call (edge already ate the
 * prefix). Do **not** "fix" that by setting `preservePath: true` on the pay
 * upstream — that would break `/api/pay/trpc` and `/api/pay/webhooks`, which
 * correctly rely on stripping.
 *
 * External path (quickstart, OpenAPI `servers`) stays `/api/pay/v1` — that is
 * what merchants call. `BASE` is only what this process listens on.
 */
const BASE = '/v1';
/** Public edge path advertised in OpenAPI. Not a mount. */
const EXTERNAL_BASE = '/api/pay/v1';

const PAYMENT_STATUSES: readonly PaymentStatus[] = ['created', 'authorized', 'captured', 'settled', 'refunded', 'disputed', 'failed'];

const MAX_LIMIT = 200;

/** Same decimal-string rule as the tRPC `amountSchema`. */
const AMOUNT_PATTERN = '^\\d+(\\.\\d{1,18})?$';

export interface PublicRestDeps {
  /** Shared EDGE_PRINCIPAL_SECRET — the same value the tRPC mount verifies. */
  edgeSecret?: string | undefined;
  /** Optional edge public key and limits (`edgeTrustFromEnv`): verify the edge's public-key signature as well. */
  edgeTrust?: Pick<EdgeContextOptions, 'edgePublicKey' | 'principalLimits' | 'allowLegacyHmac'>;
  serviceName: string;
  pay: PayService;
  /** Version string for the OpenAPI document. */
  version?: string;
  /**
   * Idempotency journal for mutating POSTs. Defaults to in-memory (tests /
   * single-process). Production wires `PostgresRestIdempotencyStore`.
   */
  idempotency?: RestIdempotencyStore;
  /** Outbound merchant webhooks (step 3). Optional so read/mutate tests stay light. */
  webhooks?: MerchantWebhookService;
  /**
   * PayFac area fence — same as tRPC `createPayRouter` fourth arg.
   * When the concrete `SubMerchantService` is passed (boot already does), REST
   * also mounts `/v1/submerchant-permissions/*` (D26-P1-P2) via duck-typing —
   * no `index.ts` change required while #1720 is open.
   */
  trees?: MerchantAreaFence | PayfacPermissionPort | null;
  /** Active team members may read payments. Absent keeps owner-or-area only. */
  teamReads?: MerchantTeamRead | null;
  /**
   * Recheck an owner's pay:read / pay:write against the live grant.
   * Absent in unit stubs and the isolation fixture.
   */
  recheckOwnerPayScope?: (principal: Principal, scope: 'pay:read' | 'pay:write') => Promise<void>;
}

/**
 * The error envelope, and it is the internal vocabulary (ADR §2.6).
 *
 * `pay.*` codes are the public codes. No competitor taxonomy.
 */
interface ErrorBody {
  error: { code: string; message: string; requestId: string };
}

function requestIdOf(reply: FastifyReply): string {
  const id = reply.request.id;
  return typeof id === 'string' ? id : String(id ?? '');
}

function errorBody(reply: FastifyReply, code: string, message: string): ErrorBody {
  const requestId = requestIdOf(reply);
  reply.header('x-request-id', requestId);
  return { error: { code, message, requestId } };
}

const errorSchema = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message', 'requestId'],
      properties: {
        code: { type: 'string', description: 'Stable `pay.*` code. Branch on this, never on the message.' },
        message: { type: 'string' },
        requestId: { type: 'string', description: 'Same value as the x-request-id response header. Show this when asking for help.' },
      },
    },
  },
} as const;

const paymentSchema = {
  type: 'object',
  required: ['id', 'merchantId', 'amount', 'assetId', 'status', 'mode', 'capturedAmount', 'refundedAmount', 'createdAt'],
  properties: {
    id: { type: 'string', format: 'uuid' },
    merchantId: { type: 'string', format: 'uuid' },
    profileId: { type: 'string', nullable: true },
    amount: { type: 'string', description: 'Decimal string. Never minor units, never a number (ADR §2.3).' },
    assetId: { type: 'string' },
    method: { type: 'string', nullable: true },
    railAdapter: { type: 'string', nullable: true },
    railRef: { type: 'string', nullable: true },
    status: { type: 'string', enum: [...PAYMENT_STATUSES] },
    mode: {
      type: 'string',
      enum: ['live', 'sandbox'],
      description: 'Rail posture of this payment (ADR §2.5). `sandbox` when the rail is a sandbox simulation; never silent live.',
    },
    capturedAmount: { type: 'string', description: 'Decimal string.' },
    refundedAmount: { type: 'string', description: 'Decimal string.' },
    createdAt: { type: 'string', format: 'date-time' },
    pricingSnapshot: { type: 'object', nullable: true, additionalProperties: true },
    failure: {
      type: 'object',
      nullable: true,
      additionalProperties: false,
      properties: { code: { type: 'string' }, message: { type: 'string' } },
    },
  },
} as const;

const balanceSchema = {
  type: 'object',
  required: ['merchantId', 'assetId', 'clearing', 'available'],
  properties: {
    merchantId: { type: 'string', format: 'uuid' },
    assetId: { type: 'string' },
    clearing: { type: 'string', description: 'Decimal string. Held against pending settlement.' },
    available: { type: 'string', description: 'Decimal string. Withdrawable.' },
  },
} as const;

const createBodySchema = {
  type: 'object',
  required: ['merchantId', 'amount', 'assetId', 'method', 'railAdapter'],
  additionalProperties: false,
  properties: {
    merchantId: { type: 'string', format: 'uuid' },
    profileId: { type: 'string', format: 'uuid', nullable: true },
    // No `type: string` here on purpose: Fastify/Ajv coerceTypes would turn a
    // JSON number into `"1.1"` before the handler runs, and ADR §2.3 would be
    // decorative. `requireDecimalString` enforces the wire shape.
    amount: { description: 'Decimal string. Never a JSON number (ADR §2.3).' },
    assetId: { type: 'string', minLength: 1, maxLength: 16 },
    method: { type: 'string', minLength: 1 },
    railAdapter: { type: 'string', minLength: 1 },
    instrument: {
      type: 'object',
      required: ['kind'],
      additionalProperties: false,
      properties: {
        kind: { type: 'string' },
        token: { type: 'string' },
        address: { type: 'string' },
      },
    },
    customerRef: { type: 'string' },
    metadata: { type: 'object', additionalProperties: { type: 'string' } },
  },
} as const;

const captureBodySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    amount: {
      description:
        'Optional amount as a decimal string. If present, must equal the full authorized amount — partial capture is not supported (`pay.partial_capture_unsupported`). Omit to capture the full authorization. Never a JSON number.',
    },
  },
} as const;

const refundBodySchema = {
  type: 'object',
  required: ['amount'],
  additionalProperties: false,
  properties: {
    amount: { description: 'Decimal string. Never a JSON number (ADR §2.3).' },
    refundId: {
      type: 'string',
      description:
        'Optional business refund id (business key, never a random UUID). Omit it and your `Idempotency-Key` becomes this refund’s business identity for this payment, so the same key can never refund twice — even if the retry arrives after the idempotency record has expired. Send a NEW key (or an explicit `refundId`) for a genuinely second partial refund.',
    },
  },
} as const;

const idempotencyHeaderSchema = {
  type: 'object',
  // Not `required` here: Fastify's header-validation error envelope is not our
  // `pay.*` shape and serialization then 500s. Enforcement is `requireIdempotencyKey`.
  properties: {
    'idempotency-key': {
      type: 'string',
      minLength: 1,
      maxLength: 255,
      description: 'Required on every mutating POST (ADR §2.2). A business key — never a random UUID per attempt.',
    },
  },
} as const;

/**
 * THE BUSINESS IDENTITY OF A REFUND THE CALLER DID NOT NAME.
 *
 * `PayService.refund` defaults `refundId` to `${paymentId}:${sequence + 1}` — an
 * ATTEMPT ORDINAL, which is the right default for an internal caller who counts
 * its own refunds and the wrong one for a public retry. `refundId` becomes the
 * ledger key `payment.refund:<refundId>`, so two attempts at ONE business event
 * that produce `…:1` and `…:2` are two real movements out of the merchant's
 * clearing balance. `withIdempotency` hides that in the common case and is not
 * the guard: it ABANDONS its claim on 5xx so a retry may execute, and a journal
 * row can expire. A partial refund is the reachable case — a full one is caught
 * by `pay.refund_exceeds_captured` once refundable hits zero, which is luck
 * rather than design.
 *
 * So when the caller does not supply a business key, the caller's
 * `Idempotency-Key` IS the business key, bound to the payment it refunds.
 * Derived from the key and the payment id, never from a clock or a random value.
 *
 * DIGESTED, not concatenated, for one reason: the ledger caps an idempotency key
 * at 200 characters (`packages/ledger-client` `types.ts`) and this header is
 * allowed 255, so pasting it in would build a key the ledger rejects — turning a
 * long-but-legal merchant key into a refused refund. A digest is fixed-width and
 * still a pure function of the key, which is all idempotency needs. The raw key
 * stays readable in the REST journal, so an operator can still join the two.
 */
function restRefundId(paymentId: string, idempotencyKey: string): string {
  const digest = createHash('sha256').update(`${paymentId} ${idempotencyKey}`).digest('hex').slice(0, 24);
  return `rest:${paymentId}:${digest}`;
}

/** Reject JSON numbers / anything that is not already a decimal string (ADR §2.3). */
function requireDecimalString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !new RegExp(AMOUNT_PATTERN).test(value)) {
    throw new PayError(`${field} must be an unsigned decimal string (never a JSON number). NOTHING WAS ATTEMPTED.`, 'pay.invalid_amount');
  }
  return value;
}
function statusFor(code: string): number {
  switch (code) {
    case 'pay.merchant_not_found':
    case 'pay.payment_not_found':
    case 'pay.profile_not_found':
    case 'pay.settlement_not_found':
    case 'pay.webhook_endpoint_not_found':
    case 'pay.link_not_found':
      return 404;
    case 'pay.merchant_forbidden':
    case 'pay.sandbox_live_account_refused':
    case 'pay.submerchant_permission_denied':
    case 'pay.submerchant_consent_required':
    case 'pay.submerchant_not_onboarded':
    case 'pay.submerchant_out_of_scope':
    case 'pay.submerchant_grant_lateral':
    case 'pay.merchant_inactive':
    case 'pay.identity_admission_denied':
    case 'pay.kyb_operator_required':
    case 'pay.category_prohibited':
    case 'pay.reserve_terms_unset':
    case 'pay.category_rail_refused':
    case 'pay.sandbox_key_refused':
      return 403;
    case 'pay.invalid_transition':
    case 'pay.identity_admission_conflict':
    case 'pay.payout_recovery_conflict':
    case 'pay.nothing_captured':
    case 'pay.capture_exceeds_authorized':
    case 'pay.refund_exceeds_captured':
    case 'pay.refund_in_flight':
    case 'pay.refund_id_spent':
    case 'pay.refund_id_conflict':
    case 'pay.settlement_in_flight':
    case 'pay.settlement_desynced':
    case 'pay.idempotency_conflict':
    case 'pay.partial_capture_unsupported':
    case 'pay.link_exhausted':
    case 'pay.submerchant_user_already_merchant':
    case 'pay.submerchant_cycle':
      return 409;
    case 'pay.rail_operation_unsupported':
    case 'pay.identity_admission_unavailable':
    case 'pay.payout_admission_missing':
    case 'pay.sandbox_rail_refused':
    case 'pay.sandbox_looks_live':
    case 'pay.rail_mode_undisclosed':
    case 'pay.webhook_not_configured':
      return 503;
    default:
      return 400;
  }
}

function send(reply: FastifyReply, err: unknown): FastifyReply {
  if (err instanceof PayGuardRefusal) {
    // A guard seam refused (seams/guards.ts). Code only: composeGuards already
    // stripped internals, and the message is the code by construction.
    return reply.code(err.kind === 'unavailable' ? 503 : 403).send(errorBody(reply, err.code, err.code));
  }
  if (err instanceof SandboxRailRefusal) {
    return reply.code(503).send(errorBody(reply, 'pay.sandbox_rail_refused', err.message));
  }
  if (err instanceof PayError) {
    return reply.code(statusFor(err.code)).send(errorBody(reply, err.code, err.message));
  }
  if (err instanceof SubMerchantError) {
    return reply.code(statusFor(err.code)).send(errorBody(reply, err.code, err.message));
  }
  throw err;
}

export async function registerPublicPayRest(app: FastifyInstance, deps: PublicRestDeps): Promise<void> {
  const assertAccess = (userId: string | undefined, merchantId: string, area: PermissionArea) =>
    assertMerchantAreaAccess(deps.pay, userId, merchantId, area, deps.trees ?? null);
  /** A payment id the caller may not touch is refused exactly like one that does not exist. */
  const assertPaymentAccess = (userId: string | undefined, paymentId: string, merchantId: string, area: PermissionArea) =>
    refuseAsMissing(assertAccess(userId, merchantId, area), () => new PayError(`Payment ${paymentId} not found`, 'pay.payment_not_found'));
  const assertPaymentRead = (userId: string | undefined, paymentId: string, merchantId: string) =>
    refuseAsMissing(
      allowMerchantRead({
        ownerCheck: () => assertAccess(userId, merchantId, areaForSurface('rest.payments.read')),
        team: deps.teamReads,
        userId,
        merchantId,
        permission: 'payments.read',
      }),
      () => new PayError(`Payment ${paymentId} not found`, 'pay.payment_not_found'),
    );
  const edge = createEdgeContext({ secret: deps.edgeSecret, ...deps.edgeTrust, serviceName: deps.serviceName });
  const idempotency = deps.idempotency ?? new MemoryRestIdempotencyStore();

  // Validation errors are Fastify's shape. The public error schema requires
  // error.code. Without this, an empty JSON body becomes a 500 from the serializer.
  app.setErrorHandler((err: { statusCode?: number; code?: string; message?: string }, _req, reply) => {
    const status = typeof err.statusCode === 'number' && err.statusCode >= 400 ? err.statusCode : 500;
    const rawCode = typeof err.code === 'string' ? err.code : '';
    const code = rawCode.startsWith('pay.') ? rawCode : status < 500 ? 'pay.validation' : 'pay.internal';
    const http = status >= 500 ? 500 : status;
    const message = status >= 500 ? 'Something went wrong.' : (err.message ?? 'Invalid request');
    return reply.code(http).send(errorBody(reply, code, message));
  });

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Payments API',
        version: deps.version ?? '1.0.0',
        description: [
          'Merchant payments API.',
          '',
          'Human quickstart (no monorepo required): docs/pay/MERCHANT-PUBLIC-API-QUICKSTART.md',
          '',
          '**Amounts are decimal strings** with an explicit `assetId` — never minor units and never a JSON number.',
          'A payment of one dollar ten is `"1.1"`, not `110` and not `1.1` as a number.',
          '',
          'Amounts are **canonical**: no trailing zeros. An amount created as `1.10` is returned as `"1.1"`.',
          'Compare amounts numerically or with a decimal library — never by string equality.',
          '',
          '**Authentication** is an `ifc_…` (live) or `ifc_test_…` (sandbox) API key as a bearer token.',
          'Keys are exchanged for a short-lived principal at the edge; this service never sees the key itself.',
          '',
          '**Sandbox keys** (mode=sandbox / `key_env=sandbox`): createPayment always uses the sandbox rail',
          '(`card-sandbox`). A **live** key that names a sandbox rail is refused (`pay.sandbox_rail_refused`).',
          'Every payment response includes `mode: "sandbox" | "live"` from the rail posture — never silent.',
          '`GET /payments` returns `{ items, nextCursor }` (ADR 2026-08-07 §2.7, pre-launch amendment 2026-10-16).',
          '`nextCursor` is null on the last page. A sandbox key is scoped to sandbox rails before the cursor is chosen.',
          'There is no parallel sandbox deployment — same API, rail posture only.',
          '',
          '**Idempotency-Key** is required on every mutating POST. A repeated key with the same body returns',
          'the original result; a repeated key with a different body is `409 pay.idempotency_conflict`.',
          '',
          '**Errors** carry a stable `pay.*` code. Branch on the code, never on the message.',
          '',
          '**Webhooks** (ADR §2.4): HMAC-SHA256 over `timestamp + "." + raw body` in',
          '`X-Intafaced-Signature`, with `X-Intafaced-Timestamp`. At-least-once — dedupe on event `id`.',
          'Bodies carry payment **state**, not instructions. Permanently failing endpoints are disabled',
          'and listed under webhook-deliveries.',
          '',
          'This surface does **not** imply a live card acquirer (Class X / `socket.psp-partners`).',
        ].join('\n'),
      },
      // External edge path. Service mount is BASE (`/v1`); edge strips `/api/pay`.
      // Paths below are rewritten relative to this server so composition is
      // `/api/pay/v1` + `/payments` = `/api/pay/v1/payments`, never a doubled `/v1`.
      servers: [{ url: EXTERNAL_BASE }],
      components: {
        securitySchemes: {
          apiKey: { type: 'http', scheme: 'bearer', description: 'An `ifc_…` API key.' },
        },
        parameters: {
          IdempotencyKey: {
            name: 'Idempotency-Key',
            in: 'header',
            required: true,
            schema: { type: 'string', minLength: 1, maxLength: 255 },
            description: 'Required on mutating POSTs (ADR §2.2). Business key — never random per attempt.',
          },
        },
      },
      security: [{ apiKey: [] }],
      tags: [{ name: 'payments' }, { name: 'payment-links' }, { name: 'balances' }, { name: 'webhooks' }],
    },
    /**
     * Routes mount at BASE (`/v1/…`) because that is what arrives after the edge
     * strips `/api/pay`. OpenAPI must advertise paths relative to EXTERNAL_BASE
     * so a generated client does not call `/api/pay/v1/v1/payments`.
     */
    transform: ({ schema, url }) => {
      const path = url.startsWith(BASE) ? url.slice(BASE.length) || '/' : url;
      return { schema, url: path };
    },
  });

  /**
   * THE SPEC, NOT A UI.
   *
   * `@fastify/swagger-ui` was refused: `@fastify/static` carried advisories, and
   * rendering docs is not a reason to run a static file server inside the
   * payments service. The spec is the artefact.
   */
  app.get(`${BASE}/openapi.json`, { schema: { hide: true } }, async () => app.swagger());

  /**
   * Resolve the caller, or refuse.
   *
   * An unsigned or absent principal is anonymous. Missing scope and missing
   * auth both land as 401 — from the caller's side the next action is the same.
   */
  async function modeScopedPrincipalOf(req: FastifyRequest, reply: FastifyReply, scope: Scope): Promise<Principal | null> {
    const ctx = edge({ headers: req.headers } as EdgeRequest);
    try {
      if (!ctx.principal) throw new Error('anonymous');
      requireScope(ctx.principal, scope);
    } catch {
      reply.code(401).send(errorBody(reply, 'pay.unauthorized', `A valid API key with the ${scope} scope is required.`));
      return null;
    }
    if ((scope === 'pay:read' || scope === 'pay:write') && deps.recheckOwnerPayScope) {
      try {
        await deps.recheckOwnerPayScope(ctx.principal, scope);
      } catch {
        reply.code(403).send(errorBody(reply, 'pay.owner_grant_withdrawn', 'The owner pay grant no longer includes this scope.'));
        return null;
      }
    }
    return ctx.principal;
  }

  async function principalOf(req: FastifyRequest, reply: FastifyReply, scope: Scope): Promise<Principal | null> {
    const principal = await modeScopedPrincipalOf(req, reply, scope);
    if (!principal) return null;
    try {
      refuseSandboxKey(principal.key_env);
    } catch (err) {
      send(reply, err);
      return null;
    }
    return principal;
  }

  function requireIdempotencyKey(req: FastifyRequest, reply: FastifyReply): string | null {
    const raw = req.headers['idempotency-key'];
    const key = typeof raw === 'string' ? raw.trim() : Array.isArray(raw) ? raw[0]?.trim() : '';
    if (!key) {
      reply
        .code(400)
        .send(
          errorBody(reply, 'pay.idempotency_required', 'Idempotency-Key header is required on every mutating POST. NOTHING WAS ATTEMPTED.'),
        );
      return null;
    }
    if (key.length > 255) {
      reply
        .code(400)
        .send(errorBody(reply, 'pay.idempotency_required', 'Idempotency-Key must be at most 255 characters. NOTHING WAS ATTEMPTED.'));
      return null;
    }
    return key;
  }

  function restIdempotencyOwner(principal: Principal): string {
    return `${principal.key_env === 'sandbox' ? 'sandbox' : 'live'}:${principal.userId.toLowerCase()}`;
  }

  /**
   * Run a mutating handler behind the Idempotency-Key claim→put journal.
   * 5xx abandons the claim so a retry may execute; 2xx/4xx are stored and replayed.
   */
  async function withIdempotency(
    req: FastifyRequest,
    reply: FastifyReply,
    ownerId: string,
    key: string,
    body: unknown,
    run: () => Promise<void>,
  ): Promise<FastifyReply> {
    const path = req.url.split('?')[0] ?? req.url;
    const fingerprint = fingerprintRequest(req.method, path, body ?? {});
    const claim = await idempotency.claim(ownerId, key, fingerprint);
    if (claim.kind === 'conflict') {
      return reply
        .code(409)
        .send(
          errorBody(
            reply,
            'pay.idempotency_conflict',
            'Idempotency-Key was already used with a different request body. Refusing rather than guessing which result you wanted.',
          ),
        );
    }
    if (claim.kind === 'replay') {
      return reply.code(claim.record.statusCode).send(claim.record.body);
    }

    // Capture whatever Fastify sends so we can journal it.
    let captured: { statusCode: number; body: unknown } | undefined;
    const originalSend = reply.send.bind(reply);
    Reflect.set(reply, 'send', (payload: unknown) => {
      captured = { statusCode: reply.statusCode, body: payload };
    });

    try {
      await run();
      Reflect.set(reply, 'send', originalSend);
      if (captured && captured.statusCode < 500) {
        await idempotency.put(ownerId, key, { statusCode: captured.statusCode, body: captured.body }, claim.token);
      } else {
        await idempotency.abandon(ownerId, key, claim.token);
      }
      return captured ? originalSend(captured.body) : reply;
    } catch (err) {
      Reflect.set(reply, 'send', originalSend);
      await idempotency.abandon(ownerId, key, claim.token).catch(() => undefined);
      throw err;
    }
  }

  // ── READS (step 1) ────────────────────────────────────────────────────────

  app.get(
    `${BASE}/payments/:id`,
    {
      schema: {
        tags: ['payments'],
        summary: 'Fetch one payment',
        params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
        response: { 200: paymentSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema, 503: errorSchema },
      },
    },
    async (req: FastifyRequest<{ Params: { id: string } }>, reply) => {
      const principal = await modeScopedPrincipalOf(req, reply, 'pay:read');
      if (!principal) return reply;
      try {
        const payment = await deps.pay.getPayment(req.params.id);
        const audience = await assertPaymentRead(principal.userId, req.params.id, payment.merchantId);
        assertSandboxKeyDoesNotLookLive(principal.key_env, payment.railAdapter);
        const facts = (await deps.pay.paymentFacts?.(payment.id)) ?? { pricingSnapshot: null, failure: null };
        const body = toPaymentBody(payment);
        return reply.send({
          ...body,
          // A role that cannot unmask reads the rail reference masked, as on the portal's own reads.
          railRef: seesClearRailRef(audience) ? body.railRef : maskRailRef(body.railRef),
          pricingSnapshot: projectPricingSnapshot(facts.pricingSnapshot, audience),
          failure: facts.failure,
        });
      } catch (err) {
        return send(reply, err);
      }
    },
  );

  app.get(
    `${BASE}/payments`,
    {
      schema: {
        tags: ['payments'],
        summary: 'List a merchant’s payments, newest first',
        description:
          'Returns `{ items, nextCursor }`. `nextCursor` is null on the last page. Pre-launch this replaced a bare array (ADR 2026-08-07 §2.7 amendment 2026-10-16): there are no external callers yet, and keyset paging needs the cursor. A sandbox key lists sandbox rails before the cursor is chosen, so `nextCursor` never names a live payment.',
        querystring: {
          type: 'object',
          required: ['merchantId'],
          properties: {
            merchantId: { type: 'string', format: 'uuid' },
            status: { type: 'string', enum: [...PAYMENT_STATUSES] },
            limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT },
            cursor: { type: 'string', minLength: 1, maxLength: 300 },
            search: { type: 'string', minLength: 1, maxLength: 200 },
            assetId: { type: 'string', minLength: 1, maxLength: 16 },
            from: { type: 'string', format: 'date-time' },
            to: { type: 'string', format: 'date-time' },
          },
        },
        response: {
          200: {
            type: 'object',
            required: ['items', 'nextCursor'],
            properties: {
              items: { type: 'array', items: paymentSchema },
              nextCursor: { type: 'string', nullable: true },
            },
          },
          401: errorSchema,
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (
      req: FastifyRequest<{
        Querystring: {
          merchantId: string;
          status?: PaymentStatus;
          limit?: number;
          cursor?: string;
          search?: string;
          assetId?: string;
          from?: string;
          to?: string;
        };
      }>,
      reply,
    ) => {
      const principal = await modeScopedPrincipalOf(req, reply, 'pay:read');
      if (!principal) return reply;
      try {
        const audience = await allowMerchantRead({
          ownerCheck: () => assertAccess(principal.userId, req.query.merchantId, areaForSurface('rest.payments.list')),
          team: deps.teamReads,
          userId: principal.userId,
          merchantId: req.query.merchantId,
          permission: 'payments.read',
        });
        const page = await deps.pay.listPayments({
          merchantId: req.query.merchantId,
          status: req.query.status,
          limit: req.query.limit,
          cursor: req.query.cursor,
          search: req.query.search,
          assetId: req.query.assetId,
          from: req.query.from,
          to: req.query.to,
          railMode: principal.key_env === 'sandbox' ? 'sandbox' : undefined,
          searchRailRef: seesClearRailRef(audience),
        });
        return reply.send({
          items: page.items.map((row) => ({
            ...toPaymentBody(row),
            railRef: seesClearRailRef(audience) ? row.railRef : maskRailRef(row.railRef),
            pricingSnapshot: projectPricingSnapshot(row.pricingSnapshot, audience),
            failure: row.failure ?? null,
          })),
          nextCursor: page.nextCursor,
        });
      } catch (err) {
        return send(reply, err);
      }
    },
  );

  app.get(
    `${BASE}/balances`,
    {
      schema: {
        tags: ['balances'],
        summary: 'Merchant balance for one asset',
        description:
          'A PROJECTION of the ledger, not a second book (Doctrine §0.6). `clearing` is held against pending settlement; `available` is withdrawable.',
        querystring: {
          type: 'object',
          required: ['merchantId', 'assetId'],
          properties: { merchantId: { type: 'string', format: 'uuid' }, assetId: { type: 'string', minLength: 1, maxLength: 16 } },
        },
        response: { 200: balanceSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema },
      },
    },
    async (req: FastifyRequest<{ Querystring: { merchantId: string; assetId: string } }>, reply) => {
      const principal = await principalOf(req, reply, 'pay:read');
      if (!principal) return reply;
      try {
        await assertAccess(principal.userId, req.query.merchantId, areaForSurface('rest.balances.read'));
        const [clearing, available] = await Promise.all([
          deps.pay.clearingBalance(req.query.merchantId, req.query.assetId),
          deps.pay.merchantBalance(req.query.merchantId, req.query.assetId),
        ]);
        return reply.send({
          merchantId: req.query.merchantId,
          assetId: req.query.assetId,
          clearing: formatAmount(clearing),
          available: formatAmount(available),
        });
      } catch (err) {
        return send(reply, err);
      }
    },
  );

  // ── MUTATIONS (step 2) ────────────────────────────────────────────────────

  type CreateBody = {
    merchantId: string;
    profileId?: string | null;
    amount: unknown;
    assetId: string;
    method: string;
    railAdapter: string;
    instrument?: { kind: string; token?: string; address?: string };
    customerRef?: string;
    metadata?: Record<string, string>;
  };

  app.post(
    `${BASE}/payments`,
    {
      schema: {
        tags: ['payments'],
        summary: 'Create a payment',
        description: 'Requires `Idempotency-Key`. Calls the same `PayService.createPayment` the tRPC router uses.',
        headers: idempotencyHeaderSchema,
        body: createBodySchema,
        response: {
          200: paymentSchema,
          400: errorSchema,
          401: errorSchema,
          403: errorSchema,
          409: errorSchema,
          503: errorSchema,
        },
      },
    },
    async (req: FastifyRequest<{ Body: CreateBody }>, reply) => {
      const principal = await modeScopedPrincipalOf(req, reply, 'pay:write');
      if (!principal) return reply;
      const key = requireIdempotencyKey(req, reply);
      if (!key) return reply;

      const keyEnv: 'live' | 'sandbox' = principal.key_env === 'sandbox' ? 'sandbox' : 'live';
      return withIdempotency(req, reply, restIdempotencyOwner(principal), key, req.body, async () => {
        try {
          await assertAccess(principal.userId, req.body.merchantId, areaForSurface('rest.payments.create'));
          const amount = requireDecimalString(req.body.amount, 'amount');
          // ADR §2.5 step 4 — sandbox key → sandbox rail; live key may not.
          const railAdapter = resolveMerchantRail({
            keyEnv: principal.key_env,
            requestedRail: req.body.railAdapter,
          });
          const payment = await deps.pay.createPayment({
            requestId: restPaymentCreationId(principal.userId, key, keyEnv),
            identityAuthority: credentialAuthority(principal),
            merchantId: req.body.merchantId,
            profileId: req.body.profileId ?? null,
            amount: parseAmount(amount),
            assetId: req.body.assetId,
            method: req.body.method,
            railAdapter,
            instrument: req.body.instrument,
            customerRef: req.body.customerRef,
            metadata: req.body.metadata,
            ...(principal.key_env === 'sandbox' ? { keyEnv: 'sandbox' as const } : {}),
          });
          assertSandboxKeyDoesNotLookLive(principal.key_env, payment.railAdapter);
          return reply.send(toPaymentBody(payment));
        } catch (err) {
          return send(reply, err);
        }
      });
    },
  );

  app.post(
    `${BASE}/payments/:id/authorize`,
    {
      schema: {
        tags: ['payments'],
        summary: 'Authorize a payment',
        description: 'Requires `Idempotency-Key`. No value moves on authorize — ledger untouched.',
        headers: idempotencyHeaderSchema,
        params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
        body: { type: 'object', additionalProperties: false, properties: {} },
        response: {
          200: paymentSchema,
          400: errorSchema,
          401: errorSchema,
          403: errorSchema,
          404: errorSchema,
          409: errorSchema,
          503: errorSchema,
        },
      },
    },
    async (req: FastifyRequest<{ Params: { id: string }; Body?: Record<string, never> }>, reply) => {
      const principal = await modeScopedPrincipalOf(req, reply, 'pay:write');
      if (!principal) return reply;
      const key = requireIdempotencyKey(req, reply);
      if (!key) return reply;

      return withIdempotency(req, reply, restIdempotencyOwner(principal), key, req.body ?? {}, async () => {
        try {
          const existing = await deps.pay.getPayment(req.params.id);
          await assertPaymentAccess(principal.userId, req.params.id, existing.merchantId, areaForSurface('rest.payments.authorize'));
          assertSandboxKeyDoesNotLookLive(principal.key_env, existing.railAdapter);
          const payment = await deps.pay.authorize(req.params.id, { identityAuthority: credentialAuthority(principal) });
          return reply.send(toPaymentBody(payment));
        } catch (err) {
          return send(reply, err);
        }
      });
    },
  );

  app.post(
    `${BASE}/payments/:id/capture`,
    {
      schema: {
        tags: ['payments'],
        summary: 'Capture an authorized payment',
        description: 'Requires `Idempotency-Key`. Value moves only through ledger-client recipes inside `PayService.capture`.',
        headers: idempotencyHeaderSchema,
        params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
        body: captureBodySchema,
        response: {
          200: paymentSchema,
          400: errorSchema,
          401: errorSchema,
          403: errorSchema,
          404: errorSchema,
          409: errorSchema,
          503: errorSchema,
        },
      },
    },
    async (req: FastifyRequest<{ Params: { id: string }; Body: { amount?: unknown } }>, reply) => {
      const principal = await modeScopedPrincipalOf(req, reply, 'pay:write');
      if (!principal) return reply;
      const key = requireIdempotencyKey(req, reply);
      if (!key) return reply;

      return withIdempotency(req, reply, restIdempotencyOwner(principal), key, req.body ?? {}, async () => {
        try {
          const existing = await deps.pay.getPayment(req.params.id);
          await assertPaymentAccess(principal.userId, req.params.id, existing.merchantId, areaForSurface('rest.payments.capture'));
          assertSandboxKeyDoesNotLookLive(principal.key_env, existing.railAdapter);
          const opts = req.body?.amount === undefined ? {} : { amount: parseAmount(requireDecimalString(req.body.amount, 'amount')) };
          const payment = await deps.pay.capture(req.params.id, {
            ...opts,
            identityAuthority: credentialAuthority(principal),
            ...(principal.key_env === 'sandbox' ? { keyEnv: 'sandbox' as const } : {}),
          });
          return reply.send(toPaymentBody(payment));
        } catch (err) {
          return send(reply, err);
        }
      });
    },
  );

  app.post(
    `${BASE}/payments/:id/refund`,
    {
      schema: {
        tags: ['payments'],
        summary: 'Refund a captured payment',
        description: 'Requires `Idempotency-Key` and `pay:refund` (not the same authority as taking payment). Ledger-only.',
        headers: idempotencyHeaderSchema,
        params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
        body: refundBodySchema,
        response: {
          200: paymentSchema,
          400: errorSchema,
          401: errorSchema,
          403: errorSchema,
          404: errorSchema,
          409: errorSchema,
          503: errorSchema,
        },
      },
    },
    async (req: FastifyRequest<{ Params: { id: string }; Body: { amount: unknown; refundId?: string } }>, reply) => {
      const principal = await modeScopedPrincipalOf(req, reply, 'pay:refund');
      if (!principal) return reply;
      const key = requireIdempotencyKey(req, reply);
      if (!key) return reply;

      return withIdempotency(req, reply, restIdempotencyOwner(principal), key, req.body, async () => {
        try {
          const existing = await deps.pay.getPayment(req.params.id);
          await assertPaymentAccess(principal.userId, req.params.id, existing.merchantId, areaForSurface('rest.payments.refund'));
          assertSandboxKeyDoesNotLookLive(principal.key_env, existing.railAdapter);
          const amount = requireDecimalString(req.body.amount, 'amount');
          // The caller's own business key wins; otherwise their Idempotency-Key
          // IS the business key (see `restRefundId`). Never an attempt ordinal.
          // Empty / whitespace body refundId is NOT a business key — fall through
          // to the Idempotency-Key-derived identity. `??` alone would accept ""
          // and build ledger key `payment.refund:` (or spaces), colliding all
          // such "keys" and bypassing restRefundId.
          const bodyRefundId = typeof req.body.refundId === 'string' ? req.body.refundId.trim() : '';
          const payment = await deps.pay.refund(req.params.id, parseAmount(amount), {
            refundId: bodyRefundId.length > 0 ? bodyRefundId : restRefundId(req.params.id, key),
            identityAuthority: credentialAuthority(principal),
            ...(principal.key_env === 'sandbox' ? { keyEnv: 'sandbox' as const } : {}),
          });
          return reply.send(toPaymentBody(payment));
        } catch (err) {
          return send(reply, err);
        }
      });
    },
  );

  // ── PAYMENT LINKS (tRPC merchant.createLink / listLinks / getLink / deactivateLink)
  //
  // A TRANSLATION. The token is the checkout credential. Create returns it, and
  // list and get return it again when it was stored. Revocation is one-way.
  // Creating a link does not move value; it mints a capability URL, so a retry
  // without a journal would issue a second live token — Idempotency-Key is
  // required on POST and is also the service create key.

  const paymentLinkCreatedSchema = {
    type: 'object',
    required: ['id', 'token', 'prefix', 'label', 'expiresAt', 'maxUses', 'checkoutUrl'],
    properties: {
      id: { type: 'string', format: 'uuid' },
      token: {
        type: 'string',
        description: 'Checkout credential. Returned on create and on a later read by a caller who can see the link.',
      },
      prefix: { type: 'string' },
      label: { type: 'string' },
      expiresAt: { type: 'string', format: 'date-time', description: 'Always a date. The service defaults and caps it; it is never null.' },
      maxUses: { type: 'integer', nullable: true },
      checkoutUrl: { type: 'string', description: 'Checkout path carrying the token. No host is invented.' },
    },
  } as const;

  const paymentLinkListItemSchema = {
    type: 'object',
    required: [
      'id',
      'prefix',
      'label',
      'amount',
      'currency',
      'active',
      'expiresAt',
      'maxUses',
      'uses',
      'createdAt',
      'token',
      'checkoutUrl',
    ],
    properties: {
      id: { type: 'string', format: 'uuid' },
      prefix: { type: 'string' },
      label: { type: 'string' },
      amount: { type: 'string', nullable: true, description: 'Decimal string, or null for an open-amount link.' },
      currency: { type: 'string', nullable: true },
      active: { type: 'boolean' },
      expiresAt: { type: 'string', format: 'date-time', nullable: true },
      maxUses: { type: 'integer', nullable: true },
      uses: { type: 'integer' },
      createdAt: { type: 'string', format: 'date-time' },
      token: { type: 'string', nullable: true, description: 'Checkout credential, or null if it was not stored.' },
      checkoutUrl: { type: 'string', nullable: true, description: 'Checkout path, or null if the credential was not stored.' },
    },
  } as const;

  type CreateLinkBody = {
    merchantId: string;
    label: string;
    profileId?: string | null;
    amount?: unknown;
    currency?: string;
    expiresAt?: unknown;
    maxUses?: number;
  };

  app.post(
    `${BASE}/payment-links`,
    {
      schema: {
        tags: ['payment-links'],
        summary: 'Create a payment link',
        description:
          'Requires `Idempotency-Key`. Calls the same `PayService.createPaymentLink` the tRPC `merchant.createLink` room uses. The header is that create key: the same key and body return the original link, including its checkout token. Omit `expiresAt` for the service default; `null` is refused (`pay.link_expiry_invalid`). Does not move value and does not name a rail.',
        headers: idempotencyHeaderSchema,
        body: {
          type: 'object',
          required: ['merchantId', 'label'],
          additionalProperties: false,
          properties: {
            merchantId: { type: 'string', format: 'uuid' },
            label: { type: 'string', minLength: 1, maxLength: 120 },
            profileId: { type: 'string', format: 'uuid', nullable: true },
            // No `type: string` — Ajv coerceTypes would turn a JSON number into
            // `"10"` and ADR §2.3 would be decorative. Same as createPayment.
            amount: {
              description: 'Optional decimal string. Never a JSON number (ADR §2.3). Omit for an open-amount link.',
            },
            currency: {
              type: 'string',
              minLength: 1,
              maxLength: 16,
              description: 'Asset id for the optional amount. Same field as tRPC `createLink`.',
            },
            expiresAt: {
              description:
                'ISO-8601 datetime. Omit for the service default. `null` is refused (`pay.link_expiry_invalid`) — a capability URL cannot live forever.',
            },
            maxUses: { type: 'integer', minimum: 1, maximum: 1_000_000 },
          },
        },
        response: {
          200: paymentLinkCreatedSchema,
          400: errorSchema,
          401: errorSchema,
          403: errorSchema,
          404: errorSchema,
          409: errorSchema,
        },
      },
    },
    async (req: FastifyRequest<{ Body: CreateLinkBody }>, reply) => {
      const principal = await principalOf(req, reply, 'pay:write');
      if (!principal) return reply;
      const key = requireIdempotencyKey(req, reply);
      if (!key) return reply;

      return withIdempotency(req, reply, restIdempotencyOwner(principal), key, req.body, async () => {
        try {
          await assertAccess(principal.userId, req.body.merchantId, areaForSurface('rest.payment-links.create'));
          const amount = req.body.amount === undefined ? undefined : parseAmount(requireDecimalString(req.body.amount, 'amount'));
          if (req.body.expiresAt === null) {
            throw new PayError(
              'A payment link cannot be created without an expiry — it is a capability URL, and whoever holds it can pay against it. Omit expiresAt for the service default, or name a date.',
              'pay.link_expiry_invalid',
            );
          }
          let expiresAt: Date | undefined;
          if (req.body.expiresAt !== undefined) {
            if (typeof req.body.expiresAt !== 'string') {
              throw new PayError('expiresAt is not a date', 'pay.link_expiry_invalid');
            }
            expiresAt = new Date(req.body.expiresAt);
          }
          const link = await deps.pay.createPaymentLink({
            merchantId: req.body.merchantId,
            label: req.body.label,
            profileId: req.body.profileId,
            amount,
            currency: req.body.currency,
            // `undefined`, NOT `null`. Same contract as tRPC createLink: omitted
            // expiry means the default TTL; explicit null is "never expires" and
            // is refused above.
            expiresAt,
            maxUses: req.body.maxUses,
            idempotencyKey: key,
          });
          return reply.send({
            id: link.id,
            token: link.token,
            prefix: link.prefix,
            label: link.label,
            expiresAt: link.expiresAt.toISOString(),
            maxUses: link.maxUses,
            checkoutUrl: link.checkoutUrl,
          });
        } catch (err) {
          return send(reply, err);
        }
      });
    },
  );

  app.get(
    `${BASE}/payment-links`,
    {
      schema: {
        tags: ['payment-links'],
        summary: 'List a merchant’s payment links, newest first',
        description:
          'Same room as tRPC `merchant.listLinks`. Each item includes the checkout credential when it was stored. A link minted before that has a null token and a null checkoutUrl.',
        querystring: {
          type: 'object',
          required: ['merchantId'],
          properties: {
            merchantId: { type: 'string', format: 'uuid' },
            /**
             * Page size. Optional so omit reaches `pay.payment_link_list_limit_unset`.
             * Blank is not 50; pass 50 explicitly.
             */
            limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT },
            cursor: { type: 'string', minLength: 1, maxLength: 300 },
            search: { type: 'string', minLength: 1, maxLength: 200 },
            assetId: { type: 'string', minLength: 1, maxLength: 16 },
            from: { type: 'string', format: 'date-time' },
            to: { type: 'string', format: 'date-time' },
            active: { type: 'boolean' },
          },
        },
        response: {
          200: {
            type: 'object',
            required: ['items', 'nextCursor'],
            properties: {
              items: { type: 'array', items: paymentLinkListItemSchema },
              nextCursor: { type: 'string', nullable: true },
            },
          },
          401: errorSchema,
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (
      req: FastifyRequest<{
        Querystring: {
          merchantId: string;
          limit?: number;
          cursor?: string;
          search?: string;
          assetId?: string;
          from?: string;
          to?: string;
          active?: boolean;
        };
      }>,
      reply,
    ) => {
      const principal = await principalOf(req, reply, 'pay:read');
      if (!principal) return reply;
      try {
        await assertAccess(principal.userId, req.query.merchantId, areaForSurface('rest.payment-links.list'));
        return reply.send(
          await deps.pay.listPaymentLinks(req.query.merchantId, {
            limit: req.query.limit,
            cursor: req.query.cursor,
            search: req.query.search,
            assetId: req.query.assetId,
            from: req.query.from,
            to: req.query.to,
            active: req.query.active,
          }),
        );
      } catch (err) {
        return send(reply, err);
      }
    },
  );

  app.get(
    `${BASE}/payment-links/:id`,
    {
      schema: {
        tags: ['payment-links'],
        summary: 'Read one payment link, including its checkout path when stored',
        description: 'Same room as tRPC `merchant.getLink`. A link that belongs to another merchant is not found. Does not move value.',
        params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
        querystring: {
          type: 'object',
          required: ['merchantId'],
          properties: { merchantId: { type: 'string', format: 'uuid' } },
        },
        response: {
          200: paymentLinkListItemSchema,
          401: errorSchema,
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (req: FastifyRequest<{ Params: { id: string }; Querystring: { merchantId: string } }>, reply) => {
      const principal = await principalOf(req, reply, 'pay:read');
      if (!principal) return reply;
      try {
        await assertAccess(principal.userId, req.query.merchantId, areaForSurface('rest.payment-links.get'));
        return reply.send(await deps.pay.getPaymentLink(req.query.merchantId, req.params.id));
      } catch (err) {
        return send(reply, err);
      }
    },
  );

  app.delete(
    `${BASE}/payment-links/:id`,
    {
      schema: {
        tags: ['payment-links'],
        summary: 'Deactivate a payment link',
        description:
          'Same room as tRPC `merchant.deactivateLink`. One-way — there is no reactivate. Does not cancel sessions already open. Already-inactive or unknown ids return `{ deactivated: false }`, not 404.',
        params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
        querystring: {
          type: 'object',
          required: ['merchantId'],
          properties: { merchantId: { type: 'string', format: 'uuid' } },
        },
        response: {
          200: { type: 'object', required: ['deactivated'], properties: { deactivated: { type: 'boolean' } } },
          401: errorSchema,
          403: errorSchema,
          404: errorSchema,
        },
      },
    },
    async (req: FastifyRequest<{ Params: { id: string }; Querystring: { merchantId: string } }>, reply) => {
      const principal = await principalOf(req, reply, 'pay:write');
      if (!principal) return reply;
      try {
        await assertAccess(principal.userId, req.query.merchantId, areaForSurface('rest.payment-links.deactivate'));
        return reply.send(await deps.pay.deactivatePaymentLink(req.query.merchantId, req.params.id));
      } catch (err) {
        return send(reply, err);
      }
    },
  );

  // ── WEBHOOKS (step 3) ─────────────────────────────────────────────────────
  // Always mount. A missing MerchantWebhookService is `pay.webhook_not_configured`,
  // not a Fastify 404 that looks like the product surface does not exist.

  const requireWebhooks = (): MerchantWebhookService => {
    if (!deps.webhooks) {
      throw new PayError(
        'Merchant outbound webhooks are not configured on this process. NOTHING WAS ATTEMPTED.',
        'pay.webhook_not_configured',
      );
    }
    return deps.webhooks;
  };

  {
    const webhooks = {
      registerEndpoint: (...args: Parameters<MerchantWebhookService['registerEndpoint']>) => requireWebhooks().registerEndpoint(...args),
      listEndpoints: (...args: Parameters<MerchantWebhookService['listEndpoints']>) => requireWebhooks().listEndpoints(...args),
      disableEndpoint: (...args: Parameters<MerchantWebhookService['disableEndpoint']>) => requireWebhooks().disableEndpoint(...args),
      enableEndpoint: (...args: Parameters<MerchantWebhookService['enableEndpoint']>) => requireWebhooks().enableEndpoint(...args),
      listDeliveries: (...args: Parameters<MerchantWebhookService['listDeliveries']>) => requireWebhooks().listDeliveries(...args),
    };

    const endpointSchema = {
      type: 'object',
      required: ['id', 'merchantId', 'url', 'status', 'consecutiveFailures', 'createdAt'],
      properties: {
        id: { type: 'string', format: 'uuid' },
        merchantId: { type: 'string', format: 'uuid' },
        url: { type: 'string' },
        status: { type: 'string', enum: ['active', 'disabled'] },
        disabledReason: { type: 'string', nullable: true },
        consecutiveFailures: { type: 'integer' },
        createdAt: { type: 'string', format: 'date-time' },
        updatedAt: { type: 'string', format: 'date-time' },
        secret: {
          type: 'string',
          description: 'Signing secret — returned ONLY on create. Store it; we will not show it again.',
        },
      },
    } as const;

    const deliverySchema = {
      type: 'object',
      required: ['id', 'endpointId', 'merchantId', 'eventId', 'eventType', 'status', 'attempts', 'createdAt'],
      properties: {
        id: { type: 'string', format: 'uuid' },
        endpointId: { type: 'string', format: 'uuid' },
        merchantId: { type: 'string', format: 'uuid' },
        eventId: { type: 'string', description: 'Merchant dedupe key (ADR §2.4).' },
        eventType: { type: 'string' },
        status: { type: 'string', enum: ['pending', 'delivered', 'failed', 'dead', 'unknown'] },
        attempts: { type: 'integer' },
        nextAttemptAt: { type: 'string', format: 'date-time' },
        lastStatusCode: { type: 'integer', nullable: true },
        lastError: { type: 'string', nullable: true },
        createdAt: { type: 'string', format: 'date-time' },
        deliveredAt: { type: 'string', format: 'date-time', nullable: true },
      },
    } as const;

    app.post(
      `${BASE}/webhook-endpoints`,
      {
        schema: {
          tags: ['webhooks'],
          summary: 'Register an outbound webhook endpoint',
          description: 'HTTPS required (localhost http allowed). Signing secret returned once. ADR §2.4 — no value moves.',
          body: {
            type: 'object',
            required: ['merchantId', 'url'],
            additionalProperties: false,
            properties: {
              merchantId: { type: 'string', format: 'uuid' },
              url: { type: 'string', minLength: 8, maxLength: 2048 },
            },
          },
          response: { 200: endpointSchema, 400: errorSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema, 503: errorSchema },
        },
      },
      async (req: FastifyRequest<{ Body: { merchantId: string; url: string } }>, reply) => {
        const principal = await principalOf(req, reply, 'pay:write');
        if (!principal) return reply;
        try {
          await assertAccess(principal.userId, req.body.merchantId, areaForSurface('rest.webhooks.write'));
          const created = await webhooks.registerEndpoint(req.body.merchantId, req.body.url);
          return reply.send({
            id: created.id,
            merchantId: created.merchantId,
            url: created.url,
            status: created.status,
            disabledReason: created.disabledReason,
            consecutiveFailures: created.consecutiveFailures,
            createdAt: created.createdAt.toISOString(),
            updatedAt: created.updatedAt.toISOString(),
            secret: created.secret,
          });
        } catch (err) {
          return send(reply, err);
        }
      },
    );

    app.get(
      `${BASE}/webhook-endpoints`,
      {
        schema: {
          tags: ['webhooks'],
          summary: 'List webhook endpoints for a merchant',
          querystring: {
            type: 'object',
            required: ['merchantId'],
            properties: {
              merchantId: { type: 'string', format: 'uuid' },
              /**
               * Page size. Optional so omit reaches `pay.webhook_endpoint_list_limit_unset`.
               * Blank is not 50; pass 50 explicitly.
               */
              limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT },
            },
          },
          response: { 200: { type: 'array', items: endpointSchema }, 401: errorSchema, 403: errorSchema, 404: errorSchema },
        },
      },
      async (req: FastifyRequest<{ Querystring: { merchantId: string; limit?: number } }>, reply) => {
        const principal = await principalOf(req, reply, 'pay:read');
        if (!principal) return reply;
        try {
          await assertAccess(principal.userId, req.query.merchantId, areaForSurface('rest.webhooks.read'));
          const rows = await webhooks.listEndpoints(req.query.merchantId, req.query.limit);
          return reply.send(
            rows.map((e) => ({
              id: e.id,
              merchantId: e.merchantId,
              url: e.url,
              status: e.status,
              disabledReason: e.disabledReason,
              consecutiveFailures: e.consecutiveFailures,
              createdAt: e.createdAt.toISOString(),
              updatedAt: e.updatedAt.toISOString(),
            })),
          );
        } catch (err) {
          return send(reply, err);
        }
      },
    );

    app.delete(
      `${BASE}/webhook-endpoints/:id`,
      {
        schema: {
          tags: ['webhooks'],
          summary: 'Disable a webhook endpoint',
          params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
          querystring: {
            type: 'object',
            required: ['merchantId'],
            properties: { merchantId: { type: 'string', format: 'uuid' } },
          },
          response: {
            200: { type: 'object', properties: { disabled: { type: 'boolean' } } },
            401: errorSchema,
            403: errorSchema,
            404: errorSchema,
          },
        },
      },
      async (req: FastifyRequest<{ Params: { id: string }; Querystring: { merchantId: string } }>, reply) => {
        const principal = await principalOf(req, reply, 'pay:write');
        if (!principal) return reply;
        try {
          await assertAccess(principal.userId, req.query.merchantId, areaForSurface('rest.webhooks.read'));
          await webhooks.disableEndpoint(req.query.merchantId, req.params.id);
          return reply.send({ disabled: true });
        } catch (err) {
          return send(reply, err);
        }
      },
    );

    app.post(
      `${BASE}/webhook-endpoints/:id/enable`,
      {
        schema: {
          tags: ['webhooks'],
          summary: 'Re-enable a disabled webhook endpoint',
          description:
            'After consecutive failures disable an endpoint (ADR §2.4), fix the receiver and call this. Resets the failure counter.',
          params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
          querystring: {
            type: 'object',
            required: ['merchantId'],
            properties: { merchantId: { type: 'string', format: 'uuid' } },
          },
          response: { 200: endpointSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema },
        },
      },
      async (req: FastifyRequest<{ Params: { id: string }; Querystring: { merchantId: string } }>, reply) => {
        const principal = await principalOf(req, reply, 'pay:write');
        if (!principal) return reply;
        try {
          await assertAccess(principal.userId, req.query.merchantId, 'webhook');
          const enabled = await webhooks.enableEndpoint(req.query.merchantId, req.params.id);
          return reply.send({
            id: enabled.id,
            merchantId: enabled.merchantId,
            url: enabled.url,
            status: enabled.status,
            disabledReason: enabled.disabledReason,
            consecutiveFailures: enabled.consecutiveFailures,
            createdAt: enabled.createdAt.toISOString(),
            updatedAt: enabled.updatedAt.toISOString(),
          });
        } catch (err) {
          return send(reply, err);
        }
      },
    );

    app.get(
      `${BASE}/webhook-deliveries`,
      {
        schema: {
          tags: ['webhooks'],
          summary: 'Webhook delivery dashboard (failures / dead / all)',
          description:
            'Permanently failing endpoints are disabled rather than silently dropped (ADR §2.4). Filter with `status=failed` or `status=dead`.',
          querystring: {
            type: 'object',
            required: ['merchantId'],
            properties: {
              merchantId: { type: 'string', format: 'uuid' },
              status: { type: 'string', enum: ['pending', 'delivered', 'failed', 'dead', 'unknown'] },
              limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT },
            },
          },
          response: { 200: { type: 'array', items: deliverySchema }, 401: errorSchema, 403: errorSchema, 404: errorSchema },
        },
      },
      async (
        req: FastifyRequest<{
          Querystring: { merchantId: string; status?: WebhookDeliveryStatus; limit?: number };
        }>,
        reply,
      ) => {
        const principal = await principalOf(req, reply, 'pay:read');
        if (!principal) return reply;
        try {
          await assertAccess(principal.userId, req.query.merchantId, areaForSurface('rest.webhooks.read'));
          const rows = await webhooks.listDeliveries(req.query.merchantId, {
            status: req.query.status,
            limit: req.query.limit,
          });
          return reply.send(
            rows.map((d) => ({
              id: d.id,
              endpointId: d.endpointId,
              merchantId: d.merchantId,
              eventId: d.eventId,
              eventType: d.eventType,
              status: d.status,
              attempts: d.attempts,
              nextAttemptAt: d.nextAttemptAt.toISOString(),
              lastStatusCode: d.lastStatusCode,
              lastError: d.lastError,
              createdAt: d.createdAt.toISOString(),
              deliveredAt: d.deliveredAt ? d.deliveredAt.toISOString() : null,
            })),
          );
        } catch (err) {
          return send(reply, err);
        }
      },
    );
  }

  // ── D26-P1-P2 — PayFac permission product path (REST translation of tRPC) ──
  // Mounted only when `trees` is a full SubMerchantService (boot already passes it).
  const permissions = isPayfacPermissionPort(deps.trees) ? deps.trees : null;
  if (permissions) {
    const areaEnum = [...PERMISSION_AREAS];
    const grantBody = {
      type: 'object',
      required: ['granteeMerchantId', 'subjectMerchantId', 'area', 'reason'],
      additionalProperties: false,
      properties: {
        granteeMerchantId: { type: 'string', format: 'uuid' },
        subjectMerchantId: { type: 'string', format: 'uuid' },
        area: { type: 'string', enum: areaEnum },
        reason: { type: 'string', minLength: 3, maxLength: 500 },
      },
    } as const;
    const eventSchema = {
      type: 'object',
      required: [
        'id',
        'seq',
        'granteeMerchantId',
        'subjectMerchantId',
        'area',
        'action',
        'reason',
        'actorId',
        'actorMerchantId',
        'actorScope',
        'createdAt',
      ],
      properties: {
        id: { type: 'string', format: 'uuid' },
        seq: { type: 'string' },
        granteeMerchantId: { type: 'string', format: 'uuid' },
        subjectMerchantId: { type: 'string', format: 'uuid' },
        area: { type: 'string' },
        action: { type: 'string', enum: ['grant', 'revoke'] },
        reason: { type: 'string' },
        actorId: { type: 'string' },
        actorMerchantId: { type: 'string', format: 'uuid' },
        actorScope: { type: 'string' },
        createdAt: { type: 'string', format: 'date-time' },
      },
    } as const;
    const grantSchema = {
      type: 'object',
      required: ['granteeMerchantId', 'subjectMerchantId', 'area', 'reason', 'actorId', 'actorMerchantId', 'grantedAt'],
      properties: {
        granteeMerchantId: { type: 'string', format: 'uuid' },
        subjectMerchantId: { type: 'string', format: 'uuid' },
        area: { type: 'string' },
        reason: { type: 'string' },
        actorId: { type: 'string' },
        actorMerchantId: { type: 'string', format: 'uuid' },
        grantedAt: { type: 'string', format: 'date-time' },
      },
    } as const;

    app.get(
      `${BASE}/submerchant-permissions/areas`,
      {
        schema: {
          tags: ['payfac-permissions'],
          summary: 'Permission area vocabulary (eleven surfaces; not fourteen)',
          response: { 200: { type: 'array', items: { type: 'string' } }, 401: errorSchema },
        },
      },
      async (req, reply) => {
        const principal = await principalOf(req, reply, 'pay:read');
        if (!principal) return reply;
        return reply.send([...PERMISSION_AREAS]);
      },
    );

    app.get(
      `${BASE}/submerchant-permissions`,
      {
        schema: {
          tags: ['payfac-permissions'],
          summary: 'Live grants over a subject merchant (implicit root/self authority omitted)',
          querystring: {
            type: 'object',
            required: ['subjectMerchantId'],
            properties: {
              subjectMerchantId: { type: 'string', format: 'uuid' },
              /**
               * Page size. Optional so omit reaches `pay.submerchant_permission_list_limit_unset`.
               * Blank is not 50; pass 50 explicitly.
               */
              limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT },
            },
          },
          response: { 200: { type: 'array', items: grantSchema }, 401: errorSchema, 403: errorSchema, 404: errorSchema },
        },
      },
      async (req: FastifyRequest<{ Querystring: { subjectMerchantId: string; limit?: number } }>, reply) => {
        const principal = await principalOf(req, reply, 'pay:read');
        if (!principal) return reply;
        try {
          const actorMerchantId = await resolveActorMerchantId(deps.pay, principal.userId);
          const rows = await permissions.listPermissions(actorMerchantId, req.query.subjectMerchantId, req.query.limit);
          return reply.send(
            rows.map((r) => ({
              granteeMerchantId: r.granteeMerchantId,
              subjectMerchantId: r.subjectMerchantId,
              area: r.area,
              reason: r.reason,
              actorId: r.actorId,
              actorMerchantId: r.actorMerchantId,
              grantedAt: r.grantedAt.toISOString(),
            })),
          );
        } catch (err) {
          return send(reply, err);
        }
      },
    );

    app.get(
      `${BASE}/submerchant-permissions/history`,
      {
        schema: {
          tags: ['payfac-permissions'],
          summary: 'Grant and revoke journal for a subject, newest first',
          querystring: {
            type: 'object',
            required: ['subjectMerchantId'],
            properties: {
              subjectMerchantId: { type: 'string', format: 'uuid' },
              limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT },
            },
          },
          response: { 200: { type: 'array', items: eventSchema }, 401: errorSchema, 403: errorSchema, 404: errorSchema },
        },
      },
      async (req: FastifyRequest<{ Querystring: { subjectMerchantId: string; limit?: number } }>, reply) => {
        const principal = await principalOf(req, reply, 'pay:read');
        if (!principal) return reply;
        try {
          const actorMerchantId = await resolveActorMerchantId(deps.pay, principal.userId);
          const rows = await permissions.permissionHistory(actorMerchantId, req.query.subjectMerchantId, req.query.limit);
          return reply.send(
            rows.map((r) => ({
              id: r.id,
              seq: r.seq,
              granteeMerchantId: r.granteeMerchantId,
              subjectMerchantId: r.subjectMerchantId,
              area: r.area,
              action: r.action,
              reason: r.reason,
              actorId: r.actorId,
              actorMerchantId: r.actorMerchantId,
              actorScope: r.actorScope,
              createdAt: r.createdAt.toISOString(),
            })),
          );
        } catch (err) {
          return send(reply, err);
        }
      },
    );

    app.post(
      `${BASE}/submerchant-permissions/grant`,
      {
        schema: {
          tags: ['payfac-permissions'],
          summary: 'Grant an area the caller already holds (reason required; append-only journal)',
          body: grantBody,
          response: { 200: eventSchema, 400: errorSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema },
        },
      },
      async (
        req: FastifyRequest<{
          Body: { granteeMerchantId: string; subjectMerchantId: string; area: PermissionArea; reason: string };
        }>,
        reply,
      ) => {
        const principal = await principalOf(req, reply, 'pay:write');
        if (!principal) return reply;
        try {
          refuseSubMerchantWithoutConsent();
        } catch (err) {
          return send(reply, err);
        }
      },
    );

    app.post(
      `${BASE}/submerchant-permissions/revoke`,
      {
        schema: {
          tags: ['payfac-permissions'],
          summary: 'Revoke a live grant — new journal row, never an edit',
          body: grantBody,
          response: { 200: eventSchema, 400: errorSchema, 401: errorSchema, 403: errorSchema, 404: errorSchema },
        },
      },
      async (
        req: FastifyRequest<{
          Body: { granteeMerchantId: string; subjectMerchantId: string; area: PermissionArea; reason: string };
        }>,
        reply,
      ) => {
        const principal = await principalOf(req, reply, 'pay:write');
        if (!principal) return reply;
        try {
          refuseSubMerchantWithoutConsent();
        } catch (err) {
          return send(reply, err);
        }
      },
    );
  }
}

/**
 * REST payment body. Same money fields as tRPC `toPaymentOut`, plus `mode`
 * (sandbox honesty — ADR §2.5) derived from the rail id, never invented.
 */
function toPaymentBody(view: {
  id: string;
  merchantId: string;
  profileId: string | null;
  amount: Amount;
  assetId: string;
  method: string | null;
  railAdapter: string | null;
  railRef: string | null;
  status: PaymentStatus;
  capturedAmount: Amount;
  refundedAmount: Amount;
  createdAt: Date;
}) {
  const mode = paymentModeFromRail(view.railAdapter);
  return {
    id: view.id,
    merchantId: view.merchantId,
    profileId: view.profileId,
    amount: formatAmount(view.amount),
    assetId: view.assetId,
    method: view.method,
    railAdapter: view.railAdapter,
    railRef: view.railRef,
    status: view.status,
    mode,
    capturedAmount: formatAmount(view.capturedAmount),
    refundedAmount: formatAmount(view.refundedAmount),
    createdAt: view.createdAt.toISOString(),
  };
}
