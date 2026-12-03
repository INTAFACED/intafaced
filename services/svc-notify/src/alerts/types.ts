/**
 * v22.alerts types — sourced-mark watches plus named unpublished kinds.
 *
 * Law §31 / tracker `v22.alerts`: condition evaluation against a mark the
 * platform can source. Price, funding, and liquidation-proximity watches all
 * compare a user-named decimal target to the price mark. Whale watches compare
 * that target to a separate flow mark — never the price print, never an
 * invented volume. Dark / unpublished marks refuse, never fire.
 *
 * Intelligence stays unpublished (no sourced series). Portfolio stays
 * refuse-closed (`alert.portfolio_view_unpublished`) until ledger-client
 * publishes a view — notify never invents a second book (Doctrine §0.6) and
 * never fires on silence.
 *
 * Money discipline: every price / flow is a decimal *string*. Nothing is a
 * `number`. The portfolio refuse arm carries zero money fields.
 */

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

/** Stable refuse until a ledger portfolio view exists. Never invent a balance. */
export const ALERT_PORTFOLIO_VIEW_UNPUBLISHED = 'alert.portfolio_view_unpublished' as const;

/** Stable refuse for kinds with no sourced series. Never fire, never store. */
export const ALERT_KIND_UNPUBLISHED = 'alert.kind_unpublished' as const;

/**
 * Whale flow mark is dark / missing. Never fire, never invent a volume.
 * Distinct from `alert.price_unavailable` — a live price print is not a flow.
 */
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

/** Above / below a target. Crossing fires once (status becomes `fired`). */
export type AlertDirection = 'above' | 'below';

/** `stopped` is a pause the person chose: it never fires and can be resumed. `cancelled` is final. */
export type AlertStatus = 'active' | 'fired' | 'cancelled' | 'expired' | 'stopped';

export type AlertStopReason = 'burst';
export const ALERT_STOP_REASONS = ['burst'] as const satisfies readonly AlertStopReason[];

/** A source other than the mark: one field of the ticker, read on its own. */
export type AlertPriceSide = Exclude<AlertPriceSource, 'mark'>;
export function isAlertPriceSource(source: unknown): source is AlertPriceSource {
  return typeof source === 'string' && (ALERT_PRICE_SOURCES as readonly string[]).includes(source);
}

/** The ticker has no usable value for the side an alert chose. Refuse; never fall back to another side. */
export const NOTIFY_PRICE_SOURCE_UNAVAILABLE = 'notify.price_source_unavailable' as const;

/** Which side of the target the mark was last seen on. At the target counts as `at_or_above`. */
export type AlertSide = 'below' | 'at_or_above';

export function isCrossingCondition(condition: AlertCondition): boolean {
  return condition === 'crossing' || condition === 'crossing_up' || condition === 'crossing_down';
}

/** The stored direction for a condition. `crossing` has no direction of its own; `above` is a placeholder the evaluator ignores. */
export function directionOfCondition(condition: AlertCondition): AlertDirection {
  return condition === 'less_than' || condition === 'crossing_down' ? 'below' : 'above';
}

export function conditionOfDirection(direction: AlertDirection): AlertCondition {
  return direction === 'above' ? 'greater_than' : 'less_than';
}

/** `ours`: `marketId` is one of our own market ids. `venue`: it is a symbol the venue door lists (`BTC-PERP`). */
export type AlertMarketKind = AlertMarket['kind'];

/** The kind of market an alert names. A row from before the venue could be named carries none and is one of ours. */
export function marketKindOf(alert: Pick<PriceAlert, 'marketKind'>): AlertMarketKind {
  return alert.marketKind ?? 'ours';
}

/** The typed market an alert watches, as the wire carries it. */
export function alertMarketOf(alert: Pick<PriceAlert, 'marketId' | 'marketKind'>): AlertMarket {
  return marketKindOf(alert) === 'venue' ? { kind: 'venue', symbol: alert.marketId } : { kind: 'ours', marketId: alert.marketId };
}

export type PriceAlert = {
  readonly id: string;
  readonly userId: string;
  /** Our market id, or the venue's symbol when `marketKind` is `venue`. */
  readonly marketId: string;
  /** Which kind of market `marketId` names. Every store sets it; absent reads as `ours`. */
  readonly marketKind?: AlertMarketKind;
  /** Sourced-mark kind. Unpublished kinds never become a row. */
  readonly kind: SourcedAlertKind;
  readonly direction: AlertDirection;
  /** Decimal string target. Never a JS number. */
  readonly targetPrice: string;
  readonly status: AlertStatus;
  readonly firedAt: Date | null;
  readonly createdAt: Date;
  readonly condition: AlertCondition;
  /** The person's own label and message; `{market}`, `{price}`, `{condition}` and `{time}` are filled in when it fires. */
  readonly name: string | null;
  readonly message: string | null;
  /** Open-ended when null. An active watch past this time is expired by the next sweep and never fires. */
  readonly expiresAt: Date | null;
  /** Internal state of a crossing watch; never on the wire. */
  readonly lastSide: AlertSide | null;
  readonly frequency: AlertFrequency;
  /** How many times a repeating alert has triggered. Zero for a one-shot alert, whose single trigger is `firedAt`. */
  readonly fireCount: number;
  /** When a repeating alert last triggered. */
  readonly lastFiredAt: Date | null;
  /** Why the alert is stopped when the platform, not the person, stopped it. `burst`: it triggered too often. */
  readonly stopReason: AlertStopReason | null;
  /** Internal burst window state; never on the wire. */
  readonly burstStartedAt: Date | null;
  readonly burstCount: number;
  /** Further level conditions on the same market. The alert fires only when the main condition AND every one of these holds. */
  readonly extras: readonly AlertExtra[];
  /** When the person last changed the alert (edit, stop, resume, cancel). The creation time until then. */
  readonly updatedAt: Date;
  /** Which price the alert is evaluated against. `mark` for every alert made before the person could choose. */
  readonly source: AlertPriceSource;
  /**
   * The out-of-app channels the person chose for this alert (J-charts-desk-10). The in-app row is always written. `null` for an
   * alert made before the choice existed: it follows the person's notification settings, as every alert did then.
   */
  readonly channels: readonly AlertOutChannel[] | null;
  /** The person's own endpoint that receives one HTTP POST each time the alert fires. Null: no webhook. */
  readonly webhookUrl: string | null;
};

export type AlertOutChannel = (typeof ALERT_OUT_CHANNELS)[number];

export type AlertExtra = { readonly condition: (typeof EXTRA_CONDITIONS)[number]; readonly targetPrice: string };

/** What the person may change on an alert that has not triggered. `null` clears a name, message or expiry. */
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

/** The whole editable state, after an edit is merged and validated. */
export type AlertEditState = Pick<
  PriceAlert,
  'direction' | 'targetPrice' | 'condition' | 'name' | 'message' | 'expiresAt' | 'extras' | 'frequency' | 'source'
>;

export type CreatePriceAlertInput = {
  readonly userId: string;
  readonly marketId: string;
  /** Omitted: `ours`. `venue` only for kind `price`, and the service checks the symbol is listed before it reaches the store. */
  readonly marketKind?: AlertMarketKind;
  readonly kind?: SourcedAlertKind;
  readonly direction: AlertDirection;
  readonly targetPrice: string;
  readonly condition?: AlertCondition;
  readonly name?: string | null;
  readonly message?: string | null;
  readonly expiresAt?: Date | null;
  readonly extras?: readonly AlertExtra[];
  /** Omitted: `once`. */
  readonly frequency?: AlertFrequency;
  /** Omitted: `mark`. */
  readonly source?: AlertPriceSource;
  /** Omitted: `null`, the person's notification settings decide. */
  readonly channels?: readonly AlertOutChannel[] | null;
  /** Checked by the service before it reaches the store (`alerts/webhook.ts`). */
  readonly webhookUrl?: string | null;
  /**
   * The most open (active or paused) alerts of this kind the person may hold, counting this one. The store checks it in the
   * same step that writes the alert, so two creates racing cannot both pass. Left out, no cap is checked.
   */
  readonly maxOpen?: number;
  /** The person's account plan id, where one is known: picks the founder's price-alert quota. Left out: the default plan. */
  readonly plan?: AlertPlan;
};

/**
 * What the platform is willing to say about a market's price right now.
 *
 * `unavailable` is the honesty constraint from the marks work: if we cannot
 * source a price, we refuse the evaluation rather than fire on a stale or
 * invented number (`accepted-mark` vocabulary, transferred to alerts).
 */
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
  /** The mark: mid of bid and ask when the book is two-sided, else last. */
  quote(marketId: string, at?: Date): Promise<MarkQuote>;
  /**
   * The mark and the named sides of one market, from one read, so every alert of the market is judged on the same book. A port
   * that cannot name a side leaves this out, and every alert on a side then refuses `notify.price_source_unavailable`: a port
   * can never answer a side with the mark. A side missing from the returned map refuses the same way.
   */
  quoteBook?(
    marketId: string,
    sides: readonly AlertPriceSide[],
    at?: Date,
  ): Promise<{ readonly mark: MarkQuote; readonly sides: ReadonlyMap<AlertPriceSide, MarkQuote> }>;
  /**
   * The listed markets by symbol (`BTC/USDT` to the market id an alert stores), from the same market list the marks read. A
   * watchlist names symbols; a watchlist alert stores market ids. `null` when the list cannot be read: never an empty map.
   */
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
