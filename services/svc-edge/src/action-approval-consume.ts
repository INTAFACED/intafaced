import type { ActionApproval, ActionApprovalConsumeInput } from '@intafaced/contracts';
import { actionApprovalConsumeInputSchema, actionApprovalSchema } from '@intafaced/contracts/action-approval';
import {
  ACTION_APPROVAL_CONSUME_FAILED,
  ACTION_APPROVAL_MISSING,
  ActionApprovalConsumeError,
  actionPayloadHash,
  IDENTITY_CONSUME_TIMEOUT_MS,
  readApprovalIds,
  stubApprovalConsumer as sharedStubApprovalConsumer,
  unwrapTrpcData,
  unwiredApprovalConsumer as sharedUnwiredApprovalConsumer,
} from '@intafaced/contracts/action-approval-client';
import type { Principal } from '@intafaced/auth';
import { forwardedPrincipalHeaders, type EdgeEd25519Signing } from './forward-principal-signature.js';

export { ActionApprovalConsumeError, readApprovalIds };

export interface ActionApprovalConsumer {
  consume(input: ActionApprovalConsumeInput, operator?: Principal): Promise<ActionApproval>;
}

export const edgeActionPayloadHash = actionPayloadHash;

/** An approval counts for the action it was asked for under, because that name decided who could give it. */
export function assertApprovalKind(approval: Pick<ActionApproval, 'actionType'>, actionType: string): void {
  if (approval.actionType !== actionType) {
    throw new ActionApprovalConsumeError('the approval is for a different kind of action', ACTION_APPROVAL_CONSUME_FAILED);
  }
}

export const unwiredApprovalConsumer = (): ActionApprovalConsumer =>
  sharedUnwiredApprovalConsumer('identity consume-for-edge is unpublished; kill-switch does not invent a second person');

export const stubApprovalConsumer = (approverId: string): ActionApprovalConsumer => ({
  async consume(input) {
    const actionType = input.targetId.startsWith('kill:') ? 'edge.kill' : 'edge.compliance_disposition';
    return { ...(await sharedStubApprovalConsumer(approverId).consume(input)), actionType };
  },
});

export function createHttpEdgeApprovalConsumer(opts: {
  readonly identityUrl: string;
  readonly edgeSecret?: string | undefined;
  readonly region: string;
  readonly ed25519?: EdgeEd25519Signing | undefined;
  readonly timeoutMs?: number;
}): ActionApprovalConsumer {
  const url = opts.identityUrl.replace(/\/$/, '');
  const timeoutMs = opts.timeoutMs ?? IDENTITY_CONSUME_TIMEOUT_MS;
  return {
    async consume(input, operator) {
      if (!operator) {
        throw new ActionApprovalConsumeError('operator principal required to consume edge approval', ACTION_APPROVAL_MISSING);
      }
      const parsed = actionApprovalConsumeInputSchema.parse(input);
      const res = await fetch(`${url}/trpc/actionApproval.consumeForEdge`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...forwardedPrincipalHeaders(operator, { edgeSecret: opts.edgeSecret, ed25519: opts.ed25519, region: opts.region }),
        },
        body: JSON.stringify(parsed),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new ActionApprovalConsumeError(
          `identity refused consumeForEdge (${res.status}) ${detail}`.trim(),
          ACTION_APPROVAL_CONSUME_FAILED,
        );
      }
      let raw: unknown;
      try {
        raw = unwrapTrpcData(await res.json());
      } catch {
        throw new ActionApprovalConsumeError('identity consumeForEdge result is not JSON', ACTION_APPROVAL_CONSUME_FAILED);
      }
      const checked = actionApprovalSchema.safeParse(raw);
      if (!checked.success) {
        throw new ActionApprovalConsumeError('identity consumeForEdge result is not an action approval', ACTION_APPROVAL_CONSUME_FAILED);
      }
      return checked.data;
    },
  };
}
