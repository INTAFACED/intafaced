import { TRPCError } from '@intafaced/contracts/trpc';
import type { RefusalOf } from '@intafaced/contracts/procedure-mount';
import { WaitAnsweredError } from './alerts/service.js';
import { NotifyVerifyCodePepperUnsetError, NotifyVerifyTtlUnsetError } from './notify-service.js';

export const notifyRefusal: RefusalOf = (err) => {
  if (err instanceof WaitAnsweredError)
    return { code: err.code, error: new TRPCError({ code: 'CONFLICT', message: err.message, cause: err }) };
  return err instanceof NotifyVerifyTtlUnsetError || err instanceof NotifyVerifyCodePepperUnsetError
    ? { code: err.code, error: new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err }) }
    : undefined;
};
