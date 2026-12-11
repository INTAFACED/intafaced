import type { AccountRef } from './types.js';
import { LedgerError } from './types.js';

export const CUSTODY_LAYER_STATES = ['on', 'off'] as const;
export type CustodyLayerState = (typeof CUSTODY_LAYER_STATES)[number];

export const CUSTODY_LAYER_OFF_CODE = 'ledger.custody_layer_off';

const MERCHANT_MONEY_PREFIXES = ['pay:clearing:', 'pay:proceeds:'] as const;

export function isCustomerBalanceAccount(ref: Pick<AccountRef, 'ownerType' | 'ownerId'>): boolean {
  if (ref.ownerType === 'user' || ref.ownerType === 'subaccount') return true;
  if (ref.ownerType === 'module') return MERCHANT_MONEY_PREFIXES.some((p) => ref.ownerId.startsWith(p));
  return false;
}

export function movesCustomerBalance(entries: readonly { readonly account: Pick<AccountRef, 'ownerType' | 'ownerId'> }[]): boolean {
  return entries.some((e) => isCustomerBalanceAccount(e.account));
}

export class CustodyLayerOffError extends LedgerError {
  constructor(
    readonly module: string,
    readonly reason: string,
  ) {
    super(
      `The custodial layer is switched off: ${module}/${reason} would move a customer balance in INTAFACED's ledger, ` +
        'and INTAFACED holds no customer money (OWNER 226). Nothing was posted.',
      CUSTODY_LAYER_OFF_CODE,
    );
    this.name = 'CustodyLayerOffError';
  }
}

export function parseCustodyLayer(raw: string | undefined | null): CustodyLayerState {
  if (raw === undefined || raw === null || raw.trim() === '') return 'off';
  const v = raw.trim().toLowerCase();
  if (v === 'on' || v === 'off') return v;
  throw new Error(`LEDGER_CUSTODY_LAYER must be "on" or "off", got "${raw}"`);
}

export type OwnOrderBookAnswer = { readonly enabled: boolean } | { readonly refusal: string };

export function resolveOwnOrderBook(flag: string, asked: boolean | undefined, custody: CustodyLayerState): OwnOrderBookAnswer {
  if (asked === undefined) return { enabled: custody === 'on' };
  if (asked && custody === 'off') {
    return {
      refusal:
        `${flag} is on but LEDGER_CUSTODY_LAYER is off: our own order book settles every fill in our ledger as customer ` +
        'money, which INTAFACED does not hold with the custodial layer off. Leave the switch unset or set it off, or turn ' +
        'the custodial layer on (the TEST journeys marked Later: custody).',
    };
  }
  return { enabled: asked };
}
