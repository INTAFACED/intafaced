import type { EventBus } from '@intafaced/events';
import type { CopySkipReason } from './skip-log.js';

export type CopyStopReason = 'follower' | 'lead_stopped' | 'risk_control' | 'permission_ended';

export interface CopyNotices {
  skipped(input: {
    followId: string;
    followerId: string;
    leaderId: string;
    leaderFillId: string;
    reason: CopySkipReason;
    at: Date;
  }): Promise<void>;
  stopped(input: {
    followId: string;
    followerId: string;
    leaderId: string;
    reason: CopyStopReason;
    closeOnly: boolean;
    at: Date;
  }): Promise<void>;
}

type ToldSkip = Exclude<CopySkipReason, 'not_lead_order' | 'paused' | 'stopped' | 'per_contract_cap' | 'daily_cap'>;
const SKIPS_TOLD: ReadonlySet<CopySkipReason> = new Set<ToldSkip>([
  'lead_stopped',
  'platform_paused',
  'risk_control',
  'insufficient_funds',
  'max_copy_total',
  'copy_slippage_exceeded',
  'position_closed',
  'refused',
]);

const isToldSkip = (reason: CopySkipReason): reason is ToldSkip => SKIPS_TOLD.has(reason);

type Warn = (message: string, fields: Record<string, string>) => void;

const defaultWarn: Warn = (message, fields) => console.warn(JSON.stringify({ level: 'warn', msg: message, ...fields }));

export function busCopyNotices(bus: Pick<EventBus, 'publish'>, warn: Warn = defaultWarn): CopyNotices {
  return {
    async skipped(input) {
      if (!isToldSkip(input.reason)) return;
      try {
        await bus.publish(
          'copySkipped',
          {
            followId: input.followId,
            followerId: input.followerId,
            leaderId: input.leaderId,
            leaderFillId: input.leaderFillId,
            reason: input.reason,
            skippedAt: input.at.toISOString(),
          },
          { idempotencyKey: `trade.copy.skipped:${input.followId}:${input.leaderFillId}` },
        );
      } catch (err) {
        warn('trade.copy.notice_unsent', { event: 'copy.skipped', followId: input.followId, error: String(err) });
      }
    },
    async stopped(input) {
      try {
        await bus.publish(
          'copyStopped',
          {
            followId: input.followId,
            followerId: input.followerId,
            leaderId: input.leaderId,
            reason: input.reason,
            closeOnly: input.closeOnly,
            stoppedAt: input.at.toISOString(),
          },
          { idempotencyKey: `trade.copy.stopped:${input.followId}:${input.closeOnly}` },
        );
      } catch (err) {
        warn('trade.copy.notice_unsent', { event: 'copy.stopped', followId: input.followId, error: String(err) });
      }
    },
  };
}

export const NO_COPY_NOTICES: CopyNotices = { skipped: async () => {}, stopped: async () => {} };
