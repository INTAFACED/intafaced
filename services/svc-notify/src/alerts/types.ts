import type { AlertPlan } from './owner-values.js';
import {
  type SourcedAlertKind,
  SOURCED_ALERT_KINDS,
  type AlertCondition,
  ALERT_CONDITIONS,
  EXTRA_CONDITIONS,
  type AlertFrequency,
  type AlertPriceSource,
  ALERT_PRICE_SOURCES,
  ALERT_OUT_CHANNELS,
  type UnpublishedAlertKind,
  UNPUBLISHED_ALERT_KINDS,
} from '@intafaced/contracts/notify-call-schemas';
import type { AlertMarket } from '@intafaced/contracts/notify-room';

export type AlertKind = SourcedAlertKind | 'portfolio' | UnpublishedAlertKind;

export function isSourcedAlertKind(kind: string | undefined): kind is SourcedAlertKind {
  return (SOURCED_ALERT_KINDS as readonly string[]).includes(kind ?? '');
}

export const ALERT_PORTFOLIO_VIEW_UNPUBLISHED = 'alert.portfolio_view_unpublished' as const;

export const ALERT_KIND_UNPUBLISHED = 'alert.kind_unpublished' as const;

export const ALERTS_WHALE_MARK_DARK = 'alerts.whale_mark_dark' as const;

export class AlertKindUnpublishedError extends Error {
  readonly code: typeof ALERT_KIND_UNPUBLISHED = ALERT_KIND_UNPUBLISHED;
  readonly alertKind: UnpublishedAlertKind;
  constructor(alertKind: UnpublishedAlertKind) {
    super(`${ALERT_KIND_UNPUBLISHED}: ${alertKind} has no sourced series`);
    this.name = 'AlertKindUnpublishedError';
    this.alertKind = alertKind;
  }
}

export function isUnpublishedAlertKind(kind: string | undefined): kind is UnpublishedAlertKind {
  return (UNPUBLISHED_ALERT_KINDS as readonly string[]).includes(kind ?? '');
}

export type CreateUnpublishedAlertInput = {
  readonly kind: UnpublishedAlertKind;
  readonly userId: string;
};

export class AlertPortfolioUnpublishedError extends Error {
  readonly code: typeof ALERT_PORTFOLIO_VIEW_UNPUBLISHED = ALERT_PORTFOLIO_VIEW_UNPUBLISHED;
  constructor(detail = 'ledger portfolio view unpublished — notify holds no balance') {
    super(`${ALERT_PORTFOLIO_VIEW_UNPUBLISHED}: ${detail}`);
    this.name = 'AlertPortfolioUnpublishedError';
  }
}

/**
 * Create a portfolio watch — zero money fields on purpose.
 * Create always throws `AlertPortfolioUnpublishedError`; nothing is stored.
 */
export type CreatePortfolioAlertInput = {
  readonly kind: 'portfolio';
  readonly userId: string;
};

export type AlertDirection = 'above' | 'below';

export type AlertStatus = 'active' | 'fired' | 'cancelled' | 'expired' | 'stopped';

export type AlertStopReason = 'burst';

export type AlertPriceSide = Exclude<AlertPriceSource, 'mark'>;
export function isAlertPriceSource(source: unknown): source is AlertPriceSource {
  return typeof source === 'string' && (ALERT_PRICE_SOURCES as readonly string[]).includes(source);
}

export const NOTIFY_PRICE_SOURCE_UNAVAILABLE = 'notify.price_source_unavailable' as const;

export type AlertSide = 'below' | 'at_or_above';

export function isCrossingCondition(condition: AlertCondition): boolean {
  return condition === 'crossing' || condition === 'crossing_up' || condition === 'crossing_down';
}

export function directionOfCondition(condition: AlertCondition): AlertDirection {
  return condition === 'less_than' || condition === 'crossing_down' ? 'below' : 'above';
}

export function conditionOfDirection(direction: AlertDirection): AlertCondition {
  return direction === 'above' ? 'greater_than' : 'less_than';
}

export type AlertMarketKind = AlertMarket['kind'];

export function marketKindOf(alert: Pick<PriceAlert, 'marketKind'>): AlertMarketKind {
  return alert.marketKind ?? 'ours';
}

export function alertMarketOf(alert: Pick<PriceAlert, 'marketId' | 'marketKind'>): AlertMarket {
  return marketKindOf(alert) === 'venue' ? { kind: 'venue', symbol: alert.marketId } : { kind: 'ours', marketId: alert.marketId };
}

export type PriceAlert = {
  readonly id: string;
  readonly userId: string;
  readonly marketId: string;
  readonly marketKind?: AlertMarketKind;
  readonly kind: SourcedAlertKind;
  readonly direction: AlertDirection;
  readonly targetPrice: string;
  readonly status: AlertStatus;
  readonly firedAt: Date | null;
  readonly createdAt: Date;
  readonly condition: AlertCondition;
  readonly name: string | null;
  readonly message: string | null;
  readonly expiresAt: Date | null;
  readonly lastSide: AlertSide | null;
  readonly frequency: AlertFrequency;
  readonly fireCount: number;
  readonly lastFiredAt: Date | null;
  readonly stopReason: AlertStopReason | null;
  readonly burstStartedAt: Date | null;
  readonly burstCount: number;
  readonly extras: readonly AlertExtra[];
  readonly updatedAt: Date;
  readonly source: AlertPriceSource;
  readonly channels: readonly AlertOutChannel[] | null;
  readonly webhookUrl: string | null;
};

export type AlertOutChannel = (typeof ALERT_OUT_CHANNELS)[number];

export type AlertExtra = { readonly condition: (typeof EXTRA_CONDITIONS)[number]; readonly targetPrice: string };

export type AlertEdit = {
  readonly targetPrice?: string;
  readonly condition?: AlertCondition;
  readonly name?: string | null;
  readonly message?: string | null;
  readonly expiresAt?: Date | null;
  readonly extras?: readonly AlertExtra[];
  readonly frequency?: AlertFrequency;
  readonly source?: AlertPriceSource;
};

export type AlertEditState = Pick<
  PriceAlert,
  'direction' | 'targetPrice' | 'condition' | 'name' | 'message' | 'expiresAt' | 'extras' | 'frequency' | 'source'
>;

export type CreatePriceAlertInput = {
  readonly userId: string;
  readonly marketId: string;
  readonly marketKind?: AlertMarketKind;
  readonly kind?: SourcedAlertKind;
  readonly direction: AlertDirection;
  readonly targetPrice: string;
  readonly condition?: AlertCondition;
  readonly name?: string | null;
  readonly message?: string | null;
  readonly expiresAt?: Date | null;
  readonly extras?: readonly AlertExtra[];
  readonly frequency?: AlertFrequency;
  readonly source?: AlertPriceSource;
  readonly channels?: readonly AlertOutChannel[] | null;
  readonly webhookUrl?: string | null;
  readonly maxOpen?: number;
  readonly plan?: AlertPlan;
};

export type MarkQuote =
  | { readonly kind: 'ok'; readonly price: string; readonly at: Date }
  | { readonly kind: 'unavailable'; readonly reason: 'dark' | 'stale' | 'refused'; readonly detail?: string };

/**
 * Injected port — svc-notify never reads trade tables (§2).
 *
 * `kind` is CONFIGURATION, not momentary availability, and it is required rather
 * than optional on purpose.
 *
 *   dark   nothing is wired. Every quote is `unavailable`, so no watch this
 *          deployment holds can ever fire, and the user surface has to say so.
 *   live   a real feed is wired. Individual quotes may still come back
 *          `unavailable` (stale, refused) — `live` is a claim about the wiring,
 *          never a promise about the next quote.
 *
 * It is required because the alternative — an optional field defaulting to one of
 * the two — is how a dark source silently claims to be live. A new mark source
 * must state which it is, and the type system asks the question at the only
 * moment anyone can answer it.
 */
export type MarkSource = {
  readonly kind: 'dark' | 'live';
  quote(marketId: string, at?: Date): Promise<MarkQuote>;
  quoteBook?(
    marketId: string,
    sides: readonly AlertPriceSide[],
    at?: Date,
  ): Promise<{ readonly mark: MarkQuote; readonly sides: ReadonlyMap<AlertPriceSide, MarkQuote> }>;
  marketIdsBySymbol?(): Promise<ReadonlyMap<string, string> | null>;
};

export type AlertRefuseCode =
  | 'alert.price_unavailable'
  | 'alert.not_active'
  | 'alert.invalid_price'
  | 'alert.portfolio_view_unpublished'
  | 'alert.kind_unpublished'
  | 'alerts.whale_mark_dark'
  | 'channel.not_configured'
  | 'channel.disabled';

export type AlertEvalOutcome =
  | { readonly kind: 'hold'; readonly markPrice: string; readonly side?: AlertSide }
  | { readonly kind: 'fire'; readonly markPrice: string; readonly side?: AlertSide }
  | {
      readonly kind: 'refuse';
      readonly code: AlertRefuseCode;
      readonly detail: string;
    };
export {
  type SourcedAlertKind,
  SOURCED_ALERT_KINDS,
  type AlertCondition,
  ALERT_CONDITIONS,
  EXTRA_CONDITIONS,
  type AlertFrequency,
  type AlertPriceSource,
  ALERT_OUT_CHANNELS,
  type UnpublishedAlertKind,
  UNPUBLISHED_ALERT_KINDS,
};
