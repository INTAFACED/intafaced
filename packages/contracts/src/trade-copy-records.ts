import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import {
  applyToLeadAnswer,
  copyCheckVenueFollowAnswer,
  copyCloseCopiedPositionAnswer,
  copyFollowAnswer,
  copyFollowInput,
  copyGrantSessionKeyAnswer,
  copyLeaderTradesAnswer,
  copySkipLogAnswer,
  decimal,
  leadCopiersAnswer,
  leadEarningsAnswer,
  leadEligibilityAnswer,
  leadLevelAnswer,
  leadMissionsAnswer,
  leadTradesAnswer,
  myLeadAnswer,
  myLeadApplicationAnswer,
  platformPausesAnswer,
  copyDeskStatusOutput,
  copyListMyFollowsAnswer,
  copyPauseOutput,
  copyStopOutput,
  copyDetachOutput,
  copyResumeOutput,
  copyListLeadersAnswer,
  copyLeaderProfileAnswer,
  copyFollowPositionsAnswer,
  copyCopiedPositionsAnswer,
  copyFlattenOutput,
  refusedAlwaysAnswer,
} from './trade-call-schemas.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const TRADE_COPY_MY_LEAD_APPLICATION = defineProcedure({
  ...base,
  name: 'trade.copy.myLeadApplication',
  kind: 'query',
  path: 'copy.myLeadApplication',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: NO_INPUT,
  output: myLeadApplicationAnswer,
  samples: [{ verdict: 'accept' }],
});

export const TRADE_COPY_LEAD_ELIGIBILITY = defineProcedure({
  ...base,
  name: 'trade.copy.leadEligibility',
  kind: 'query',
  path: 'copy.leadEligibility',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: NO_INPUT,
  output: leadEligibilityAnswer,
  samples: [{ verdict: 'accept' }],
});

export const TRADE_COPY_APPLY_TO_LEAD = defineProcedure({
  ...base,
  name: 'trade.copy.applyToLead',
  kind: 'mutation',
  path: 'copy.applyToLead',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: {},
  input: z.object({ displayName: z.string().max(200) }),
  output: applyToLeadAnswer,
  samples: [
    { verdict: 'accept', input: { displayName: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_MY_LEAD = defineProcedure({
  ...base,
  name: 'trade.copy.myLead',
  kind: 'query',
  path: 'copy.myLead',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: NO_INPUT,
  output: myLeadAnswer,
  samples: [{ verdict: 'accept' }],
});

export const TRADE_COPY_LEADER_TRADES = defineProcedure({
  ...base,
  name: 'trade.copy.leaderTrades',
  kind: 'query',
  path: 'copy.leaderTrades',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: z.object({
    leaderRef: z.string().min(1).max(80),
    limit: z.number().optional(),
    cursor: z.string().max(64).optional(),
  }),
  output: copyLeaderTradesAnswer,
  samples: [
    { verdict: 'accept', input: { leaderRef: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_FOLLOW = defineProcedure({
  ...base,
  name: 'trade.copy.follow',
  kind: 'mutation',
  path: 'copy.follow',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: {},
  input: copyFollowInput,
  output: copyFollowAnswer,
  samples: [
    {
      verdict: 'accept',
      input: {
        region: 'USDC',
        permittedMarkets: ['USDC'],
        maxNotionalPerOrder: '1',
        maxAggregateExposure: '1',
        expiresAt: '2026-01-01T00:00:00.000Z',
        clientRequestId: 'ethereum',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_CHECK_VENUE_FOLLOW = defineProcedure({
  ...base,
  name: 'trade.copy.checkVenueFollow',
  kind: 'mutation',
  path: 'copy.checkVenueFollow',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: {},
  input: copyFollowInput.omit({ agentAccountId: true }),
  output: copyCheckVenueFollowAnswer,
  samples: [
    {
      verdict: 'accept',
      input: {
        region: 'USDC',
        permittedMarkets: ['USDC'],
        maxNotionalPerOrder: '1',
        maxAggregateExposure: '1',
        expiresAt: '2026-01-01T00:00:00.000Z',
        clientRequestId: 'ethereum',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_AMEND_FOLLOW = defineProcedure({
  ...base,
  name: 'trade.copy.amendFollow',
  kind: 'mutation',
  path: 'copy.amendFollow',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: {},
  input: z.object({
    followId: z.string().min(1).max(64),
    sizingMode: z.enum(['fixed_amount', 'smart_sync', 'multiplier']).optional(),
    maxPerMarket: z.union([decimal, z.literal('')]).optional(),
    maxPerDay: z.union([decimal, z.literal('')]).optional(),
  }),
  output: copyFollowAnswer,
  samples: [
    { verdict: 'accept', input: { followId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_GRANT_SESSION_KEY = defineProcedure({
  ...base,
  name: 'trade.copy.grantSessionKey',
  kind: 'mutation',
  path: 'copy.grantSessionKey',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: {},
  input: z.object({ followId: z.string().min(1).max(64) }),
  output: copyGrantSessionKeyAnswer,
  samples: [
    { verdict: 'accept', input: { followId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_KILL_SESSION_KEY = defineProcedure({
  ...base,
  name: 'trade.copy.killSessionKey',
  kind: 'mutation',
  path: 'copy.killSessionKey',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: {},
  input: z.object({ followId: z.string().min(1).max(64) }),
  output: copyFollowAnswer,
  samples: [
    { verdict: 'accept', input: { followId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_CLOSE_COPIED_POSITION = defineProcedure({
  ...base,
  name: 'trade.copy.closeCopiedPosition',
  kind: 'mutation',
  path: 'copy.closeCopiedPosition',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: {},
  input: z.object({
    followId: z.string().min(1).max(64),
    positionId: z.string().min(1).max(200),
    qty: z.string().min(1).max(64).optional(),
  }),
  output: copyCloseCopiedPositionAnswer,
  samples: [
    { verdict: 'accept', input: { followId: 'USDC', positionId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_SKIP_LOG = defineProcedure({
  ...base,
  name: 'trade.copy.skipLog',
  kind: 'query',
  path: 'copy.skipLog',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: z.object({ followId: z.string().min(1).max(64) }),
  output: copySkipLogAnswer,
  samples: [
    { verdict: 'accept', input: { followId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_LEAD_EARNINGS = defineProcedure({
  ...base,
  name: 'trade.copy.leadEarnings',
  kind: 'query',
  path: 'copy.leadEarnings',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: z.object({ limit: z.number() }),
  output: leadEarningsAnswer,
  samples: [
    { verdict: 'accept', input: { limit: 1 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_LEAD_LEVEL = defineProcedure({
  ...base,
  name: 'trade.copy.leadLevel',
  kind: 'query',
  path: 'copy.leadLevel',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: NO_INPUT,
  output: leadLevelAnswer,
  samples: [{ verdict: 'accept' }],
});

export const TRADE_COPY_LEAD_MISSIONS = defineProcedure({
  ...base,
  name: 'trade.copy.leadMissions',
  kind: 'query',
  path: 'copy.leadMissions',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: NO_INPUT,
  output: leadMissionsAnswer,
  samples: [{ verdict: 'accept' }],
});

export const TRADE_COPY_LEAD_TRADES = defineProcedure({
  ...base,
  name: 'trade.copy.leadTrades',
  kind: 'query',
  path: 'copy.leadTrades',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: NO_INPUT,
  output: leadTradesAnswer,
  samples: [{ verdict: 'accept' }],
});

export const TRADE_COPY_LEAD_COPIERS = defineProcedure({
  ...base,
  name: 'trade.copy.leadCopiers',
  kind: 'query',
  path: 'copy.leadCopiers',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: NO_INPUT,
  output: leadCopiersAnswer,
  samples: [{ verdict: 'accept' }],
});

export const TRADE_COPY_PLATFORM_PAUSES = defineProcedure({
  ...base,
  name: 'trade.copy.platformPauses',
  kind: 'query',
  path: 'copy.platformPauses',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: NO_INPUT,
  output: platformPausesAnswer,
  samples: [{ verdict: 'accept' }],
});

export const TRADE_COPY_DESK_STATUS = defineProcedure({
  ...base,
  name: 'trade.copy.deskStatus',
  kind: 'query',
  path: 'copy.deskStatus',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: NO_INPUT,
  output: copyDeskStatusOutput,
  samples: [{ verdict: 'accept' }],
});

export const TRADE_COPY_LIST_MY_FOLLOWS = defineProcedure({
  ...base,
  name: 'trade.copy.listMyFollows',
  kind: 'query',
  path: 'copy.listMyFollows',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: z.object({ limit: z.number().optional() }).optional(),
  output: copyListMyFollowsAnswer,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_PAUSE = defineProcedure({
  ...base,
  name: 'trade.copy.pause',
  kind: 'mutation',
  path: 'copy.pause',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: {},
  input: z.object({ followId: z.string().min(1).max(64) }),
  output: copyPauseOutput,
  samples: [
    { verdict: 'accept', input: { followId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_STOP = defineProcedure({
  ...base,
  name: 'trade.copy.stop',
  kind: 'mutation',
  path: 'copy.stop',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: {},
  input: z.object({ followId: z.string().min(1).max(64), closeOnly: z.boolean().optional() }),
  output: copyStopOutput,
  samples: [
    { verdict: 'accept', input: { followId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_DETACH = defineProcedure({
  ...base,
  name: 'trade.copy.detach',
  kind: 'mutation',
  path: 'copy.detach',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: {},
  input: z.object({ followId: z.string().min(1).max(64) }),
  output: copyDetachOutput,
  samples: [
    { verdict: 'accept', input: { followId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_RESUME = defineProcedure({
  ...base,
  name: 'trade.copy.resume',
  kind: 'mutation',
  path: 'copy.resume',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: {},
  input: z.object({ followId: z.string().min(1).max(64) }),
  output: copyResumeOutput,
  samples: [
    { verdict: 'accept', input: { followId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_LIST_LEADERS = defineProcedure({
  ...base,
  name: 'trade.copy.listLeaders',
  kind: 'query',
  path: 'copy.listLeaders',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: z
    .object({
      limit: z.number().optional(),
      cursor: z.string().max(500).optional(),
      sort: z.string().max(64).optional(),
      order: z.string().max(64).optional(),
      orderBy: z.string().max(64).optional(),
      return: z.string().max(64).optional(),
      profit: z.string().max(64).optional(),
      copiers: z.string().max(64).optional(),
      rank: z.string().max(64).optional(),
      category: z.string().max(64).optional(),
      trending: z.boolean().optional(),
      marketMode: z.string().max(16).optional(),
      q: z.string().max(200).optional(),
    })
    .optional(),
  output: copyListLeadersAnswer,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_LEADER_PROFILE = defineProcedure({
  ...base,
  name: 'trade.copy.leaderProfile',
  kind: 'query',
  path: 'copy.leaderProfile',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: z.object({ leaderRef: z.string().min(1).max(80) }),
  output: copyLeaderProfileAnswer,
  samples: [
    { verdict: 'accept', input: { leaderRef: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_FOLLOW_POSITIONS = defineProcedure({
  ...base,
  name: 'trade.copy.followPositions',
  kind: 'query',
  path: 'copy.followPositions',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: z.object({ followId: z.string().min(1).max(64) }),
  output: copyFollowPositionsAnswer,
  samples: [
    { verdict: 'accept', input: { followId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_COPIED_POSITIONS = defineProcedure({
  ...base,
  name: 'trade.copy.copiedPositions',
  kind: 'query',
  path: 'copy.copiedPositions',
  access: { caller: 'scope', scope: 'trade:read', module: 'trade' },
  refusals: {},
  input: z.object({ followId: z.string().min(1).max(64) }),
  output: copyCopiedPositionsAnswer,
  samples: [
    { verdict: 'accept', input: { followId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_FLATTEN = defineProcedure({
  ...base,
  name: 'trade.copy.flatten',
  kind: 'mutation',
  path: 'copy.flatten',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: {},
  input: z.object({
    followId: z.string().min(1).max(64),
    requestId: z.string().max(64).nullable().optional(),
    stepUpApprovalId: z.string().max(128).nullable().optional(),
  }),
  output: copyFlattenOutput,
  samples: [
    { verdict: 'accept', input: { followId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_COPY_SET_PROFIT_SHARE = defineProcedure({
  ...base,
  name: 'trade.copy.setProfitShare',
  kind: 'mutation',
  path: 'copy.setProfitShare',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: { 'trade.copy_pnl_fee_forbidden': 'FORBIDDEN' },
  input: NO_INPUT,
  output: refusedAlwaysAnswer,
  samples: [{ verdict: 'accept' }],
});

export const TRADE_COPY_SET_MAX_RATIO = defineProcedure({
  ...base,
  name: 'trade.copy.setMaxRatio',
  kind: 'mutation',
  path: 'copy.setMaxRatio',
  access: { caller: 'scope', scope: 'trade:write', module: 'trade' },
  refusals: { 'trade.copy_pnl_fee_forbidden': 'FORBIDDEN' },
  input: NO_INPUT,
  output: refusedAlwaysAnswer,
  samples: [{ verdict: 'accept' }],
});
