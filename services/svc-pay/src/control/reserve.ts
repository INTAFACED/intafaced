import type { Sql } from 'postgres';
import { PAY_RESERVE_NOT_ENFORCED } from '@intafaced/contracts/merchant-control';
import { ControlError } from './errors.js';
import { effectiveReserve, loadMerchantControl } from './store.js';

export const RESERVE_NOT_ENFORCED = PAY_RESERVE_NOT_ENFORCED;

const UNWIRED = 'no ledger recipe books a merchant rolling reserve yet';

export function assertReserveMayBeConfigured(reserve: { rollingReserveBps: number | null; holdDays: number | null }): void {
  if (reserve.rollingReserveBps !== null || reserve.holdDays !== null) {
    throw new ControlError('pay.reserve_ledger_unwired', UNWIRED);
  }
}

export async function assertPayoutReserveWired(sql: Sql, merchantId: string): Promise<void> {
  let control;
  try {
    control = await loadMerchantControl(sql, merchantId);
  } catch (error) {
    if (missingControlTables(error)) return;
    throw error;
  }
  if (effectiveReserve(control) !== null) throw new ControlError('pay.reserve_ledger_unwired', UNWIRED);
}

function missingControlTables(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  if ((error as { code?: unknown }).code !== '42P01') return false;
  const message = error instanceof Error ? error.message : '';
  return message.includes('pay.control_merchant_profiles') || message.includes('pay.control_tiers');
}

export interface ReserveLedgerPort {
  hold(input: { settlementId: string; merchantId: string; assetCode: string; amount: string }): Promise<void>;
  release(input: { settlementId: string; merchantId: string; assetCode: string; amount: string }): Promise<void>;
}
