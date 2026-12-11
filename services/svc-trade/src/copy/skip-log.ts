import { LedgerError, refusedWith } from '@intafaced/ledger-client';
import { VenueRefusalError } from '@intafaced/venue-contracts';
import { TradingControlError } from '../controls/trading-controls.js';
import { TradeError } from '../spot/types.js';
import { AgentAccountError } from '../venue/agent-account.js';
import { AgentVenueRefusal } from '../venue/agent-orders.js';
import { isFinalRefusal } from '../venue/refusal-finality.js';
import { UserVenueDoorError } from '../venue/user-venue-door.js';
import { CopyCloseError } from './copy-close-errors.js';
import { CopyError } from './errors.js';
import type { MirrorEventLog } from './mirror-events.js';

const COPY_SKIP_REASONS = [
  'paused',
  'stopped',
  'lead_stopped',
  'platform_paused',
  'risk_control',
  'insufficient_funds',
  'max_copy_total',
  'per_contract_cap',
  'daily_cap',
  'copy_slippage_exceeded',
  'position_closed',
  'not_lead_order',
  'refused',
] as const;
export type CopySkipReason = (typeof COPY_SKIP_REASONS)[number];

const BY_COPY_CODE: Partial<Record<string, CopySkipReason>> = {
  'trade.copy_paused': 'paused',
  'trade.copy_stopped': 'stopped',
  'trade.copy_detached': 'stopped',
  'trade.copy_session_key_missing': 'stopped',
  'trade.copy_session_key_revoked': 'stopped',
  'trade.copy_key_expired': 'stopped',
  'trade.copy_leader_suspended': 'lead_stopped',
  'trade.copy_leader_delisted': 'lead_stopped',
  'trade.copy_paused_by_platform': 'platform_paused',
  'trade.copy_drawdown_stop': 'risk_control',
  'trade.copy_concurrency_exceeded': 'risk_control',
  'trade.copy_limit_unevaluable': 'risk_control',
  'trade.copy_limit_missing': 'risk_control',
  'trade.copy_cap_exceeded': 'max_copy_total',
  'trade.copy_market_cap_reached': 'per_contract_cap',
  'trade.copy_daily_cap_reached': 'daily_cap',
  'trade.copy_slippage_exceeded': 'copy_slippage_exceeded',
  'trade.copy_reserve_exceeds_balance': 'insufficient_funds',
  'trade.copy_position_closed': 'position_closed',
  'trade.copy_not_lead_order': 'not_lead_order',
};

const BY_ACCOUNT_CODE: Partial<Record<string, CopySkipReason>> = {
  'agents.order_size_cap_exceeded': 'max_copy_total',
  'agents.order_cap_exceeded': 'max_copy_total',
  'agents.account_cap_exceeded': 'max_copy_total',
  'agents.daily_loss_cap_reached': 'risk_control',
  'agents.daily_loss_uncounted': 'risk_control',
  'trade.daily_loss_limit_reached': 'risk_control',
  'trade.daily_loss_unreadable': 'risk_control',
  'trade.cool_down_active': 'risk_control',
  'trade.cool_down_unreadable': 'risk_control',
  'trade.account_restricted': 'risk_control',
  'trade.account_frozen_self': 'risk_control',
};

const BY_LEDGER_CODE: Partial<Record<string, CopySkipReason>> = {
  'ledger.insufficient_funds': 'insufficient_funds',
};

export function copySkipReasonFor(err: unknown): CopySkipReason {
  if (err instanceof LedgerError) return BY_LEDGER_CODE[err.code] ?? 'refused';
  if (err instanceof TradingControlError) return 'risk_control';
  if (err instanceof CopyError || err instanceof CopyCloseError || err instanceof TradeError) {
    return BY_COPY_CODE[err.code] ?? 'refused';
  }
  if (err instanceof AgentVenueRefusal || err instanceof VenueRefusalError) {
    return err.refusal.code === 'insufficient_balance' ? 'insufficient_funds' : 'refused';
  }
  if (err instanceof AgentAccountError || err instanceof UserVenueDoorError) return BY_ACCOUNT_CODE[err.code] ?? 'refused';
  return 'refused';
}

export function isCopySkipRefusal(err: unknown): boolean {
  return (
    err instanceof CopyError ||
    err instanceof CopyCloseError ||
    err instanceof TradingControlError ||
    err instanceof TradeError ||
    refusedWith(err, ['ledger.insufficient_funds']) ||
    isFinalRefusal(err)
  );
}

export function recordCopySkip(
  events: MirrorEventLog,
  input: { followId: string; leaderFillId: string; reason: CopySkipReason; at: Date },
): Promise<'inserted' | 'replay'> {
  return events.append({ followId: input.followId, leaderFillId: input.leaderFillId, kind: 'skipped', code: input.reason, at: input.at });
}

export type CopySkipRow = { readonly leaderFillId: string; readonly reason: CopySkipReason; readonly at: Date };

export const COPY_SKIP_LOG_LIMIT = 100;

export function asCopySkipReason(code: string | null): CopySkipReason {
  return (COPY_SKIP_REASONS as readonly string[]).includes(code ?? '') ? (code as CopySkipReason) : 'refused';
}
