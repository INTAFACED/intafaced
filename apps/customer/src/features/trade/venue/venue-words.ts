/**
 * The venue's words and reads the venue parts share, with no drawing of their own: the venue's API, the "as of" text,
 * a word for a venue enum value, the settled order statuses and an action's outcome in words. `VenueKit.tsx` re-exports
 * each; the kit-drawn parts in `volt/` import them from here.
 */
import { useCallback, useMemo } from 'react';
import { usePreferences } from '../../../shared/preferences';
import { useSession } from '../../session';
import { venueApi, type LiquidationPrice, type MaybeKnown, type VenueApi } from '../venue-api';
import { publicVenueApi, useUnverified } from './public-reads';
import { venueCopy } from './venue-copy';
import { formatAmount, parseAmount } from '../../../shared/money';
import type { ActionResult } from './VenueKit';
import { dateTimeFormatter } from '@intafaced/i18n/display';

type T = ReturnType<typeof venueCopy.useCopy>['t'];

export function useVenueApi(): VenueApi {
  const { api } = useSession();
  const unverified = useUnverified();
  return useMemo(() => (unverified ? publicVenueApi(api) : venueApi(api)), [api, unverified]);
}

/** When something happened (a trade, an order, a liquidation), in the person's time zone. */
export function useEventTime(): (iso: string) => string {
  const { timeZone } = usePreferences();
  return useCallback(
    (iso: string) => {
      try {
        // The setting is a choice ('device', 'UTC', 'UTC+8'), not a zone name: the device's own clock unless one was
        // picked, which is then named (Intl refuses 'device', and the raw ISO string used to show in its place).
        const zone = timeZone === 'UTC' ? 'UTC' : timeZone === 'UTC+8' ? 'Etc/GMT-8' : undefined;
        const text = dateTimeFormatter({ timeZone: zone, dateStyle: 'medium', timeStyle: 'medium' }, 'en-GB').format(new Date(iso));
        return zone ? `${text} ${timeZone}` : text;
      } catch {
        return iso;
      }
    },
    [timeZone],
  );
}

/** How fresh a figure is: "As of" the time it was read. An event's own time is `useEventTime`. */
export function useAsOfText(): (iso: string) => string {
  const time = useEventTime();
  const { t } = venueCopy.useCopy();
  return useCallback((iso: string) => t('As of', { time: time(iso) }), [time, t]);
}

/**
 * The words for a figure the venue gives no value of: a liquidation price it gives none of, because the account's money
 * covers the position at this size, says so; any other figure is "not known", never 0. `Known` shows these, and a
 * sentence that holds such a figure takes them from here.
 */
export function unknownText(t: T, value: MaybeKnown<string> | LiquidationPrice): string {
  return 'none' in value && value.none ? t('Liquidation none') : t('Not known');
}

/** A figure the venue may not publish as text: its value as the venue gives it, or `unknownText`. */
export function knownText(t: T, value: MaybeKnown<string> | LiquidationPrice): string {
  return value.known ? value.value : unknownText(t, value);
}

/** A word from the copy for a venue enum value, or the value itself when the copy has none. */
export function word(t: T, prefix: string, value: string): string {
  const key = `${prefix}_${value}`;
  try {
    const out = (t as (k: string) => string)(key);
    return out && out !== key ? out : value;
  } catch {
    return value;
  }
}

/** The order statuses after which the venue does nothing more with an order. */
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

/**
 * The words for one action's result. An order's outcome names its status on the venue. `approval` marks the result of
 * the builder fee approval asked on an order's review: its answer names the approval and says the order is not sent
 * (it waits for its own Confirm), never "The venue accepted it."; `confirm` is the order's own button, named when given.
 */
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
      // The same client order id with a changed order (J-cex-spot-02 #5): refused at prepare, so nothing was signed.
      if (result.code === 'idempotency.conflict') return t('Outcome id conflict');
      // Our door holds a new order until the email is proved (J-identity-01 #8): our refusal, never the venue's.
      if (result.code === 'trade.email_proof_required') return t('Outcome email proof');
      // No trading session on this device (J-derivatives-05 #4): our refusal, never the venue's.
      if (result.code === 'trade.venue_session_needed') return result.message;
      return result.beforeWallet && /step_up/.test(result.code ?? '')
        ? t('Outcome step up', { detail: result.message })
        : t('Outcome refused', { detail: result.message });
    case 'outcome': {
      const o = result.outcome;
      if (approval) {
        if (!o.accepted) return t('Outcome fee refused', { detail: o.refusal.detail });
        const main = approval.confirm ? t('Outcome fee approved', { confirm: approval.confirm }) : t('Outcome fee approved plain');
        return result.reused ? `${main} ${t('Outcome reused')}` : main;
      }
      if (!o.accepted) return t('Outcome refused', { detail: o.refusal.detail });
      const status = o.order?.status;
      const part = o.order ? partialEnd(o.order) : null;
      const main = part
        ? t('Outcome part filled', part)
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
