import { createContext, useCallback, useContext, useMemo } from 'react';
import { num } from '../../../data/figures';
import type { ApiClient } from '../../../shared/api';
import { usePreferences } from '../../../shared/preferences';
import { stamp } from '../../../shared/time';
import { useSession } from '../../session';
import { venueApi, type LiquidationPrice, type MaybeKnown, type VenueApi } from '../venue-api';
import { publicVenueApi, useUnverified } from './public-reads';
import { venueCopy } from './venue-copy';
import { formatAmount, parseAmount } from '../../../shared/money';
import { SESSION_NEEDED, type ActionResult } from './send-action';
import { ORDER_NOT_SENT } from './send-memory';
import { entryKindOf } from './waiting-entry';
import { namesIn } from './desk-name';

type T = ReturnType<typeof venueCopy.useCopy>['t'];

export const VenueApiContext = createContext<VenueApi | null>(null);

/** What the signed-in person calls our services with. Null where a page stands without a sign-in of its own. */
export function useSessionApi(): ApiClient | null {
  try {
    return useSession().api;
  } catch {
    return null;
  }
}

export function useVenueApi(): VenueApi {
  const override = useContext(VenueApiContext);
  const unverified = useUnverified();
  const api = useSessionApi();
  return useMemo(() => {
    if (override) return override;
    if (!api) throw new Error('SessionProvider is required');
    return unverified ? publicVenueApi(api) : venueApi(api);
  }, [override, api, unverified]);
}

export function useEventTime(): (iso: string) => string {
  const { timeZone } = usePreferences();
  return useCallback((iso: string) => stamp(iso, timeZone, Date.now(), true), [timeZone]);
}

export function useAsOfText(): (iso: string) => string {
  const time = useEventTime();
  const { t } = venueCopy.useCopy();
  return useCallback((iso: string) => t('As of', { time: time(iso) }), [time, t]);
}

export function unknownText(t: T, value: MaybeKnown<string> | LiquidationPrice): string {
  return 'none' in value && value.none ? t('Liquidation none') : t('Not known');
}

export function knownText(t: T, value: MaybeKnown<string> | LiquidationPrice): string {
  return value.known ? value.value : unknownText(t, value);
}

export function word(t: T, prefix: string, value: string): string {
  const key = `${prefix}_${value}`;
  try {
    const out = (t as (k: string) => string)(key);
    return out && out !== key ? out : value;
  } catch {
    return value;
  }
}

export const SETTLED_STATUSES: readonly string[] = ['filled', 'canceled', 'rejected', 'expired'];

const STATUSES_ENDING_UNFILLED_PART_CANCELLED: ReadonlySet<string> = new Set(['filled', 'canceled', 'expired']);

export function partialEnd(order: {
  status: string;
  amount?: string;
  filled?: string;
}): { filled: string; amount: string; unfilled: string } | null {
  if (!STATUSES_ENDING_UNFILLED_PART_CANCELLED.has(order.status)) return null;
  if (typeof order.amount !== 'string' || typeof order.filled !== 'string') return null;
  const amount = parseAmount(order.amount);
  const filled = parseAmount(order.filled);
  if (filled <= 0n || filled >= amount) return null;
  return { filled: order.filled, amount: order.amount, unfilled: formatAmount(amount - filled) };
}

const OUR_VENUE_CODES: ReadonlySet<string> = new Set([
  'trade.venue.venue_down',
  'trade.venue.price_outside_protection',
  'trade.venue.spread_too_wide',
  'trade.venue.withdraw_own_wallet_only',
]);

/** "The venue refused it" stands only before a refusal we know to be the venue's. A venue that gave no answer, our own services and anything in between speak for themselves. */
export function refusedText(t: T, code: string | null | undefined, message: string): string {
  if (code === 'auth.required') return t('Outcome sign in renewed');
  const theirs = !!code?.startsWith('trade.venue.') && !OUR_VENUE_CODES.has(code);
  return theirs ? t('Outcome refused', { detail: message }) : message;
}

export function outcomeText(t: T, result: ActionResult, approval?: { confirm?: string }): string {
  switch (result.kind) {
    case 'rejected':
      return t('Outcome rejected wallet');
    case 'waiting':
      return t('Outcome waiting');
    case 'wallet_failed':
      return t('Outcome wallet failed', { message: result.message });
    case 'unknown':
      if (approval) return t('Outcome fee unknown');
      return t(result.cancel ? 'Outcome unknown cancel' : 'Outcome unknown');
    case 'refused':
      if (result.code === 'idempotency.conflict') return t('Outcome id conflict');
      if (result.code === 'trade.email_proof_required') return t('Outcome email proof');
      if (result.code === SESSION_NEEDED || ORDER_NOT_SENT.has(result.code ?? '')) return result.message;
      return result.beforeWallet && /step_up/.test(result.code ?? '')
        ? t('Outcome step up', { detail: result.message })
        : refusedText(t, result.code, result.message);
    case 'outcome': {
      const o = result.outcome;
      if (approval) {
        if (!o.accepted) return t('Outcome fee refused', { detail: o.refusal.detail });
        const main = approval.confirm ? t('Outcome fee approved', { confirm: approval.confirm }) : t('Outcome fee approved plain');
        return result.reused ? `${main} ${t('Outcome reused')}` : main;
      }
      if (!o.accepted) return t('Outcome refused', { detail: namesIn(o.refusal.detail) });
      const status = o.order?.status;
      const part = o.order ? partialEnd(o.order) : null;
      const waits = o.order?.trigger?.state === 'waiting' && status === 'open' ? entryKindOf(o.order) : null;
      const main = part
        ? t('Outcome part filled', part)
        : waits
          ? t('Outcome entry waits', { kind: word(t, 'type', waits), price: num.exact(o.order?.trigger?.price) })
          : status === 'open'
            ? t('Outcome open')
            : status === 'filled'
              ? t('Outcome filled')
              : status === 'partially_filled'
                ? t('Outcome partly')
                : status === 'canceled'
                  ? t('Outcome cancelled')
                  : t('Outcome done');
      return result.reused ? `${main} ${t('Outcome reused')}` : main;
    }
  }
}
