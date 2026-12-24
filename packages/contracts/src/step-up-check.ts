import { ACTION_APPROVAL_CONSUME_FAILED } from './action-approval-client.js';
import {
  samePersonTargetService,
  type ActionApproval,
  type ActionApprovalConsumeInput,
  type SamePersonActionType,
} from './action-approval.js';
import { customerStepUpPayloadHash, doorForScope } from './customer-step-up.js';

export const STEP_UP_CHECK_CODES = ['identity.step_up_required', 'identity.step_up_unavailable'] as const;
export type StepUpCheckCode = (typeof STEP_UP_CHECK_CODES)[number];

export class StepUpCheckError extends Error {
  constructor(
    message: string,
    readonly code: StepUpCheckCode,
  ) {
    super(message);
    this.name = 'StepUpCheckError';
  }
}

export interface StepUpApprovalConsumer {
  consume(input: ActionApprovalConsumeInput): Promise<ActionApproval>;
}

type CodedError = { readonly code?: unknown; readonly message?: unknown };

export type StepUpCheckRequest = {
  readonly scope: SamePersonActionType;
  readonly userId: string;
  readonly sessionId: string;
  readonly approvalId: string | null | undefined;
  readonly fields: Readonly<Record<string, string>>;
  readonly requestId: string;
};

export type StepUpCheckResult = {
  readonly stepUpEventId: string;
  readonly consumedAt: string | null;
  readonly replayed: boolean;
};

export interface StepUpCheck {
  /** A request without a confirmation passes (`createStepUpCheck`'s `skip`): whoever asks for one before calling `require` leaves it out. */
  readonly skip?: boolean;
  require(req: StepUpCheckRequest): Promise<StepUpCheckResult>;
}

const IDENTITY_REFUSAL = /\[action_approval\.[a-z_]+\]/;
const IDENTITY_STATUS = /identity refused consume \((\d{3})\)/;
const ID_MAX = 128;
export const STEP_UP_NOT_ASKED = 'beta:not-asked';

const required = (why: string): never => {
  throw new StepUpCheckError(`Confirm this with your passkey or authenticator code first: ${why}`, 'identity.step_up_required');
};
const unavailable = (why: string): never => {
  throw new StepUpCheckError(
    `Your confirmation could not be checked right now, so nothing was changed: ${why}`,
    'identity.step_up_unavailable',
  );
};

export function createStepUpCheck(opts: {
  readonly service: string;
  readonly approvals: StepUpApprovalConsumer | null;
  /** The beta with TEST money (`betaShortcuts().skipConfirm`): a request without a confirmation passes. One that carries a confirmation is checked as anywhere. */
  readonly skip?: boolean;
}): StepUpCheck {
  return {
    skip: opts.skip === true,
    async require(req) {
      const door = doorForScope(req.scope);
      if (!door) return unavailable(`no step-up door for ${req.scope}`);
      const targetService = samePersonTargetService(req.scope);
      if (targetService !== opts.service) return unavailable(`${req.scope} is spent by ${targetService}, not ${opts.service}`);
      const approvalId = req.approvalId?.trim() ?? '';
      if (approvalId === '') {
        if (opts.skip === true) return { stepUpEventId: STEP_UP_NOT_ASKED, consumedAt: null, replayed: false };
        return required('no confirmation was sent');
      }
      if (approvalId.length > ID_MAX) return required('that is not a confirmation identity issued');
      if (req.requestId.trim() === '' || req.requestId.length > ID_MAX) {
        throw new Error(`step-up check: the request id must be 1 to ${ID_MAX} characters`);
      }
      const keys = Object.keys(req.fields);
      const optional = Object.keys(door.optionalFields ?? {});
      if (
        keys.includes('actor') ||
        door.clientFields.some((key) => req.fields[key] === undefined) ||
        keys.some((key) => !door.clientFields.includes(key) && !optional.includes(key))
      ) {
        return unavailable(`the fields sent for ${req.scope} are not the door's fields`);
      }
      if (!opts.approvals) return unavailable('identity is not wired in this deployment');
      const payloadHash = customerStepUpPayloadHash(req.scope, { ...req.fields, actor: req.userId });
      let consumed: ActionApproval;
      try {
        consumed = await opts.approvals.consume({
          approvalId,
          operationId: approvalId,
          payloadHash,
          targetService,
          targetId: req.scope,
          expectedVersion: '1',
          principalUserId: req.userId,
          principalSessionId: req.sessionId,
          requestId: req.requestId,
        });
      } catch (err) {
        const coded = (err ?? {}) as CodedError;
        const status = typeof coded.message === 'string' ? Number(IDENTITY_STATUS.exec(coded.message)?.[1] ?? NaN) : NaN;
        if (
          coded.code === ACTION_APPROVAL_CONSUME_FAILED &&
          typeof coded.message === 'string' &&
          IDENTITY_REFUSAL.test(coded.message) &&
          status >= 400 &&
          status < 500
        ) {
          return required('identity did not accept that confirmation for this request');
        }
        return unavailable('identity did not answer the check');
      }
      if (
        consumed.kind !== 'same_person' ||
        consumed.status !== 'CONSUMED' ||
        consumed.requesterId !== req.userId ||
        consumed.approverId !== req.userId ||
        consumed.actionType !== req.scope ||
        consumed.targetService !== targetService ||
        consumed.targetId !== req.scope
      ) {
        return required('that confirmation is not this person’s confirmation of this request');
      }
      return {
        stepUpEventId: consumed.approvalId,
        consumedAt: consumed.consumedAt ?? null,
        replayed: consumed.consumption === 'already_consumed_by_this_request',
      };
    },
  };
}
