import type { Sql } from 'postgres';
import {
  ACCOUNT_ACTIONS,
  type AccountAction,
  type AccountRestriction,
  type AccountStatus,
  type AccountStatusReason,
} from '@intafaced/contracts/identity-account-status';
import { KYC_CAPABILITIES, type KycCapability } from '@intafaced/contracts/identity-kyc-capabilities';
import type { KycCapabilityMap } from '../kyc/capabilities.js';
import type { KycRejectReasons } from '../kyc/cases.js';

const BLOCKS = {
  staff_freeze: [...ACCOUNT_ACTIONS],
  closed: [...ACCOUNT_ACTIONS],
  closing: ['trade'],
  self_freeze: ['create_api_key', 'trade'],
  security_lock: [
    'change_password',
    'change_signin_methods',
    'reset_password',
    'reset_second_factor',
    'add_recovery_keys',
    'add_withdrawal_address',
    'withdraw_to_address',
  ],
  trading_restricted: ['trade'],
  capability_off: ['request_level_with_switched_off_capability'],
} as const satisfies Record<AccountRestriction['kind'] | 'closing', readonly AccountAction[]>;

type UserRow = {
  status: 'active' | 'frozen' | 'closed';
  closed_reason: AccountStatusReason | null;
  customer_closed_at: Date | null;
  close_grace_until: Date | null;
};
type FreezeRow = { reason: string; since: Date; lift_asked_at: Date | null; available_at: Date | null };
type LockRow = { set_by: 'self' | 'support'; locked_at: Date; unlocks_at: Date | null };
type TradingRow = { restricted: true; reason_code: string | null };
type CapabilityRow = { capability: KycCapability; reason_code: string; at: Date };

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export class AccountStatusDesk {
  constructor(
    private readonly sql: Sql,
    private readonly selfFreezeLiftWaitSeconds: number | undefined,
    private readonly capabilityReasons: KycRejectReasons,
    private readonly capabilityMap: KycCapabilityMap,
    private readonly tradingReasons: KycRejectReasons = new Map(),
  ) {}

  async read(userId: string, view: 'owner' | 'staff'): Promise<AccountStatus | null> {
    const wait = this.selfFreezeLiftWaitSeconds ?? null;
    const [[user], [freeze], [lock], [trading], capabilities] = await Promise.all([
      this.sql<UserRow[]>`
        SELECT status, closed_reason, close_grace_until,
          (SELECT MAX(finalized_at) FROM account_closures c WHERE c.user_id = users.id AND c.status = 'closed') AS customer_closed_at
        FROM users WHERE id = ${userId}`,
      this.sql<FreezeRow[]>`
        SELECT reason, since, lift_asked_at,
          CASE WHEN reason = 'compromise' THEN lift_asked_at ELSE since END + make_interval(secs => ${wait}::int) AS available_at
        FROM account_self_freezes WHERE user_id = ${userId} AND state = 'frozen'`,
      this.sql<LockRow[]>`
        SELECT set_by, locked_at, unlocks_at FROM account_security_locks
        WHERE user_id = ${userId} AND state = 'locked' AND (unlocks_at IS NULL OR unlocks_at > now())`,
      this.sql<TradingRow[]>`SELECT restricted, reason_code FROM trading_restrictions WHERE user_id = ${userId} AND restricted`,
      this.sql<CapabilityRow[]>`SELECT capability, reason_code, at FROM kyc_capabilities WHERE user_id = ${userId} AND state = 'inactive'`,
    ]);
    if (!user) return null;
    const restrictions: AccountRestriction[] = [];
    const closedCode = user.closed_reason ?? (user.customer_closed_at ? 'customer_request' : null);
    const ownCode = view === 'owner' && closedCode === 'fraud' ? null : closedCode;
    if (user.status === 'closed')
      restrictions.push({
        kind: 'closed',
        reasonCode: ownCode,
        since: user.closed_reason ? null : iso(user.customer_closed_at),
        blocks: [...BLOCKS.closed],
        lift: { by: 'staff' },
        capability: null,
        owner: null,
      });
    else if (user.close_grace_until)
      restrictions.push({
        kind: 'closed',
        reasonCode: ownCode,
        since: null,
        blocks: [...BLOCKS.closing],
        lift: { by: 'staff' },
        capability: null,
        owner: null,
        graceUntil: user.close_grace_until.toISOString(),
      });
    if (user.status === 'frozen')
      restrictions.push({
        kind: 'staff_freeze',
        reasonCode: null,
        since: null,
        blocks: [...BLOCKS.staff_freeze],
        lift: { by: 'staff' },
        capability: null,
        owner: null,
      });
    if (freeze)
      restrictions.push({
        kind: 'self_freeze',
        reasonCode: freeze.reason as AccountStatusReason,
        since: iso(freeze.since),
        blocks: [...BLOCKS.self_freeze],
        lift:
          freeze.reason === 'compromise'
            ? { by: 'owner_after_ask', askedAt: iso(freeze.lift_asked_at), availableAt: iso(freeze.available_at) }
            : { by: 'owner_after_wait', availableAt: iso(freeze.available_at) },
        capability: null,
        owner: null,
      });
    if (lock)
      restrictions.push({
        kind: 'security_lock',
        reasonCode: lock.set_by === 'self' ? 'set_by_you' : 'set_by_support',
        since: iso(lock.locked_at),
        blocks: [...BLOCKS.security_lock],
        lift: lock.set_by === 'self' ? { by: 'owner_unlock', endsAt: iso(lock.unlocks_at) } : { by: 'staff' },
        capability: null,
        owner: null,
      });
    if (trading) {
      const listed = trading.reason_code ? this.tradingReasons.get(trading.reason_code) : undefined;
      restrictions.push({
        kind: 'trading_restricted',
        reasonCode: null,
        since: null,
        blocks: [...BLOCKS.trading_restricted],
        lift: { by: 'staff' },
        capability: null,
        owner: trading.reason_code ? { code: trading.reason_code, text: listed?.reason ?? null, guidance: listed?.guidance ?? null } : null,
      });
    }
    for (const row of [...capabilities].sort((a, b) => KYC_CAPABILITIES.indexOf(a.capability) - KYC_CAPABILITIES.indexOf(b.capability))) {
      const listed = this.capabilityReasons.get(row.reason_code);
      const granted = [...this.capabilityMap.values()].some((own) => own.includes(row.capability));
      const blocks: AccountAction[] = [];
      if (row.capability === 'trade_crypto') blocks.push('trade');
      if (row.capability === 'transfer_crypto' || row.capability === 'transfer_fiat') blocks.push('withdraw_to_address');
      if (granted) blocks.push(...BLOCKS.capability_off);
      restrictions.push({
        kind: 'capability_off',
        reasonCode: null,
        since: iso(row.at),
        blocks,
        lift: { by: 'none' },
        capability: row.capability,
        owner: { code: row.reason_code, text: listed?.reason ?? null, guidance: listed?.guidance ?? null },
      });
    }
    const first = restrictions.find((r) => r.blocks.length > 0);
    const cannot = ACCOUNT_ACTIONS.flatMap((action) => {
      const by = restrictions.find((r) => r.blocks.includes(action));
      return by ? [{ action, kind: by.kind }] : [];
    });
    return {
      state: !first
        ? 'active'
        : first.kind === 'closed'
          ? 'closed'
          : first.kind === 'staff_freeze'
            ? 'frozen'
            : first.kind === 'self_freeze'
              ? 'frozen_self'
              : 'restricted',
      reasonCode: first?.reasonCode ?? null,
      since: first?.since ?? null,
      restrictions,
      canStill: ACCOUNT_ACTIONS.filter(
        (action) =>
          !cannot.some((c) => c.action === action) &&
          (action !== 'request_level_with_switched_off_capability' || restrictions.some((r) => r.kind === 'capability_off')),
      ),
      cannot,
    };
  }
}
