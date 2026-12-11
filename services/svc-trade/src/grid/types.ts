import type { Amount } from '@intafaced/ledger-client';
import type { AlgoPlaceGrant } from '../algo/durable-principal.js';
import type { GridLevelPlan } from './plan.js';

export type GridStatus = 'initializing' | 'running' | 'paused_range' | 'initialization_failed' | 'stopped';

export interface GridBot {
  readonly botId: string;
  readonly userId: string;
  readonly clientRequestId: string;
  readonly requestHash: string;
  readonly marketId: string;
  readonly symbol: string;
  readonly baseAsset: string;
  readonly quoteAsset: string;
  readonly lowerPrice: Amount;
  readonly upperPrice: Amount;
  readonly gridCount: number;
  readonly investment: Amount;
  readonly levels: readonly GridLevelPlan[];
  readonly reinitCount: number;
  readonly exitBelow: Amount | null;
  readonly exitAbove: Amount | null;
  readonly status: GridStatus;
  readonly statusReason: string | null;
  readonly placeGrant: AlgoPlaceGrant;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface GridReserve {
  readonly reserveKey: string;
  readonly botId: string;
  readonly userId: string;
  readonly asset: string;
  readonly amount: Amount;
  readonly heldAt: Date;
  readonly releasedAt: Date | null;
}

export type GridOrderStatus = 'open' | 'filled' | 'partial' | 'cancelled';

export interface GridOrder {
  readonly clientOrderId: string;
  readonly botId: string;
  readonly levelIndex: number;
  readonly side: 'buy' | 'sell';
  readonly cycle: number;
  readonly orderId: string;
  readonly price: Amount;
  readonly qty: Amount;
  readonly holdAmount: Amount;
  readonly status: GridOrderStatus;
  readonly pairProfit: Amount | null;
  readonly placedAt: Date;
  readonly closedAt: Date | null;
}

export const gridReserveKey = (botId: string): string => `bots.grid.reserve:${botId}`;
export const gridBusinessId = (botId: string): string => `grid:${botId}`;
export const gridClientOrderId = (botId: string, level: number, side: 'buy' | 'sell', cycle: number): string =>
  `grid:${botId}:${level}:${side === 'buy' ? 'b' : 's'}${cycle}`;

export interface GridWithdrawal {
  readonly withdrawalId: string;
  readonly botId: string;
  readonly userId: string;
  readonly requestId: string;
  readonly requestHash: string;
  readonly asset: string;
  readonly amount: Amount;
  readonly profitBefore: Amount;
  readonly profitAfter: Amount;
  readonly reserveBefore: Amount;
  readonly reserveAfter: Amount;
  readonly dailyCap: Amount;
  readonly capUsed: Amount;
  readonly capRemaining: Amount;
  readonly stepUpEventId: string;
  readonly appliedAt: Date;
}

export const gridWithdrawalKey = (botId: string, requestId: string): string => `bots.grid.withdraw:${botId}:${requestId}`;

export interface GridTopUp {
  readonly topUpId: string;
  readonly botId: string;
  readonly userId: string;
  readonly requestId: string;
  readonly requestHash: string;
  readonly asset: string;
  readonly amount: Amount;
  readonly investmentBefore: Amount;
  readonly investmentAfter: Amount;
  readonly freeBefore: Amount;
  readonly appliedAt: Date;
}

export const gridTopUpKey = (botId: string, requestId: string): string => `bots.grid.topup:${botId}:${requestId}`;
