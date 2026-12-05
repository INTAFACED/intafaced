import { z } from 'zod';
import { defineProcedure } from '@intafaced/contracts/procedure';
import { marketLifecycleAdmissionProofSchema } from './market-lifecycle-admission-proof.js';

/**
 * svc-trade `POST /internal/market-lifecycle/admission-proof`: the market lifecycle admission proof matching requires on
 * every submit, for a caller that places on matching without going through svc-trade's own order door (svc-fix, the FIX
 * gateway). svc-trade owns market lifecycle state, so it alone decides: it resolves the symbol to its market, runs the
 * same gate its own placement runs, and answers the market's id with an ELIGIBLE proof, or refuses by the gate's own code
 * (a halted market is `trade.market_halted`). The caller sends matching the order on `marketId` with `proof`, unchanged.
 * The door refuses with `{ code, message }` at the status named here.
 */
export const TRADE_LIFECYCLE_ADMISSION_PROOF = defineProcedure({
  name: 'trade.lifecycle.admissionProof',
  service: 'svc-trade',
  transport: 'http',
  method: 'POST',
  path: '/internal/market-lifecycle/admission-proof',
  access: { caller: 'service', callers: ['svc-fix'], forbidden: 'the lifecycle admission proof door is for svc-fix only' },
  refusals: {
    'trade.lifecycle_admission_invalid': 'BAD_REQUEST',
    'trade.market_not_found': 'NOT_FOUND',
    'trade.mode_limit_only': 'CONFLICT',
    'trade.mode_cancel_only': 'CONFLICT',
    'trade.mode_post_only': 'CONFLICT',
    'trade.market_halted': 'CONFLICT',
    'trade.market_suspended': 'CONFLICT',
    'trade.market_closed': 'CONFLICT',
    'trade.product_disabled': 'CONFLICT',
    'trade.lifecycle_wrong_market': 'CONFLICT',
    'trade.lifecycle_proof_mismatch': 'CONFLICT',
    'trade.lifecycle_authority_unavailable': 'SERVICE_UNAVAILABLE',
    'trade.lifecycle_authority_stale': 'SERVICE_UNAVAILABLE',
    'trade.lifecycle_dossier_required': 'SERVICE_UNAVAILABLE',
    'trade.lifecycle_dossier_invalid': 'SERVICE_UNAVAILABLE',
    'trade.lifecycle_readiness_socket': 'SERVICE_UNAVAILABLE',
    'trade.lifecycle_transition_partial': 'SERVICE_UNAVAILABLE',
    'trade.lifecycle_transition_unknown': 'SERVICE_UNAVAILABLE',
    'trade.lifecycle_recovery_required': 'SERVICE_UNAVAILABLE',
    'trade.matching_market_missing': 'SERVICE_UNAVAILABLE',
    'trade.matching_unavailable': 'SERVICE_UNAVAILABLE',
    'trade.market_status_unknown': 'SERVICE_UNAVAILABLE',
    'trade.unknown_schedule': 'SERVICE_UNAVAILABLE',
  },
  input: z
    .object({
      /** The order's symbol as the caller received it (FIX tag 55), e.g. `BTC/USDT`. */
      symbol: z.string().min(1).max(64),
      /** PLACE_POST_ONLY for a post-only order, else PLACE. */
      action: z.enum(['PLACE', 'PLACE_POST_ONLY']),
      /** A market order is refused on a limit-only market. */
      orderType: z.enum(['market', 'limit', 'stop', 'stop_limit']),
    })
    .strict(),
  output: z
    .object({
      /** The market matching keys the book by: the submit's route parameter. */
      marketId: z.string().min(1),
      proof: marketLifecycleAdmissionProofSchema,
    })
    .strict()
    .refine((reply) => reply.proof.snapshot.marketId === reply.marketId, {
      message: "marketId must be the proof's own market",
      path: ['marketId'],
    }),
  outputChecks: {
    'trade.proof_names_market': { at: 'output', says: "marketId is the proof snapshot's marketId" },
    'matching.proof_binds_snapshot': {
      at: 'output.proof',
      says: "the proof's action is one the snapshot allows; its checkedAt, transitionId and evidenceRefs equal the snapshot's; its snapshotId is the SHA-256 of the snapshot as parsed",
    },
    'matching.snapshot_actions_fit_state': {
      at: 'output.proof.snapshot',
      says: "the snapshot's allowed actions are unique and permitted by its state (none in a no-action state; only risk-reducing ones when halted)",
    },
    'exchange.spine_id_clean': {
      at: ['marketId', 'ruleVersion', 'instrumentId', 'instrumentVersion', 'reasonCode', 'transitionId', 'evidenceRefs[]'].map(
        (field) => `output.proof.snapshot.${field}`,
      ),
      says: 'an identifier has no leading or trailing space and no control character',
    },
  },
  samples: [
    { verdict: 'accept', input: { symbol: 'BTC/USDT', action: 'PLACE', orderType: 'limit' } },
    { verdict: 'accept', input: { symbol: 'BTC/USDT', action: 'PLACE_POST_ONLY', orderType: 'limit' } },
    { verdict: 'refuse', input: { symbol: 'BTC/USDT', action: 'AMEND', orderType: 'limit' } },
    { verdict: 'refuse', input: { symbol: '', action: 'PLACE', orderType: 'limit' } },
  ],
});
