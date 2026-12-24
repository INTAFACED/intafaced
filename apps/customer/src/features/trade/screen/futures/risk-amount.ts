import { useSyncExternalStore } from 'react';
import { compare, dec, SCALE, str, ZERO, type Scaled } from '../../../../data/decimal';
import { moneyUnit } from '../../venue/own-step';
import type { VenueAccountSummary } from '../../venue-api';

const SETTING = 'intafaced.desk.risk-amount.v1';
const FIRST_RISK = '200';
const WHOLE = 100n * SCALE;
const CENT = SCALE / 100n;

/** The part of the account a risk asks for, as a percentage. Null when it is an amount, or nothing that can be read. */
export function riskShare(text: string): Scaled | null {
  const typed = text.trim();
  return typed.endsWith('%') ? dec(typed.slice(0, -1).trim()) : null;
}

export const isRiskAmount = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > 20) return false;
  const share = riskShare(value);
  return share === null ? (dec(value) ?? ZERO) > ZERO : share > ZERO && share <= WHOLE;
};

export type Risked =
  /** `of`: what a percentage was counted from. */
  | { readonly ok: true; readonly amount: string; readonly share: string | null; readonly of: string | null }
  | {
      readonly ok: false;
      readonly reason: 'no_risk' | 'unreadable' | 'share_over' | 'share_unread' | 'share_unknown' | 'share_asset' | 'share_none';
    };

type Account = Pick<VenueAccountSummary, 'equity' | 'whole'> & { readonly asset: string };

/** Null: the venue names no figure for the whole of this kind of account. */
export const worthOf = ({ equity, whole }: Pick<VenueAccountSummary, 'equity' | 'whole'>): string | null =>
  whole === undefined ? equity : whole.known ? whole.value : null;

/** What a typed risk is in money. A percentage is of the whole account's value, down to the cent, not of what is free to trade. */
export function riskedIn(text: string, account: Account | null, quote: string): Risked {
  const typed = text.trim();
  if (typed === '') return { ok: false, reason: 'no_risk' };
  const share = riskShare(typed);
  if (share === null) {
    const amount = dec(typed);
    if (amount === null) return { ok: false, reason: 'unreadable' };
    return amount > ZERO ? { ok: true, amount: str(amount), share: null, of: null } : { ok: false, reason: 'no_risk' };
  }
  if (share <= ZERO) return { ok: false, reason: 'no_risk' };
  if (compare(share, WHOLE) > 0) return { ok: false, reason: 'share_over' };
  if (!account) return { ok: false, reason: 'share_unread' };
  const worth = dec(worthOf(account));
  if (worth === null) return { ok: false, reason: 'share_unknown' };
  if (moneyUnit(account.asset) !== quote) return { ok: false, reason: 'share_asset' };
  const amount = worth <= ZERO ? ZERO : ((worth * share) / WHOLE / CENT) * CENT;
  return amount > ZERO ? { ok: true, amount: str(amount), share: `${str(share)}%`, of: str(worth) } : { ok: false, reason: 'share_none' };
}

const heard = new Set<() => void>();
/** Set only while the device can't keep the amount, so that this page still remembers it. */
let unkept: string | null = null;

function kept(): string {
  if (unkept !== null) return unkept;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(SETTING) ?? 'null');
    return isRiskAmount(stored) ? stored : FIRST_RISK;
  } catch {
    return FIRST_RISK;
  }
}
function keep(risk: string): void {
  try {
    localStorage.setItem(SETTING, JSON.stringify(risk));
    unkept = null;
  } catch {
    unkept = risk;
  }
  for (const hear of heard) hear();
}
function hearOf(changed: () => void): () => void {
  const elsewhere = (event: StorageEvent) => {
    if (event.key === SETTING) changed();
  };
  heard.add(changed);
  window.addEventListener('storage', elsewhere);
  return () => {
    heard.delete(changed);
    window.removeEventListener('storage', elsewhere);
  };
}

/** What this person last chose to risk on a trade: one value for the chart, the ticket and every tab, kept on this device. */
export const useRiskAmount = (): readonly [string, (risk: string) => void] => [useSyncExternalStore(hearOf, kept, () => FIRST_RISK), keep];
