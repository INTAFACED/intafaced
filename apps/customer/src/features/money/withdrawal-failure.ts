import type { WithdrawalRecord } from './withdrawal-reads';

const WITHDRAWAL_CANCELED_CODE = 'withdrawal.canceled';

const ROUTE_CODES = new Set([
  'rail.unhealthy',
  'rail.marked_down',
  'rail.health_stale',
  'rail.probe_failed',
  'rail.rpc_unset',
  'rail.sandbox_only',
  'rail.down',
  'rail.unavailable',
  'rail.timeout',
  'rail.auth_failed',
]);

export type FailureWord = 'failRefused' | 'failRoute' | 'failDropped' | 'failOther' | 'failBack' | 'failCanceled' | 'failChecking';

export function failureWords(status: WithdrawalRecord['status'], code: string): readonly FailureWord[] {
  if (code === WITHDRAWAL_CANCELED_CODE) return ['failCanceled'];
  if (status !== 'failed') return ['failChecking'];
  const reason: FailureWord =
    code === 'rail.refused'
      ? 'failRefused'
      : code === 'custody.dropped_by_chain'
        ? 'failDropped'
        : ROUTE_CODES.has(code)
          ? 'failRoute'
          : 'failOther';
  return [reason, 'failBack'];
}
