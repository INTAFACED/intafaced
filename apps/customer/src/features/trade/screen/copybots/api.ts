import { GRID_SUBMIT_PERMISSION } from '@intafaced/contracts/trade-grid-procedures';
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
import { z } from 'zod';
import { gridBotSchema } from '@intafaced/contracts/trade-copy-room';
import { type ApiClient, callAs } from '../../../../shared/api';
import { TRADE_BOTS_GRID_CREATE, TRADE_BOTS_GRID_GET } from '@intafaced/contracts/trade-bots-procedures';

export type GridBot = z.infer<typeof gridBotSchema>;
export type GridTopUpRequest = { botId: string; requestId: string; asset: string; amount: string };
export type GridModifyRequest = { botId: string; trailing: boolean; shiftLimitPercent: string; minGridCount: number | null };
export type GridExitsRequest = { botId: string; stopBelow: string; stopAbove: string; rsiBelow?: string };
export type GridWithdrawRequest = {
  botId: string;
  requestId: string;
  asset: string;
  amount: string;
  stepUpApprovalId: string | null;
};
export type GridRequest = {
  clientRequestId: string;
  symbol: string;
  lowerPrice: string;
  upperPrice: string;
  gridCount: number | null;
  investment: string;
  owner?: string;
};

export function createRoomApi(api: ApiClient) {
  return {
    gridCreate: (input: GridRequest) => callAs(api, TRADE_BOTS_GRID_CREATE, input, gridBotSchema),
    gridPrepare: (botId: string) => callAs(api, TRADE_BOTS_GRID_GET, { botId, prepare: true }, gridBotSchema),
    gridSubmitPermission: (input: {
      botId: string;
      actionKey: string;
      signature: { digest: string; signature: string; signedBy: string };
    }) => api.call(GRID_SUBMIT_PERMISSION, input),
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
