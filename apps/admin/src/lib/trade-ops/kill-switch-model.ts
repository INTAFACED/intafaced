import type { AuditEntry, ControlPlaneState, KillSwitchSnapshot } from '@/lib/control-plane-contract';
import { ok, refused, unknown, type Outcome } from './outcome';

const TRADE_MODULE = 'trade' as const;

export type TradeSwitchState =
  | {
      readonly stopped: false;
      readonly reason: null;
      readonly since: string | null;
      readonly by: string | null;
      readonly confirmedBy: string | null;
    }
  | {
      readonly stopped: true;
      readonly reason: string;
      readonly since: string | null;
      readonly by: string | null;
      readonly confirmedBy: string | null;
    };

export function killStateOutcome(state: ControlPlaneState, asOf: string = new Date().toISOString()): Outcome<KillSwitchSnapshot> {
  const detail = state.detail ?? 'The kill switch state was not read.';
  switch (state.status) {
    case 'reachable':
      return ok(state.snapshot, asOf);
    case 'unconfigured':
      return refused(state.code ?? 'admin.kill_unconfigured', detail, state.httpStatus ?? 503, null, asOf);
    case 'refused':
      return refused(state.code ?? 'admin.kill_read_refused', detail, state.httpStatus ?? 403, null, asOf);
    default:
      return unknown(detail, asOf);
  }
}

function auditNewestFirst(audit: readonly AuditEntry[]): AuditEntry[] {
  return [...audit].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function tradeAudit(snapshot: KillSwitchSnapshot): AuditEntry[] {
  return auditNewestFirst(snapshot.audit.filter((e) => e.module === TRADE_MODULE));
}

export function tradeSwitchState(snapshot: KillSwitchSnapshot): TradeSwitchState {
  const stopped = snapshot.disabledModules.includes(TRADE_MODULE);
  const lastChange = tradeAudit(snapshot).find((e) => e.changed && e.next === stopped) ?? null;
  const common = { since: lastChange?.at ?? null, by: lastChange?.actor ?? null, confirmedBy: lastChange?.confirmOperatorId ?? null };
  if (!stopped) return { stopped: false, reason: null, ...common };
  return { stopped: true, reason: snapshot.reasons[TRADE_MODULE] ?? '', ...common };
}

export const TRADE_ALWAYS_ALLOWED = [
  'Reads (GET), such as open orders and balances',
  'DELETE /api/v1/orders and /api/v1/orders/:id (cancel)',
  'POST /api/v1/positions/:id/close and POST /api/v1/futures/positions/close-all (close futures). DELETE /api/v1/positions/:id does not close.',
] as const;

export interface SwitchExplainer {
  readonly name: string;
  readonly stops: string;
  readonly doesNotStop: string;
}

export const SWITCH_EXPLAINERS: readonly SwitchExplainer[] = [
  {
    name: 'Kill switch (this room)',
    stops: 'New order placement on the whole trade module, for everyone, at the edge.',
    doesNotStop: 'Cancels and reads. It does not touch identity, the ledger or any single account.',
  },
  {
    name: 'Trading restriction (one account)',
    stops: 'New trading by one account, applied per account in Freezes & approvals.',
    doesNotStop: 'Any other account. It does not switch off the trade module and is not a kill switch.',
  },
  {
    name: 'Identity freeze (one account)',
    stops: 'Whatever svc-identity blocks for one account when it freezes it.',
    doesNotStop: 'The trade module for everyone else. It is decided in identity, not in this room, and is not a kill switch.',
  },
  {
    name: 'Ledger posting freeze',
    stops: 'All value movement platform-wide (admin:treasury, svc-ledger).',
    doesNotStop: 'The trade module switch. It needs its own authority (admin:treasury) and is not in this room.',
  },
];
