import { QUANT_STUDIO_LIST } from '@intafaced/contracts/quant-studio-procedures';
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
import {
  LEADER_MODES,
  copyAckSchema,
  gridBotSchema,
  leaderPageSchema,
  signalWebhookSchema,
  studioListSchema,
} from '@intafaced/contracts/trade-copy-room';
import { parsesAs, type ApiClient, callAs } from '../../../../shared/api';
import { createToolApi } from '../../tool-api';
import {
  TRADE_COPY_FOLLOW,
  TRADE_COPY_CLOSE_COPIED_POSITION,
  TRADE_COPY_STOP,
  TRADE_COPY_LIST_LEADERS,
  TRADE_COPY_FLATTEN,
} from '@intafaced/contracts/trade-copy-records';
import { TRADE_SIGNALS_WEBHOOKS_LIST } from '@intafaced/contracts/trade-signals-procedures';
import { TRADE_BOTS_GRID_CREATE, TRADE_BOTS_GRID_GET } from '@intafaced/contracts/trade-bots-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';
import { TRADE_ALGO_POLICY, TRADE_ALGO_LIST } from '@intafaced/contracts/trade-algo-procedures';

export type AlgoPolicy = ProcedureOutput<typeof TRADE_ALGO_POLICY>;

type LeaderMode = (typeof LEADER_MODES)[number];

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

const LEADER_PAGE = 50;

type FollowRequest = {
  leaderId?: string;
  leaderRef?: string;
  region: string;
  permittedMarkets: string[];
  maxNotionalPerOrder: string;
  maxAggregateExposure: string;
  maxLoss?: string;
  fixedOrderSize?: string;
  sizingMode?: 'fixed_amount' | 'smart_sync';
  expiresAt: string;
  clientRequestId: string;
};
export type AmendFollowRequest = {
  followId: string;
  sizingMode?: 'fixed_amount' | 'smart_sync' | 'multiplier';
  maxPerMarket?: string;
  maxPerDay?: string;
};
export type TwapRequest = {
  symbol: string;
  side: 'buy' | 'sell';
  totalQty: string;
  durationMs: number;
  sliceIntervalMs: number;
  limitPrice?: string;
  clientAlgoId: string;
  kind: 'twap' | 'vwap' | 'pov';
  participationBps?: number;
};

export function createRoomApi(api: ApiClient) {
  const tools = createToolApi(api);
  return {
    leaders: (query: { marketMode?: LeaderMode; q?: string; cursor?: string }, signal?: AbortSignal) =>
      callAs(
        api,
        TRADE_COPY_LIST_LEADERS,
        {
          limit: LEADER_PAGE,
          ...(query.marketMode ? { marketMode: query.marketMode } : {}),
          ...(query.q?.trim() ? { q: query.q.trim() } : {}),
          ...(query.cursor ? { cursor: query.cursor } : {}),
        },
        leaderPageSchema,
        { signal },
      ),
    follows: tools.copyFollows,
    follow: (input: FollowRequest) => api.call(TRADE_COPY_FOLLOW, input),
    followAction: tools.copyAction,
    stop: (followId: string) => callAs(api, TRADE_COPY_STOP, { followId, closeOnly: true }, copyAckSchema.passthrough()),
    closePosition: (followId: string, positionId: string, qty?: string) =>
      api.call(TRADE_COPY_CLOSE_COPIED_POSITION, { followId, positionId, ...(qty ? { qty } : {}) }),
    flatten: (input: { followId: string; requestId: string; stepUpApprovalId: string }) =>
      callAs(api, TRADE_COPY_FLATTEN, input, copyAckSchema.passthrough()),
    algoPolicy: (signal?: AbortSignal) => api.call(TRADE_ALGO_POLICY, undefined, { signal }),
    webhooks: (signal?: AbortSignal) => callAs(api, TRADE_SIGNALS_WEBHOOKS_LIST, undefined, z.array(signalWebhookSchema), { signal }),
    algoList: (limit: number, signal?: AbortSignal) => api.call(TRADE_ALGO_LIST, { limit }, { signal }),
    algoGet: tools.algoGet,
    algoProgress: tools.algoProgress,
    algoAction: tools.algoAction,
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
    studio: (signal?: AbortSignal) => api.call(QUANT_STUDIO_LIST, { limit: 50 }, { signal, accept: parsesAs(studioListSchema) }),
  };
}
export type RoomApi = ReturnType<typeof createRoomApi>;
