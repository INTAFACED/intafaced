import type { ActionApproval } from '@intafaced/contracts';
import { ACTION_APPROVAL_CONSUME_FAILED } from '@intafaced/contracts/action-approval-client';
import { customerStepUpPayloadHash } from '@intafaced/contracts/customer-step-up';
import type { Sql } from 'postgres';
import { ActionApprovalConsumeError, type ActionApprovalConsumer } from './action-approval-consume.js';
import { TakeStepUpError, type TakeStepUpCaller } from './take-step-up.js';

const RELEASE_STEP_UP_SCOPE = 'p2p.step_up.trades.confirmReceived' as const;
const RELEASE_STEP_UP_WINDOW_SECONDS = 600;

export interface ReleaseStepUp {
  assertConfirmed(caller: TakeStepUpCaller, tradeId: string, approvalId: string | undefined): Promise<void>;
  window(caller: TakeStepUpCaller): Promise<{ readonly confirmedUntil: Date | null }>;
}

function releaseStepUpPayloadHash(userId: string, tradeId: string): string {
  return customerStepUpPayloadHash(RELEASE_STEP_UP_SCOPE, { actor: userId, tradeId });
}

const refuseRequired = (why: string): never => {
  throw new TakeStepUpError(`auth.step_up_required: ${why}`, 'auth.step_up_required');
};
const refuseFailed = (why: string): never => {
  throw new TakeStepUpError(`auth.step_up_failed: ${why}`, 'auth.step_up_failed');
};

type UseRow = { user_id: string; session_id: string; trade_id: string; payload_hash: string; live: boolean };

export function createReleaseStepUp(deps: {
  readonly sql: Sql;
  readonly approvals: ActionApprovalConsumer;
  /** The beta with TEST money (`betaShortcuts().skipConfirm`): no confirmation is asked. One that was sent is checked as anywhere. */
  readonly skip?: boolean;
}): ReleaseStepUp {
  const { sql, approvals } = deps;

  function sessionOf(caller: TakeStepUpCaller): string {
    if (caller.viaApiKey) refuseRequired('an API key cannot release an order; release it from a signed-in session');
    const sessionId = caller.sessionId?.trim() ?? '';
    if (!sessionId) refuseRequired('a release is confirmed in a signed-in session');
    return sessionId;
  }

  async function latest(userId: string, sessionId: string): Promise<{ readonly until: Date; readonly live: boolean } | null> {
    const [row] = await sql<{ until: Date | null; live: boolean | null }[]>`
      SELECT max(expires_at) AS until, max(expires_at) > now() AS live
        FROM p2p.release_step_ups
       WHERE user_id = ${userId} AND session_id = ${sessionId}
    `;
    if (!row?.until) return null;
    return { until: new Date(row.until), live: row.live === true };
  }

  async function consume(caller: TakeStepUpCaller, sessionId: string, tradeId: string, approvalId: string) {
    const payloadHash = releaseStepUpPayloadHash(caller.userId, tradeId);
    const [used] = await sql<UseRow[]>`
      SELECT user_id, session_id, trade_id::text AS trade_id, payload_hash, expires_at > now() AS live
        FROM p2p.release_step_ups WHERE approval_id = ${approvalId}
    `;
    if (used) {
      if (
        used.user_id === caller.userId &&
        used.session_id === sessionId &&
        used.trade_id === tradeId.toLowerCase() &&
        used.payload_hash === payloadHash &&
        used.live
      ) {
        return;
      }
      refuseFailed('that confirmation was already used; confirm this release again');
    }
    let consumed: ActionApproval;
    try {
      consumed = await approvals.consume({
        approvalId,
        operationId: approvalId,
        payloadHash,
        targetService: 'svc-p2p',
        targetId: RELEASE_STEP_UP_SCOPE,
        expectedVersion: '1',
        principalUserId: caller.userId,
        principalSessionId: sessionId,
        requestId: `p2p:release-step-up:${tradeId}`,
        consumerPrincipalId: caller.userId,
      });
    } catch (err) {
      if (err instanceof ActionApprovalConsumeError && err.code === ACTION_APPROVAL_CONSUME_FAILED) {
        return refuseFailed('the confirmation could not be used for this release; confirm it again');
      }
      throw new TakeStepUpError(
        'p2p.step_up_unverifiable: the confirmation could not be checked; nothing was released',
        'p2p.step_up_unverifiable',
      );
    }
    if (
      consumed.kind !== 'same_person' ||
      consumed.status !== 'CONSUMED' ||
      consumed.requesterId !== caller.userId ||
      consumed.approverId !== caller.userId ||
      consumed.targetService !== 'svc-p2p' ||
      consumed.targetId !== RELEASE_STEP_UP_SCOPE
    ) {
      refuseFailed('the confirmation is not this person’s confirmation of this release');
    }
    await sql`
      INSERT INTO p2p.release_step_ups (approval_id, user_id, session_id, trade_id, payload_hash, confirmed_at, expires_at)
      VALUES (${approvalId}, ${caller.userId}, ${sessionId}, ${tradeId}, ${payloadHash}, now(),
              now() + make_interval(secs => ${RELEASE_STEP_UP_WINDOW_SECONDS}))
      ON CONFLICT (approval_id) DO NOTHING
    `;
  }

  return {
    async assertConfirmed(caller, tradeId, approvalId) {
      const sessionId = sessionOf(caller);
      const id = approvalId?.trim() ?? '';
      if (!id && deps.skip === true) return;
      if (id) return consume(caller, sessionId, tradeId, id);
      const last = await latest(caller.userId, sessionId);
      if (last === null) return refuseRequired('confirm this release with your authenticator code or passkey');
      if (!last.live) {
        throw new TakeStepUpError(
          'auth.step_up_expired: the last confirmation has ended; confirm this release again',
          'auth.step_up_expired',
        );
      }
    },
    async window(caller) {
      const sessionId = sessionOf(caller);
      if (deps.skip === true) return { confirmedUntil: new Date(Date.now() + RELEASE_STEP_UP_WINDOW_SECONDS * 1000) };
      const last = await latest(caller.userId, sessionId);
      return { confirmedUntil: last?.live ? last.until : null };
    },
  };
}

export function unwiredReleaseStepUp(): ReleaseStepUp {
  return {
    async assertConfirmed() {
      throw new TakeStepUpError(
        'p2p.step_up_unverifiable: release confirmation is not wired in this deployment',
        'p2p.step_up_unverifiable',
      );
    },
    async window() {
      return { confirmedUntil: null };
    },
  };
}
