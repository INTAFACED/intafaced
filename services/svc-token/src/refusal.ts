import { TRPCError } from '@intafaced/contracts/trpc';
import type { RefusalOf } from '@intafaced/contracts/procedure-mount';
import { ActionApprovalConsumeError } from './action-approval-consume.js';
import { BallotError } from './ballot-tally.js';
import { DualControlError } from './dual-control.js';
import { LaunchError } from './launch/errors.js';
import { TokenError } from './token-service.js';

const coded = (cause: unknown) =>
  cause instanceof TokenError ||
  cause instanceof LaunchError ||
  cause instanceof BallotError ||
  cause instanceof DualControlError ||
  cause instanceof ActionApprovalConsumeError
    ? cause.code
    : undefined;

export const tokenRefusal: RefusalOf = (err) => {
  if (!(err instanceof TRPCError)) return undefined;
  const code = coded(err.cause);
  return code === undefined ? undefined : { code, error: err };
};
