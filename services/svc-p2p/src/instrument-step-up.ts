import type { ActionApproval } from '@intafaced/contracts';
import { ACTION_APPROVAL_CONSUME_FAILED } from '@intafaced/contracts/action-approval-client';
import { customerStepUpPayloadHash } from '@intafaced/contracts/customer-step-up';
import { p2pInstrumentDetailsDigest } from '@intafaced/contracts/p2p-rule-class';
import type { Sql } from 'postgres';
import { ActionApprovalConsumeError, type ActionApprovalConsumer } from './action-approval-consume.js';
import { TakeStepUpError, type TakeStepUpCaller } from './take-step-up.js';

export const INSTRUMENT_STEP_UP_SCOPE = 'p2p.step_up.instruments.change' as const;
const INSTRUMENT_STEP_UP_RETRY_SECONDS = 600;

export type InstrumentChange = 'create' | 'update' | 'remove';

export interface InstrumentChangeRequest {
  readonly instrumentId: string;
  readonly change: InstrumentChange;
  readonly details: Readonly<Record<string, string>> | undefined;
  readonly approvalId: string | undefined;
}

export interface InstrumentStepUp {
  assertConfirmed(caller: TakeStepUpCaller, request: InstrumentChangeRequest): Promise<void>;
}

export function instrumentStepUpPayloadHash(userId: string, instrumentId: string, change: InstrumentChange, detailsDigest: string): string {
  return customerStepUpPayloadHash(INSTRUMENT_STEP_UP_SCOPE, { actor: userId, instrumentId, change, detailsDigest });
}

const refuseRequired = (why: string): never => {
  throw new TakeStepUpError(`auth.step_up_required: ${why}`, 'auth.step_up_required');
};
const refuseFailed = (why: string): never => {
  throw new TakeStepUpError(`auth.step_up_failed: ${why}`, 'auth.step_up_failed');
};

type UseRow = { user_id: string; session_id: string; instrument_id: string; change: string; payload_hash: string; live: boolean };

export function createInstrumentStepUp(deps: {
  readonly sql: Sql;
  readonly approvals: ActionApprovalConsumer;
  /** The beta with TEST money (`betaShortcuts().skipConfirm`): no confirmation is asked. One that was sent is checked as anywhere. */
  readonly skip?: boolean;
}): InstrumentStepUp {
  const { sql, approvals } = deps;

  function sessionOf(caller: TakeStepUpCaller): string {
    if (caller.viaApiKey) refuseRequired('an API key cannot change payment methods; change them from a signed-in session');
    const sessionId = caller.sessionId?.trim() ?? '';
    if (!sessionId) refuseRequired('a payment-method change is confirmed in a signed-in session');
    return sessionId;
  }

  async function consume(caller: TakeStepUpCaller, sessionId: string, request: InstrumentChangeRequest, approvalId: string) {
    const { instrumentId, change } = request;
    const payloadHash = instrumentStepUpPayloadHash(caller.userId, instrumentId, change, await p2pInstrumentDetailsDigest(request.details));
    const [used] = await sql<UseRow[]>`
      SELECT user_id, session_id, instrument_id::text AS instrument_id, change, payload_hash, expires_at > now() AS live
        FROM p2p.instrument_step_ups WHERE approval_id = ${approvalId}
    `;
    if (used) {
      if (
        used.user_id === caller.userId &&
        used.session_id === sessionId &&
        used.instrument_id === instrumentId.toLowerCase() &&
        used.change === change &&
        used.payload_hash === payloadHash &&
        used.live
      ) {
        return;
      }
      refuseFailed('that confirmation was already used; confirm this change again');
    }
    let consumed: ActionApproval;
    try {
      consumed = await approvals.consume({
        approvalId,
        operationId: approvalId,
        payloadHash,
        targetService: 'svc-p2p',
        targetId: INSTRUMENT_STEP_UP_SCOPE,
        expectedVersion: '1',
        principalUserId: caller.userId,
        principalSessionId: sessionId,
        requestId: `p2p:instrument-step-up:${change}:${instrumentId.toLowerCase()}`,
        consumerPrincipalId: caller.userId,
      });
    } catch (err) {
      if (err instanceof ActionApprovalConsumeError && err.code === ACTION_APPROVAL_CONSUME_FAILED) {
        return refuseFailed('the confirmation could not be used for this change; confirm it again');
      }
      throw new TakeStepUpError(
        'p2p.step_up_unverifiable: the confirmation could not be checked; nothing was changed',
        'p2p.step_up_unverifiable',
      );
    }
    if (
      consumed.kind !== 'same_person' ||
      consumed.status !== 'CONSUMED' ||
      consumed.requesterId !== caller.userId ||
      consumed.approverId !== caller.userId ||
      consumed.targetService !== 'svc-p2p' ||
      consumed.targetId !== INSTRUMENT_STEP_UP_SCOPE
    ) {
      refuseFailed('the confirmation is not this person’s confirmation of this change');
    }
    await sql`
      INSERT INTO p2p.instrument_step_ups (approval_id, user_id, session_id, instrument_id, change, payload_hash, confirmed_at, expires_at)
      VALUES (${approvalId}, ${caller.userId}, ${sessionId}, ${instrumentId}, ${change}, ${payloadHash}, now(),
              now() + make_interval(secs => ${INSTRUMENT_STEP_UP_RETRY_SECONDS}))
      ON CONFLICT (approval_id) DO NOTHING
    `;
  }

  return {
    async assertConfirmed(caller, request) {
      const sessionId = sessionOf(caller);
      const id = request.approvalId?.trim() ?? '';
      if (!id && deps.skip === true) return;
      if (!id) return refuseRequired('confirm this change with your authenticator code or passkey');
      return consume(caller, sessionId, request, id);
    },
  };
}

export function unwiredInstrumentStepUp(): InstrumentStepUp {
  return {
    async assertConfirmed() {
      throw new TakeStepUpError(
        'p2p.step_up_unverifiable: payment-method confirmation is not wired in this deployment',
        'p2p.step_up_unverifiable',
      );
    },
  };
}
