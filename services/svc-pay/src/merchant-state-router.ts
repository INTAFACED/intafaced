import { router, TRPCError } from '@intafaced/contracts/trpc';
import { MerchantAccountControls, MerchantControlError } from './merchant-account-controls.js';
import type { MerchantStateService } from './merchant-state-service.js';
import {
  PAY_ACCOUNT_CONTROLS_GET_STATE,
  PAY_ACCOUNT_CONTROLS_HISTORY,
  PAY_ACCOUNT_CONTROLS_CHANGE,
} from '@intafaced/contracts/pay-account-controls-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { payRefusal } from './record-refusal.js';

async function mapped<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof MerchantControlError) {
      let code: 'FORBIDDEN' | 'UNAUTHORIZED' | 'PRECONDITION_FAILED' | 'SERVICE_UNAVAILABLE' = 'PRECONDITION_FAILED';
      if (error.code === 'operator.denied') code = 'FORBIDDEN';
      else if (error.code === 'mfa.required') code = 'UNAUTHORIZED';
      else if (error.code === 'authority.unavailable') code = 'SERVICE_UNAVAILABLE';
      throw new TRPCError({
        code,
        message: error.code,
        cause: error,
      });
    }
    throw error;
  }
}
export function createMerchantStateRouter(_state: MerchantStateService, controls?: MerchantAccountControls) {
  const available = () => {
    if (!controls) throw new MerchantControlError('authority.unavailable');
    return controls;
  };
  const change = mountRecord(
    PAY_ACCOUNT_CONTROLS_CHANGE,
    ({ ctx, input }) =>
      mapped(async () => {
        const result = await available().change(ctx, input);
        if (result.outcome === 'refused' && result.code === 'authority.unavailable')
          throw new MerchantControlError('authority.unavailable');
        return result;
      }),
    payRefusal,
  );
  const getState = mountRecord(
    PAY_ACCOUNT_CONTROLS_GET_STATE,
    ({ ctx, input }) => mapped(() => available().getState(ctx, input)),
    payRefusal,
  );
  const history = mountRecord(PAY_ACCOUNT_CONTROLS_HISTORY, ({ ctx, input }) => mapped(() => available().history(ctx, input)), payRefusal);
  return router({ accountControls: router({ change, getState, history }), merchantState: router({ set: change, history }) });
}
export type MerchantStateRouter = ReturnType<typeof createMerchantStateRouter>;
