import {
  RECURRING_CREATE,
  RECURRING_GET,
  RECURRING_LIST,
  RECURRING_PAUSE,
  RECURRING_RESUME,
  RECURRING_SUBMIT_PERMISSION,
  RECURRING_TERMINATE,
  RECURRING_UPDATE,
} from '@intafaced/contracts/trade-recurring-procedures';
import type { z } from 'zod';
import type { ApiClient } from '../../../../shared/api';

export function createRoomApi(api: ApiClient) {
  return {
    recurringCreate: (input: z.input<typeof RECURRING_CREATE.input>) => api.call(RECURRING_CREATE, input),
    recurringSubmitPermission: (input: z.input<typeof RECURRING_SUBMIT_PERMISSION.input>) => api.call(RECURRING_SUBMIT_PERMISSION, input),
    recurringGet: (ruleId: string, signal?: AbortSignal) => api.call(RECURRING_GET, { ruleId }, { signal }),
    recurringPrepare: (ruleId: string) => api.call(RECURRING_GET, { ruleId, prepare: true }),
    recurringList: (signal?: AbortSignal) => api.call(RECURRING_LIST, {}, { signal }),
    recurringUpdate: (input: z.input<typeof RECURRING_UPDATE.input>) => api.call(RECURRING_UPDATE, input),
    recurringTerminate: (ruleId: string) => api.call(RECURRING_TERMINATE, { ruleId }),
    recurringPause: (ruleId: string) => api.call(RECURRING_PAUSE, { ruleId }),
    recurringResume: (ruleId: string) => api.call(RECURRING_RESUME, { ruleId }),
  };
}
export type RoomApi = ReturnType<typeof createRoomApi>;
