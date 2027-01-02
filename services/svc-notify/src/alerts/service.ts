import type { AlertOwnerValues, AlertPlan } from './owner-values.js';
import type { CreateResult, NotifyService } from '../notify-service.js';
import { acceptAlertMark, outOfAppRequiredRefusal } from './accepted-mark.js';
import type { Watch } from '@intafaced/contracts/alert-watch';
import { wrongWithWatch, type Where } from '@intafaced/conditions';
import { WAIT_ANSWERED, WAIT_MOVED, type AlertWait, type WaitDraft } from '@intafaced/contracts/alert-wait';
import { compareDecimalStrings, isValidPositivePrice } from './decimal.js';
import { evaluatePriceAlert, evaluateWhaleAlert } from './evaluate.js';
import { AlertQuotaReachedError, AlertValidationError, assertAlertPriceSource, type AlertStore, type WaitSaid } from './store.js';
import {
  MemoryAlertTriggerLog,
  NOTIFY_ALERT_TRIGGER_LOG_RETENTION_UNSET,
  triggerOf,
  type AlertTrigger,
  type AlertTriggerLog,
} from './trigger-log.js';
import {
  ALERT_CONDITIONS,
  directionOfCondition,
  EXTRA_CONDITIONS,
  isCrossingCondition,
  NOTIFY_PRICE_SOURCE_UNAVAILABLE,
  type AlertDirection,
  type AlertPriceSide,
  type AlertPriceSource,
  type AlertEdit,
  type AlertEditState,
  type AlertExtra,
  type AlertFrequency,
  ALERT_OUT_CHANNELS,
  type AlertOutChannel,
  type AlertMarketKind,
  marketKindOf,
  nextCrossingOf,
} from './types.js';
import { darkVenueMarks, type VenueMarkSource } from './venue-http-mark.js';
import {
  firedFromWire,
  firedWire,
  isElsewhere,
  isWaiting,
  judgeWait,
  pricesOf,
  standingOf,
  WAIT_ENDED,
  WAIT_READY,
  waitEndedMessage,
  waitEnds,
  waitHref,
  waitMessage,
  waitMovedMessage,
  type CandleReader,
  type Exchange,
  type PositionReader,
  type WaitingAlert,
  type WaitMessage,
  type WaitVerdict,
} from './waits.js';
import {
  CandleShelf,
  judgeWatch,
  judgeWatchedWait,
  priceText,
  WATCH_RANG,
  watchMessage,
  type WatchingAlert,
  type WatchReader,
} from './watches.js';
import { createDarkWhaleMarkSource } from './whale-mark.js';
import {
  checkWebhookUrl,
  MemoryAlertWebhookStore,
  NO_WEBHOOK_POLICY,
  systemResolve,
  type AlertWebhookPolicy,
  type AlertWebhookStore,
  type Resolve,
  type WebhookDelivery,
} from './webhook.js';
import type { DeliveryRecord } from '../channel-store.js';
import type { Notification } from '../store.js';
import {
  AlertKindUnpublishedError,
  AlertPortfolioUnpublishedError,
  type AlertCondition,
  type AlertEvalOutcome,
  type AlertRefuseCode,
  type CreatePortfolioAlertInput,
  type CreatePriceAlertInput,
  type CreateUnpublishedAlertInput,
  type MarkQuote,
  type MarkSource,
  type PriceAlert,
  type SourcedAlertKind,
} from './types.js';

const NOTIFY_PRICE_UNSET = 'notify.price_unset' as const;

export class NotifyPriceUnsetError extends Error {
  readonly code = NOTIFY_PRICE_UNSET;
  readonly missingPiece = 'price' as const;
  readonly slot = null;

  constructor() {
    super('A price alert is refused. The missing piece is price.');
    this.name = 'NotifyPriceUnsetError';
  }
}

function assertRealAlertPrice(targetPrice: string | null | undefined): string {
  if (typeof targetPrice !== 'string' || targetPrice.trim() === '') {
    throw new NotifyPriceUnsetError();
  }
  return targetPrice;
}

const NOTIFY_ALERTS_LIST_LIMIT_UNSET = 'notify.alerts_list_limit_unset' as const;

export class NotifyAlertsListLimitUnsetError extends Error {
  readonly code = NOTIFY_ALERTS_LIST_LIMIT_UNSET;
  readonly missingPiece = 'limit' as const;
  readonly slot = null;

  constructor() {
    super(NOTIFY_ALERTS_LIST_LIMIT_UNSET);
    this.name = 'NotifyAlertsListLimitUnsetError';
  }
}

export function assertNotifyAlertsListLimit(limit: number | null | undefined): number {
  if (limit === undefined || limit === null || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new NotifyAlertsListLimitUnsetError();
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new NotifyAlertsListLimitUnsetError();
  }
  return Math.min(100, n);
}

const NOTIFY_ALERT_EXPIRY_MAX_UNSET = 'notify.alert_expiry_max_unset' as const;
const NOTIFY_ALERT_TEXT_LIMIT_UNSET = 'notify.alert_text_limit_unset' as const;
const NOTIFY_ALERT_CONDITIONS_LIMIT_UNSET = 'notify.alert_conditions_limit_unset' as const;
const NOTIFY_ALERT_QUOTA_UNSET = 'notify.alert_quota_unset' as const;
const NOTIFY_ALERT_FREQUENCY_UNSET = 'notify.alert_frequency_unset' as const;

export type AlertLimits = {
  readonly maxExpiryDays: number | null;
  readonly textMaxLength: number | null;
  readonly maxConditions: number | null;
  readonly triggerLogDays: number | null;
  readonly maxActivePrice: number | null;
  readonly repeatFrequencies: readonly AlertFrequency[];
  readonly burstWindowMinutes: number | null;
  readonly burstMaxTriggers: number | null;
};

export const NO_ALERT_LIMITS: AlertLimits = {
  maxExpiryDays: null,
  textMaxLength: null,
  maxConditions: null,
  triggerLogDays: null,
  maxActivePrice: null,
  repeatFrequencies: [],
  burstWindowMinutes: null,
  burstMaxTriggers: null,
};

const NOTIFY_VENUE_MARKETS_UNAVAILABLE = 'notify.venue_markets_unavailable' as const;

export type AlertLimitCode =
  | typeof NOTIFY_VENUE_MARKETS_UNAVAILABLE
  | typeof NOTIFY_ALERT_EXPIRY_MAX_UNSET
  | typeof NOTIFY_ALERT_TEXT_LIMIT_UNSET
  | typeof NOTIFY_ALERT_CONDITIONS_LIMIT_UNSET
  | typeof NOTIFY_ALERT_TRIGGER_LOG_RETENTION_UNSET
  | typeof NOTIFY_ALERT_QUOTA_UNSET
  | typeof NOTIFY_ALERT_FREQUENCY_UNSET
  | 'alert.frequency_not_allowed'
  | 'alert.frequency_needs_crossing'
  | 'alert.quota_reached'
  | 'alert.too_many_conditions'
  | 'alert.extra_condition_invalid'
  | 'alert.expiry_in_past'
  | 'alert.expiry_too_far'
  | 'alert.text_too_long'
  | 'alert.message_placeholder_unknown';

export class AlertNotEditableError extends Error {
  readonly code = 'alert.not_editable' as const;
  constructor(status: string) {
    super(`alert.not_editable: the alert is ${status}`);
    this.name = 'AlertNotEditableError';
  }
}

export class WaitAnsweredError extends Error {
  readonly code = WAIT_ANSWERED;
  constructor() {
    super(`${WAIT_ANSWERED}: this order was answered before`);
    this.name = 'WaitAnsweredError';
  }
}

/** Somebody answered it already, and not this same try. */
const answeredBefore = ({ answer, by }: AlertWait, asking: WaitSaid['by']): boolean =>
  Boolean(answer) && !(asking !== null && answer === 'opened' && by === asking);

export class WaitMovedError extends Error {
  readonly code = WAIT_MOVED;
  constructor() {
    super(`${WAIT_MOVED}: this order was written on another exchange than the one we trade on now`);
    this.name = 'WaitMovedError';
  }
}

export class AlertLimitError extends Error {
  readonly code: AlertLimitCode;
  constructor(code: AlertLimitCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'AlertLimitError';
    this.code = code;
  }
}

const DAY_MS = 86_400_000;
const ALERT_PLACEHOLDERS = ['market', 'price', 'condition', 'time'] as const;
const CONDITION_WORDS: Record<AlertCondition, string> = {
  crossing: 'crossing',
  crossing_up: 'crossing up',
  crossing_down: 'crossing down',
  greater_than: 'at or above',
  less_than: 'at or below',
};

const usesPlaceholder = (template: string): boolean => /\{[a-z]+\}/.test(template);

function renderAlertMessage(template: string, alert: PriceAlert, markPrice: string, at: Date): string {
  const values: Record<(typeof ALERT_PLACEHOLDERS)[number], string> = {
    market: alert.marketId,
    price: markPrice,
    condition: `${CONDITION_WORDS[alert.condition]} ${alert.targetPrice}`,
    time: at.toISOString(),
  };
  return template.replace(/\{([a-z]+)\}/g, (whole, key: string) =>
    (ALERT_PLACEHOLDERS as readonly string[]).includes(key) ? values[key as keyof typeof values] : whole,
  );
}

function assertAlertText(label: 'name' | 'message', text: string | null | undefined, limits: AlertLimits): string | null {
  if (text === undefined || text === null) return null;
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (limits.textMaxLength === null) throw new AlertLimitError(NOTIFY_ALERT_TEXT_LIMIT_UNSET, `${label} needs the owner's length setting`);
  if (trimmed.length > limits.textMaxLength) throw new AlertLimitError('alert.text_too_long', `${label} is over ${limits.textMaxLength}`);
  if (label === 'message') {
    for (const m of trimmed.matchAll(/\{([a-z]+)\}/g)) {
      if (!(ALERT_PLACEHOLDERS as readonly string[]).includes(m[1]!)) {
        throw new AlertLimitError('alert.message_placeholder_unknown', `{${m[1]}} is not a placeholder`);
      }
    }
  }
  return trimmed;
}

function assertAlertExtras(extras: readonly AlertExtra[] | undefined, limits: AlertLimits): readonly AlertExtra[] {
  if (extras === undefined || extras.length === 0) return [];
  if (limits.maxConditions === null) {
    throw new AlertLimitError(NOTIFY_ALERT_CONDITIONS_LIMIT_UNSET, "added conditions need the owner's condition limit");
  }
  if (extras.length + 1 > limits.maxConditions) {
    throw new AlertLimitError('alert.too_many_conditions', `an alert may hold ${limits.maxConditions} conditions`);
  }
  return extras.map((extra) => {
    if (!(EXTRA_CONDITIONS as readonly string[]).includes(extra.condition) || !isValidPositivePrice(extra.targetPrice)) {
      throw new AlertLimitError('alert.extra_condition_invalid', 'an added condition is a level with a positive decimal price');
    }
    return { condition: extra.condition, targetPrice: extra.targetPrice.trim() };
  });
}

function assertAlertFrequency(frequency: AlertFrequency | undefined, condition: AlertCondition, limits: AlertLimits): AlertFrequency {
  if (frequency === undefined || frequency === 'once') return 'once';
  if (limits.repeatFrequencies.length === 0) {
    throw new AlertLimitError(NOTIFY_ALERT_FREQUENCY_UNSET, "a repeating alert needs the owner's list of allowed frequencies");
  }
  if (!limits.repeatFrequencies.includes(frequency)) {
    throw new AlertLimitError('alert.frequency_not_allowed', `${frequency} is not an allowed frequency`);
  }
  if (!isCrossingCondition(condition)) {
    throw new AlertLimitError('alert.frequency_needs_crossing', 'only a crossing alert can repeat');
  }
  return frequency;
}

function editedFrequency(
  named: AlertFrequency | undefined,
  stored: AlertFrequency,
  condition: AlertCondition,
  limits: AlertLimits,
): AlertFrequency {
  if (named !== undefined) return assertAlertFrequency(named, condition, limits);
  if (stored !== 'once' && !isCrossingCondition(condition)) {
    throw new AlertLimitError('alert.frequency_needs_crossing', 'only a crossing alert can repeat');
  }
  return stored;
}

function assertAlertExpiry(expiresAt: Date | null | undefined, limits: AlertLimits, now: Date): Date | null {
  if (expiresAt === undefined || expiresAt === null) return null;
  if (limits.maxExpiryDays === null) throw new AlertLimitError(NOTIFY_ALERT_EXPIRY_MAX_UNSET, "expiry needs the owner's maximum");
  if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) {
    throw new AlertLimitError('alert.expiry_in_past', 'expiry must be in the future');
  }
  if (expiresAt.getTime() > now.getTime() + limits.maxExpiryDays * DAY_MS) {
    throw new AlertLimitError('alert.expiry_too_far', `expiry is more than ${limits.maxExpiryDays} days away`);
  }
  return expiresAt;
}

function waitExpiry(expiresAt: Date | null | undefined, now: Date): Date {
  const ends = waitEnds(expiresAt, now);
  if (ends === 'past') throw new AlertLimitError('alert.expiry_in_past', 'expiry must be in the future');
  if (ends === 'too_far') throw new AlertLimitError('alert.expiry_too_far', 'an order waits for three days at most');
  return ends;
}

const FIRE_COPY: Record<
  SourcedAlertKind,
  { readonly kind: string; readonly titleKey: string; readonly bodyKey: string; readonly sourceSubject: string }
> = {
  price: {
    kind: 'alert.price.crossed',
    titleKey: 'notify.alert.price.crossed.title',
    bodyKey: 'notify.alert.price.crossed.body',
    sourceSubject: 'intafaced.notify.alert.price.crossed',
  },
  funding: {
    kind: 'alert.funding.crossed',
    titleKey: 'notify.alert.funding.crossed.title',
    bodyKey: 'notify.alert.funding.crossed.body',
    sourceSubject: 'intafaced.notify.alert.funding.crossed',
  },
  liquidation_proximity: {
    kind: 'alert.liquidation_proximity.crossed',
    titleKey: 'notify.alert.liquidation_proximity.crossed.title',
    bodyKey: 'notify.alert.liquidation_proximity.crossed.body',
    sourceSubject: 'intafaced.notify.alert.liquidation_proximity.crossed',
  },
  whale: {
    kind: 'alert.whale.crossed',
    titleKey: 'notify.alert.whale.crossed.title',
    bodyKey: 'notify.alert.whale.crossed.body',
    sourceSubject: 'intafaced.notify.alert.whale.crossed',
  },
  watch: {
    ...WATCH_RANG,
    titleKey: 'notify.alert.watch.crossed.title',
    bodyKey: 'notify.alert.watch.crossed.price.body',
  },
};

const FIRED_COPY = {
  mark: { plain: 'notify.alert.price.fired.body', noted: 'notify.alert.price.fired.note.body' },
  bid: { plain: 'notify.alert.price.fired.bid.body', noted: 'notify.alert.price.fired.bid.note.body' },
  ask: { plain: 'notify.alert.price.fired.ask.body', noted: 'notify.alert.price.fired.ask.note.body' },
  last: { plain: 'notify.alert.price.fired.last.body', noted: 'notify.alert.price.fired.last.note.body' },
} as const satisfies Record<AlertPriceSource, { plain: string; noted: string }>;

export const ALERT_SWEEP_INTERVAL_MS = 3_000;
const ALERT_CHECK_KEPT_EVERY_MS = 15_000;

function firedSide(markPrice: string, alert: Pick<PriceAlert, 'targetPrice' | 'direction'>): 'above' | 'below' {
  const cmp = compareDecimalStrings(markPrice, alert.targetPrice);
  return cmp === 0 ? alert.direction : cmp < 0 ? 'below' : 'above';
}

export type AlertEvaluationStatus = {
  readonly markSource: 'dark' | 'live';
  readonly canFire: boolean;
  readonly code: Extract<
    AlertRefuseCode,
    'alert.price_unavailable' | 'alerts.whale_mark_dark' | 'channel.not_configured' | 'channel.disabled'
  > | null;
};

export type AlertSweepReport = {
  readonly markets: number;
  readonly fired: number;
  readonly held: number;
  readonly refused: number;
  readonly refusals: Readonly<Record<string, number>>;
};

export type EvaluateMarketReport = {
  readonly marketId: string;
  readonly mark: string | null;
  readonly results: readonly {
    readonly alertId: string;
    readonly userId: string;
    readonly outcome: AlertEvalOutcome;
    readonly notificationId: string | null;
  }[];
};

export function quotaLimitError(err: unknown): unknown {
  if (!(err instanceof AlertQuotaReachedError)) return err;
  return new AlertLimitError(
    'alert.quota_reached',
    err.wanted === undefined
      ? `a person may hold ${err.limit} open price alerts`
      : `a person may hold ${err.limit} open price alerts; ${err.held} are open and ${err.wanted} more were asked for`,
  );
}

export type AlertDeliveryDeps = {
  readonly webhooks: AlertWebhookStore;
  readonly policy: AlertWebhookPolicy;
  readonly resolve?: Resolve;
};

export type AlertTriggerDelivery = {
  readonly channels: readonly DeliveryRecord[];
  readonly webhook: WebhookDelivery | null;
};

function assertAlertChannels(channels: readonly string[] | null | undefined): readonly AlertOutChannel[] | null {
  if (channels === undefined || channels === null) return null;
  for (const c of channels) {
    if (!(ALERT_OUT_CHANNELS as readonly string[]).includes(c)) throw new AlertValidationError('alert.channel_invalid', `channel=${c}`);
  }
  return ALERT_OUT_CHANNELS.filter((c) => channels.includes(c));
}

export class AlertService {
  private labels: { at: number; byId: ReadonlyMap<string, string> } | null = null;
  private lastPrunedAtMs: number | null = null;

  constructor(
    private readonly store: AlertStore,
    private readonly marks: MarkSource,
    private readonly notify: NotifyService,
    private readonly whaleMarks: MarkSource = createDarkWhaleMarkSource(),
    private readonly limits: AlertLimits = NO_ALERT_LIMITS,
    private readonly triggerLog: AlertTriggerLog = new MemoryAlertTriggerLog(),
    private readonly delivery: AlertDeliveryDeps = { webhooks: new MemoryAlertWebhookStore(), policy: NO_WEBHOOK_POLICY },
  ) {}

  private venueMarks: VenueMarkSource = darkVenueMarks;
  private watching: { readonly shelf: CandleShelf; readonly says: WatchReader['says'] } | null = null;

  attachVenueMarks(venue: VenueMarkSource): void {
    this.venueMarks = venue;
    this.watching = venue.watch ? { shelf: new CandleShelf(venue.watch.page), says: venue.watch.says } : null;
  }

  private readonly watchingSince = new Date();
  private positions: PositionReader = async () => 'unknown';

  attachPositions(positions: PositionReader): void {
    this.positions = positions;
  }

  private marksFor(marketKind: AlertMarketKind): MarkSource {
    return marketKind === 'venue' ? this.venueMarks : this.marks;
  }

  webhookPolicy(): AlertWebhookPolicy {
    return this.delivery.policy;
  }

  async triggerDeliveries(userId: string, triggers: readonly AlertTrigger[]): Promise<ReadonlyMap<string, AlertTriggerDelivery>> {
    const hooks = await this.delivery.webhooks.listFor(
      userId,
      triggers.map((t) => ({ alertId: t.alertId, seq: t.seq })),
    );
    const hookOf = new Map(hooks.map((h) => [`${h.alertId}:${h.seq}`, h]));
    const channelsOf = await Promise.all(
      triggers.map((t) =>
        t.notificationId && typeof this.notify.deliveriesFor === 'function' ? this.notify.deliveriesFor(userId, t.notificationId) : [],
      ),
    );
    return new Map(
      triggers.map(
        (t, i) => [`${t.alertId}:${t.seq}`, { channels: channelsOf[i]!, webhook: hookOf.get(`${t.alertId}:${t.seq}`) ?? null }] as const,
      ),
    );
  }

  private async marketLabel(marketId: string, at: Date, marketKind: AlertMarketKind = 'ours'): Promise<string> {
    if (marketKind === 'venue' || !this.marks.marketIdsBySymbol) return marketId;
    if (!this.labels || at.getTime() - this.labels.at > 60_000) {
      const bySymbol = await this.marks.marketIdsBySymbol().catch(() => null);
      if (bySymbol) this.labels = { at: at.getTime(), byId: new Map([...bySymbol].map(([symbol, id]) => [id, symbol] as const)) };
    }
    return this.labels?.byId.get(marketId) ?? marketId;
  }

  async triggers(
    userId: string,
    opts: { alertId?: string; limit: number },
    now: Date = new Date(),
  ): Promise<{ retentionDays: number; triggers: readonly AlertTrigger[] }> {
    const days = (await this.ownerLimits()).triggerLogDays;
    if (days === null) {
      throw new AlertLimitError(NOTIFY_ALERT_TRIGGER_LOG_RETENTION_UNSET, 'the owner has not set how long the trigger log is kept');
    }
    const since = new Date(now.getTime() - days * 86_400_000);
    const triggers = await this.triggerLog.list(userId, { ...opts, since });
    return { retentionDays: days, triggers };
  }

  async create(
    input: Omit<CreatePriceAlertInput, 'targetPrice'> & { readonly targetPrice?: string | null },
    now: Date = new Date(),
  ): Promise<PriceAlert> {
    const kind = input.kind ?? 'price';
    const targetPrice = kind === 'price' ? assertRealAlertPrice(input.targetPrice) : input.targetPrice;
    if (typeof targetPrice !== 'string') {
      throw new AlertValidationError('alert.invalid_price', 'targetPrice required');
    }
    const name = assertAlertText('name', input.name, this.limits);
    const message = assertAlertText('message', input.message, this.limits);
    const expiresAt = input.wait ? waitExpiry(input.expiresAt, now) : assertAlertExpiry(input.expiresAt, this.limits, now);
    const extras = assertAlertExtras(input.extras, this.limits);
    const frequency = assertAlertFrequency(input.frequency, input.condition ?? 'greater_than', this.limits);
    const channels = assertAlertChannels(input.channels);
    const webhookUrl = await checkWebhookUrl(input.webhookUrl, this.delivery.policy, this.delivery.resolve ?? systemResolve);
    await this.assertListed(kind, input.marketId, input.marketKind);
    if (input.wait && input.wait.plan.symbol !== input.marketId) await this.assertListed(kind, input.wait.plan.symbol, 'venue');
    const wait = input.wait && { ...input.wait, venue: (await this.exchangeNow()).id };
    let maxOpen: number | undefined;
    if (kind === 'price' || kind === 'watch') {
      const { maxActivePrice } = await this.ownerLimits(input.plan);
      if (maxActivePrice === null) {
        throw new AlertLimitError(NOTIFY_ALERT_QUOTA_UNSET, 'the owner has not set how many price alerts a person may hold');
      }
      maxOpen = maxActivePrice;
      await this.store.expireDue(now);
    }
    try {
      return await this.store.create({
        ...input,
        kind,
        targetPrice,
        name,
        message,
        expiresAt,
        extras,
        frequency,
        channels,
        webhookUrl,
        ...(wait ? { wait } : {}),
        ...(maxOpen !== undefined ? { maxOpen } : {}),
      });
    } catch (err) {
      if (err instanceof AlertQuotaReachedError) {
        throw new AlertLimitError('alert.quota_reached', `a person may hold ${err.limit} open price alerts`);
      }
      throw err;
    }
  }

  /** An alert on a market without a price can never fire, so it is refused. A whale alert reads its flow elsewhere. */
  private async assertListed(kind: SourcedAlertKind, marketId: string, marketKind: AlertMarketKind = 'ours'): Promise<void> {
    if (marketKind === 'venue' && kind !== 'price' && kind !== 'watch')
      throw new AlertValidationError('alert.invalid_market', `kind=${kind} on a venue market`);
    if (kind === 'whale') return;
    const market = marketId.trim();
    const listing = (await this.marksFor(marketKind).listing?.(market)) ?? 'listed';
    if (listing === 'unlisted') throw new AlertValidationError('alert.venue_market_unlisted', `the venue lists no market ${market}`);
    if (listing === 'unavailable') {
      throw new AlertLimitError(
        NOTIFY_VENUE_MARKETS_UNAVAILABLE,
        'the venue market list cannot be read — refuse rather than store unchecked',
      );
    }
  }

  /** An alert on a study, a drawn line or what the market says. It keeps the price of the moment it was set, and can't be set without one. */
  async createWatch(
    input: Pick<CreatePriceAlertInput, 'userId' | 'marketId' | 'frequency' | 'message' | 'expiresAt' | 'wait'> & { readonly watch: Watch },
    now: Date = new Date(),
  ): Promise<PriceAlert> {
    this.assertWatch(input.watch);
    const condition = watchCondition(input.watch);
    return this.create(
      {
        ...input,
        kind: 'watch',
        marketKind: 'venue',
        condition,
        direction: directionOfCondition(condition),
        targetPrice: await this.priceNow(input.marketId, now),
      },
      now,
    );
  }
  /** An order that waits for a price, or for a condition as an alert may follow it. Either way it only asks once it happened. */
  createWait(
    input: Pick<CreatePriceAlertInput, 'userId' | 'marketId' | 'expiresAt'> & { readonly wait: WaitDraft } & (
        { readonly watch: Watch } | { readonly direction: AlertDirection; readonly targetPrice: string }
      ),
    now: Date = new Date(),
  ): Promise<PriceAlert> {
    if ('watch' in input) return this.createWatch(input, now);
    return this.create(
      { ...input, kind: 'price', marketKind: 'venue', condition: input.direction === 'above' ? 'greater_than' : 'less_than' },
      now,
    );
  }
  private assertWatch(watch: Watch): void {
    const wrong = wrongWithWatch(watch);
    if (wrong) throw new AlertValidationError('alert.watch_impossible', wrong);
  }
  private async priceNow(marketId: string, now: Date): Promise<string> {
    const mark = await this.sourcedQuote(marketId, now, 'venue');
    if (mark.kind === 'ok') return mark.price;
    throw new AlertLimitError(NOTIFY_VENUE_MARKETS_UNAVAILABLE, 'the market can’t be read, so nothing could be watched there');
  }

  async createMany(
    input: Omit<CreatePriceAlertInput, 'targetPrice' | 'marketId' | 'kind' | 'maxOpen'> & {
      readonly marketIds: readonly string[];
      readonly targetPrice?: string | null;
    },
    now: Date = new Date(),
  ): Promise<readonly PriceAlert[]> {
    const { inputs, maxOpen } = await this.prepareMany(input, now);
    try {
      return await this.store.createMany(inputs, maxOpen);
    } catch (err) {
      throw quotaLimitError(err);
    }
  }

  async prepareMany(
    input: Omit<CreatePriceAlertInput, 'targetPrice' | 'marketId' | 'kind' | 'maxOpen'> & {
      readonly marketIds: readonly string[];
      readonly targetPrice?: string | null;
    },
    now: Date = new Date(),
    opts: { readonly expire?: boolean } = {},
  ): Promise<{ readonly inputs: readonly CreatePriceAlertInput[]; readonly maxOpen: number }> {
    const { marketIds, ...rule } = input;
    const markets = [...new Set(marketIds.map((id) => id.trim()).filter((id) => id !== ''))];
    if (markets.length === 0) throw new AlertValidationError('alert.invalid_market', 'at least one market is needed');
    const targetPrice = assertRealAlertPrice(rule.targetPrice);
    const name = assertAlertText('name', rule.name, this.limits);
    const message = assertAlertText('message', rule.message, this.limits);
    const expiresAt = assertAlertExpiry(rule.expiresAt, this.limits, now);
    const extras = assertAlertExtras(rule.extras, this.limits);
    const frequency = assertAlertFrequency(rule.frequency, rule.condition ?? 'greater_than', this.limits);
    for (const marketId of markets) await this.assertListed('price', marketId, rule.marketKind);
    const { maxActivePrice } = await this.ownerLimits(input.plan);
    if (maxActivePrice === null) {
      throw new AlertLimitError(NOTIFY_ALERT_QUOTA_UNSET, 'the owner has not set how many price alerts a person may hold');
    }
    if (opts.expire !== false) await this.store.expireDue(now);
    return {
      inputs: markets.map((marketId) => ({
        ...rule,
        kind: 'price' as const,
        marketId,
        targetPrice,
        name,
        message,
        expiresAt,
        extras,
        frequency,
        channels: null,
        webhookUrl: null,
      })),
      maxOpen: maxActivePrice,
    };
  }

  private ownerValues: AlertOwnerValues | null = null;

  attachOwnerValues(values: AlertOwnerValues): void {
    this.ownerValues = values;
  }

  ownerValuesStore(): AlertOwnerValues | null {
    return this.ownerValues;
  }

  async ownerLimits(accountPlanId?: AlertPlan | null): Promise<{ maxActivePrice: number | null; triggerLogDays: number | null }> {
    if (!this.ownerValues) return { maxActivePrice: this.limits.maxActivePrice, triggerLogDays: this.limits.triggerLogDays };
    return this.ownerValues.effective(this.ownerValues.planFor(accountPlanId));
  }

  burstRule(): { readonly windowMs: number; readonly max: number } | null {
    const { burstWindowMinutes, burstMaxTriggers } = this.limits;
    return burstWindowMinutes !== null && burstMaxTriggers !== null
      ? { windowMs: burstWindowMinutes * 60_000, max: burstMaxTriggers }
      : null;
  }

  async quota(
    userId: string,
    now: Date = new Date(),
    plan?: AlertPlan,
  ): Promise<{
    readonly kind: 'price';
    readonly used: number;
    readonly max: number | null;
    readonly burst: { readonly windowMinutes: number; readonly maxTriggers: number } | null;
    readonly maxConditions: number | null;
    readonly limits: { readonly expiryDays: number | null; readonly textLength: number | null; readonly frequencies: AlertFrequency[] };
  }> {
    await this.store.expireDue(now);
    const { burstWindowMinutes, burstMaxTriggers } = this.limits;
    return {
      kind: 'price',
      used: await this.store.countOpen(userId, 'price'),
      max: (await this.ownerLimits(plan)).maxActivePrice,
      burst:
        burstWindowMinutes !== null && burstMaxTriggers !== null
          ? { windowMinutes: burstWindowMinutes, maxTriggers: burstMaxTriggers }
          : null,
      maxConditions: this.limits.maxConditions,
      limits: {
        expiryDays: this.limits.maxExpiryDays,
        textLength: this.limits.textMaxLength,
        frequencies: ['once', ...this.limits.repeatFrequencies.filter((one) => one !== 'once')],
      },
    };
  }

  createPortfolio(_input: CreatePortfolioAlertInput): never {
    throw new AlertPortfolioUnpublishedError();
  }

  createUnpublishedKind(input: CreateUnpublishedAlertInput): never {
    throw new AlertKindUnpublishedError(input.kind);
  }

  list(userId: string, limit?: number): Promise<readonly PriceAlert[]> {
    return this.store.list(userId, limit);
  }

  get(userId: string, id: string): Promise<PriceAlert | null> {
    return this.store.get(userId, id);
  }

  cancel(userId: string, id: string): Promise<PriceAlert | null> {
    return this.store.cancel(userId, id);
  }

  async edit(userId: string, id: string, edit: AlertEdit, now: Date = new Date()): Promise<PriceAlert | null> {
    await this.store.expireDue(now);
    const row = await this.store.get(userId, id);
    if (!row) return null;
    if (row.status === 'cancelled') throw new AlertNotEditableError(row.status);
    if (row.wait) throw new AlertNotEditableError('a waiting order');
    if (Boolean(row.watch) !== Boolean(edit.watch ?? row.watch)) throw new AlertNotEditableError('an alert on a price');
    if (edit.watch) this.assertWatch(edit.watch);
    const watch = edit.watch ?? row.watch ?? null;
    if (watch && (edit.condition !== undefined || edit.targetPrice !== undefined))
      throw new AlertNotEditableError('its condition says both');
    const condition = watch ? watchCondition(watch) : (edit.condition ?? row.condition);
    if (!(ALERT_CONDITIONS as readonly string[]).includes(condition)) {
      throw new AlertLimitError('alert.extra_condition_invalid', `condition=${String(condition)}`);
    }
    const targetPrice = edit.targetPrice === undefined ? row.targetPrice : assertRealAlertPrice(edit.targetPrice).trim();
    if (!isValidPositivePrice(targetPrice)) throw new AlertLimitError('alert.extra_condition_invalid', `targetPrice=${targetPrice}`);
    const next: AlertEditState = {
      direction: condition === 'crossing' ? row.direction : directionOfCondition(condition),
      targetPrice,
      condition,
      name: edit.name === undefined ? row.name : assertAlertText('name', edit.name, this.limits),
      message: edit.message === undefined ? row.message : assertAlertText('message', edit.message, this.limits),
      expiresAt: edit.expiresAt === undefined ? row.expiresAt : assertAlertExpiry(edit.expiresAt, this.limits, now),
      extras: edit.extras === undefined ? row.extras : assertAlertExtras(edit.extras, this.limits),
      frequency: editedFrequency(edit.frequency, row.frequency, condition, this.limits),
      source: edit.source === undefined ? row.source : assertAlertPriceSource(edit.source, row.kind),
      watch,
    };
    return row.status === 'fired' || row.status === 'expired' ? this.rearm(row, next, now) : this.store.replace(userId, id, next, now);
  }

  async setActive(userId: string, id: string, active: boolean, now: Date = new Date()): Promise<PriceAlert | null> {
    await this.store.expireDue(now);
    const row = active ? await this.store.get(userId, id) : null;
    if (row?.wait && (row.wait.fired || row.status === 'expired')) throw new AlertNotEditableError('a waiting order that already ended');
    if (row?.status === 'fired')
      return this.rearm(row, { ...row, condition: nextCrossingOf(row.condition), watch: row.watch ?? null }, now);
    if (row?.status === 'stopped') await this.assertOursListed(row);
    return this.store.setStopped(userId, id, !active, now);
  }

  /**
   * What the person did with the question. The first answer stays. `opened` takes the order to send it, and only one try ever gets it:
   * the same `by` may ask again when it heard no answer, and everybody else is refused. One that was written on another exchange than
   * the one we trade on now is nobody's to send, and while nobody can say which one that is, it isn't given out.
   */
  async answerWait(userId: string, id: string, said: WaitSaid): Promise<PriceAlert | null> {
    const { answer, by } = said;
    if (answer === 'opened') {
      const kept = await this.store.get(userId, id);
      if (!kept?.wait) return null;
      if (!answeredBefore(kept.wait, by) && (kept.wait.moved || isElsewhere(kept.wait, await this.exchangeNow())))
        throw new WaitMovedError();
    }
    const found = await this.store.answerWait(userId, id, said);
    if (!found) return null;
    const { row, changed } = found;
    if (!row.wait?.answer && !row.wait?.moved) throw new AlertNotEditableError('still waiting');
    if (answer === 'opened' && !changed && answeredBefore(row.wait, by)) throw new WaitAnsweredError();
    if (answer === 'opened' && row.wait.moved) throw new WaitMovedError();
    return row;
  }

  private async exchangeNow(): Promise<Exchange> {
    const here = await this.venueMarks.exchange();
    if (here) return here;
    throw new AlertLimitError(NOTIFY_VENUE_MARKETS_UNAVAILABLE, 'nobody can say which exchange we trade on now');
  }

  /** The person hears it first, by a message that is made once, so a stop between the two is finished by the next look. */
  private async endWaitsElsewhere(at: Date): Promise<void> {
    const open = await this.store.openWaits(at);
    const here = open.length > 0 ? await this.venueMarks.exchange() : null;
    if (here === null) return;
    for (const alert of open.filter(({ wait }) => isElsewhere(wait, here))) {
      await this.notify.create({
        userId: alert.userId,
        kind: WAIT_ENDED.kind,
        ...waitMovedMessage(alert),
        href: waitHref(alert),
        severity: 'action',
        sourceSubject: WAIT_ENDED.sourceSubject,
        sourceIdempotencyKey: `${alert.id}:moved`,
      });
      await this.store.settleWait(alert.id, { status: 'moved', at });
    }
  }

  /** The try that took this order sent nothing, so it asks again. Whoever else took it since keeps it. */
  giveBackWait(userId: string, id: string, by: string): Promise<PriceAlert | null> {
    return this.store.giveBackWait(userId, id, by);
  }

  private async assertOursListed(row: PriceAlert): Promise<void> {
    if (marketKindOf(row) === 'ours') await this.assertListed(row.kind, row.marketId);
  }

  private async rearm(row: PriceAlert, next: AlertEditState, now: Date): Promise<PriceAlert | null> {
    if (next.expiresAt !== null && next.expiresAt.getTime() <= now.getTime()) {
      throw new AlertLimitError('alert.expiry_in_past', 'expiry must be in the future');
    }
    await this.assertOursListed(row);
    const maxOpen = row.kind === 'price' || row.kind === 'watch' ? (await this.ownerLimits()).maxActivePrice : undefined;
    if (maxOpen === null) {
      throw new AlertLimitError(NOTIFY_ALERT_QUOTA_UNSET, 'the owner has not set how many price alerts a person may hold');
    }
    try {
      return await this.store.rearm(row, next, { at: now, maxOpen });
    } catch (err) {
      throw quotaLimitError(err);
    }
  }

  remove(userId: string, id: string): Promise<boolean> {
    return this.store.remove(userId, id);
  }

  evaluationStatus(): AlertEvaluationStatus {
    if (this.marks.kind !== 'live') {
      return {
        markSource: 'dark',
        canFire: false,
        code: 'alert.price_unavailable',
      };
    }
    const ooa = this.namedOutOfAppRefusal();
    if (ooa) {
      return {
        markSource: 'live',
        canFire: false,
        code: ooa.code,
      };
    }
    return { markSource: 'live', canFire: true, code: null };
  }

  venueEvaluationStatus(): AlertEvaluationStatus {
    if (this.venueMarks.kind !== 'live') return { markSource: 'dark', canFire: false, code: 'alert.price_unavailable' };
    const ooa = this.namedOutOfAppRefusal();
    if (ooa) return { markSource: 'live', canFire: false, code: ooa.code };
    return { markSource: 'live', canFire: true, code: null };
  }

  whaleEvaluationStatus(): AlertEvaluationStatus {
    if (this.whaleMarks.kind !== 'live') {
      return {
        markSource: 'dark',
        canFire: false,
        code: 'alerts.whale_mark_dark',
      };
    }
    const ooa = this.namedOutOfAppRefusal();
    if (ooa) {
      return {
        markSource: 'live',
        canFire: false,
        code: ooa.code,
      };
    }
    return { markSource: 'live', canFire: true, code: null };
  }

  async evaluateDueAlerts(at: Date = new Date()): Promise<AlertSweepReport> {
    await this.store.expireDue(at);
    const { triggerLogDays } = await this.ownerLimits();
    const atMs = at.getTime();
    if (triggerLogDays !== null && (this.lastPrunedAtMs === null || atMs < this.lastPrunedAtMs || atMs - this.lastPrunedAtMs >= 60_000)) {
      this.lastPrunedAtMs = atMs;
      await this.triggerLog.prune(new Date(atMs - triggerLogDays * 86_400_000));
    }
    await this.endWaitsElsewhere(at);
    const markets = [
      ...(await this.store.activeMarkets()).map((marketId) => ({ marketId, marketKind: 'ours' as const })),
      ...(await this.store.activeMarkets('venue')).map((marketId) => ({ marketId, marketKind: 'venue' as const })),
    ];
    let fired = 0;
    let held = 0;
    let refused = 0;
    const refusals: Record<string, number> = {};

    for (const { marketId, marketKind } of markets) {
      const report = await this.evaluateMarketAlreadyExpired(marketId, at, marketKind);
      for (const result of report.results) {
        if (result.outcome.kind === 'fire') {
          fired += 1;
          continue;
        }
        if (result.outcome.kind === 'hold') {
          held += 1;
          continue;
        }
        refused += 1;
        refusals[result.outcome.code] = (refusals[result.outcome.code] ?? 0) + 1;
      }
    }

    return { markets: markets.length, fired, held, refused, refusals };
  }

  /**
   * One look at everything that waits for more than one price. A market that can't be read keeps nobody else waiting, and a look that ends early
   * (a restart, an answer that never came) leaves each alert where it was.
   */
  async evaluateDueWatches(at: Date = new Date()): Promise<{ readonly fired: number; readonly held: number; readonly unread: number }> {
    const count = { fired: 0, held: 0, unread: 0 };
    const byMarket = new Map<string, WatchingAlert[]>();
    for (const alert of await this.store.activeWatches()) byMarket.set(alert.marketId, [...(byMarket.get(alert.marketId) ?? []), alert]);
    const groups = [...byMarket.values()];
    /** What is judged as it happens: each look that could tell is written down, so that the list can say when nobody watched. */
    const looked: string[] = [];
    const here = [...byMarket.values()].flat().some(isWaiting) ? await this.venueMarks.exchange() : null;
    const work = async (): Promise<void> => {
      for (let group = groups.shift(); group; group = groups.shift())
        for (const alert of group) {
          // A waiting order is judged up to its end, also after it.
          if (!isWaiting(alert) && alert.expiresAt && alert.expiresAt <= at) continue;
          const outcome = isWaiting(alert) ? await this.applyWatchedWait(alert, at, here) : await this.applyWatch(alert, at);
          count[outcome] += 1;
          if (outcome !== 'unread' && alert.watch.on === 'touch') looked.push(alert.id);
        }
    };
    await Promise.all(Array.from({ length: WATCHED_AT_ONCE }, work));
    await this.store.markChecked(looked, at);
    return count;
  }

  /**
   * The message comes first, under a name that only this ring has: the candle it happened on, or the count of the ring. A stop between the message and
   * the row is finished by the next look with the same message, never with a second one.
   */
  private async applyWatch(alert: WatchingAlert, now: Date): Promise<'fired' | 'held' | 'unread'> {
    if (!this.watching || this.namedOutOfAppRefusal()) return 'unread';
    const repeating = alert.frequency === 'every_crossing';
    if (!repeating && typeof this.notify.findBySource === 'function') {
      const told = await this.notify.findBySource(alert.userId, WATCH_RANG.sourceSubject, onceKey(alert));
      if (told)
        return this.ringWatch(alert, { message: told, price: String(told.params['markPrice'] ?? alert.targetPrice), at: told.createdAt });
    }
    const verdict = await judgeWatch(alert, this.watching, now);
    if (verdict.kind === 'unread') return 'unread';
    if (verdict.kind === 'hold') {
      if (verdict.where !== null && verdict.where !== alert.lastSide) await this.store.setLastSide(alert.userId, alert.id, verdict.where);
      if (verdict.judgedTo) await this.store.judgedTo(alert.id, verdict.judgedTo);
      return 'held';
    }
    return this.ringWatch(alert, {
      message: watchMessage(alert, verdict),
      price: priceText(verdict.seen.price),
      at: verdict.at,
      ...(repeating ? { goesOn: verdict } : {}),
    });
  }

  /** An order that waits for a condition: judged like an alert on it, and then asked like any order that waited. */
  private async applyWatchedWait(
    alert: WatchingAlert & WaitingAlert,
    at: Date,
    here: Exchange | null,
  ): Promise<'fired' | 'held' | 'unread'> {
    const { watching } = this;
    if (!watching) return 'unread';
    const { outcome } = await this.applyWait(alert, {
      at,
      here,
      judge: async () => {
        const reader = { ...watching, ...(here ? { venueId: here.id } : {}) };
        const verdict = await judgeWatchedWait(alert, reader, { now: at, watchingSince: this.watchingSince });
        if (verdict.kind === 'hold' && verdict.where !== null && verdict.where !== alert.lastSide)
          await this.store.setLastSide(alert.userId, alert.id, verdict.where);
        return verdict;
      },
    });
    return outcome.kind === 'fire' ? 'fired' : outcome.kind === 'hold' ? 'held' : 'unread';
  }

  /** `goesOn`: it rings every time, and this is where it stands now. */
  private async ringWatch(alert: WatchingAlert, ring: WatchRing): Promise<'fired' | 'unread'> {
    const { message, price, at, goesOn } = ring;
    const everyTime = alert.watch.on === 'close' ? `${alert.id}:c${at.getTime()}` : `${alert.id}:n${alert.fireCount + 1}`;
    const created = await this.notify.create({
      userId: alert.userId,
      kind: WATCH_RANG.kind,
      titleKey: message.titleKey,
      bodyKey: message.bodyKey,
      params: message.params,
      ...(alert.channels !== null ? { askedChannels: alert.channels, onlyAsked: true } : {}),
      ...deskLink(alert, alert.marketId),
      severity: 'action',
      sourceSubject: WATCH_RANG.sourceSubject,
      sourceIdempotencyKey: goesOn ? everyTime : onceKey(alert),
    });
    if (created.notification === null && created.dispatch === null) return 'unread';
    const notificationId = created.notification?.id ?? created.dispatch?.notificationId ?? message.id ?? null;
    if ((await this.ownerLimits()).triggerLogDays !== null)
      await this.triggerLog.record(triggerOf(alert, price, at, notificationId, alert.fireCount + 1));
    if (goesOn) {
      await this.store.recordRepeat(alert.userId, alert.id, alert.fireCount, at, goesOn.where, this.burstRule() ?? undefined);
      await this.store.judgedTo(alert.id, goesOn.judgedTo);
    } else if (!(await this.deliveryOwed(alert.userId, created, notificationId))) await this.store.markFired(alert.userId, alert.id, at);
    return 'fired';
  }

  async evaluateMarket(marketId: string, at: Date = new Date(), marketKind: AlertMarketKind = 'ours'): Promise<EvaluateMarketReport> {
    await this.store.expireDue(at);
    return this.evaluateMarketAlreadyExpired(marketId, at, marketKind);
  }

  private async evaluateMarketAlreadyExpired(marketId: string, at: Date, marketKind: AlertMarketKind): Promise<EvaluateMarketReport> {
    const actives = await this.store.listActiveByMarket(marketId, marketKind);
    const results: EvaluateMarketReport['results'][number][] = [];
    const sides = [
      ...new Set(
        actives.flatMap((a) => {
          const route = quoteRoute(a);
          return route.kind === 'side' ? [route.side] : [];
        }),
      ),
    ];
    const { mark: quote, sides: bySide } = await this.sourcedBook({ marketId, marketKind }, sides, at);
    const whaleQuote: MarkQuote =
      marketKind === 'ours'
        ? await this.sourcedWhaleQuote(marketId, at)
        : { kind: 'unavailable', reason: 'refused', detail: 'no flow mark on a venue market' };

    const checked: string[] = [];
    let checkedTo = at;
    const candles = oncePerPass(this.venueMarks.candles);
    const here = actives.some(isWaiting) ? await this.venueMarks.exchange() : null;
    for (const alert of actives) {
      if (isWaiting(alert)) {
        const own = pricesOf(here, { mark: quote, candles }),
          judge = () => judgeWait(alert, { now: at, watchingSince: this.watchingSince, ...own });
        results.push({ alertId: alert.id, userId: alert.userId, ...(await this.applyWait(alert, { at, here, judge, mark: own.mark })) });
        continue;
      }
      const route = quoteRoute(alert);
      const ownQuote = route.kind === 'whale' ? whaleQuote : route.kind === 'side' ? sideQuote(bySide, route.side) : quote;
      if (ownQuote.kind === 'ok') {
        if (ownQuote.at < checkedTo) checkedTo = ownQuote.at;
        const last = alert.checkedAt?.getTime() ?? -Infinity;
        if (checkedTo.getTime() - last >= ALERT_CHECK_KEPT_EVERY_MS) checked.push(alert.id);
      }
      const applied = await this.applyEvaluation(alert, ownQuote, at);
      results.push({
        alertId: alert.id,
        userId: alert.userId,
        outcome: applied.outcome,
        notificationId: applied.notificationId,
      });
    }
    if (checked.length > 0) await this.store.markChecked(checked, checkedTo);

    return {
      marketId,
      mark: quote.kind === 'ok' ? quote.price : null,
      results,
    };
  }

  private async sourcedQuote(marketId: string, at: Date, marketKind: AlertMarketKind = 'ours'): Promise<MarkQuote> {
    const marks = this.marksFor(marketKind);
    const raw = await marks.quote(marketId, at);
    return acceptAlertMark(marks, raw, at);
  }

  private async sourcedBook(
    { marketId, marketKind }: { readonly marketId: string; readonly marketKind: AlertMarketKind },
    sides: readonly AlertPriceSide[],
    at: Date,
  ): Promise<{ mark: MarkQuote; sides: ReadonlyMap<AlertPriceSide, MarkQuote> }> {
    const marks = this.marksFor(marketKind);
    const out = new Map<AlertPriceSide, MarkQuote>();
    if (sides.length === 0 || !marks.quoteBook) {
      for (const side of sides) out.set(side, sideUnavailable);
      return { mark: await this.sourcedQuote(marketId, at, marketKind), sides: out };
    }
    const book = await marks.quoteBook(marketId, sides, at);
    for (const side of sides) out.set(side, acceptAlertMark(marks, book.sides.get(side) ?? sideUnavailable, at));
    return { mark: acceptAlertMark(marks, book.mark, at), sides: out };
  }

  private async sourcedWhaleQuote(marketId: string, at: Date): Promise<MarkQuote> {
    const raw = await this.whaleMarks.quote(marketId, at);
    return acceptAlertMark(this.whaleMarks, raw, at);
  }

  private async applyEvaluation(
    alert: PriceAlert,
    quote: MarkQuote,
    at: Date,
  ): Promise<{ outcome: AlertEvalOutcome; notificationId: string | null }> {
    const ooa = this.namedOutOfAppRefusal();
    let outcome = alert.kind === 'whale' ? evaluateWhaleAlert(alert, quote) : evaluatePriceAlert(alert, quote);
    if (outcome.kind === 'fire' && ooa) {
      outcome = { kind: 'refuse', code: ooa.code, detail: ooa.detail };
    }
    let notificationId: string | null = null;

    if (outcome.kind === 'hold' && outcome.side !== undefined && outcome.side !== alert.lastSide) {
      await this.store.setLastSide(alert.userId, alert.id, outcome.side);
    }

    const repeating = alert.frequency === 'every_crossing';
    let firing = outcome.kind === 'fire' ? { markPrice: outcome.markPrice, at } : null;
    if (firing === null && !ooa && !repeating && alert.status === 'active') firing = await this.unfinishedFiring(alert);

    if (firing !== null) {
      const seq = alert.fireCount + 1;
      const { markPrice, at: firedAt } = firing;
      const created = await this.fireNotification(alert, markPrice, firedAt, repeating ? seq : null);
      const reachedInbox = created.notification !== null || created.dispatch !== null;
      if (reachedInbox) {
        notificationId = created.notification?.id ?? created.dispatch?.notificationId ?? null;
        if (alert.webhookUrl) {
          await this.delivery.webhooks.enqueue({
            alertId: alert.id,
            seq,
            userId: alert.userId,
            url: alert.webhookUrl,
            body: await this.webhookBody(alert, markPrice, firedAt, seq),
            at: firedAt,
          });
        }
        if ((await this.ownerLimits()).triggerLogDays !== null) {
          await this.triggerLog.record(triggerOf(alert, markPrice, firedAt, notificationId, seq));
        }
        if (repeating)
          await this.store.recordRepeat(
            alert.userId,
            alert.id,
            alert.fireCount,
            firedAt,
            outcome.kind === 'fire' ? (outcome.side ?? null) : null,
            this.burstRule() ?? undefined,
          );
        else if (!(await this.deliveryOwed(alert.userId, created, notificationId)))
          await this.store.markFired(alert.userId, alert.id, firedAt);
      }
    }

    return { outcome, notificationId };
  }

  /**
   * One look at a waiting order. The message comes first and carries what happened, so a stop between it and the row is finished by
   * the next look with the same message, never with a second one.
   */
  private async applyWait(
    alert: WaitingAlert,
    look: {
      readonly at: Date;
      readonly here: Exchange | null;
      readonly judge: () => Promise<WaitVerdict>;
      readonly mark?: MarkQuote;
    },
  ): Promise<{ outcome: AlertEvalOutcome; notificationId: string | null }> {
    const { at, here, judge, mark } = look;
    // The next pass ends it. Until then no price here says anything about it.
    if (here === null || isElsewhere(alert.wait, here))
      return {
        outcome: { kind: 'refuse', code: 'alert.price_unavailable', detail: 'not the exchange it was written on' },
        notificationId: null,
      };
    const key = onceKey(alert);
    const told =
      typeof this.notify.findBySource === 'function' ? await this.notify.findBySource(alert.userId, WAIT_READY.sourceSubject, key) : null;
    let message: WaitMessage;
    let fired = told ? firedFromWire(told.params['fired']) : null;
    if (told && fired) {
      message = { titleKey: told.titleKey, bodyKey: told.bodyKey, params: told.params };
    } else {
      const verdict = await judge();
      if (verdict.kind === 'unread')
        return { outcome: { kind: 'refuse', code: 'alert.price_unavailable', detail: verdict.detail }, notificationId: null };
      if (verdict.kind === 'hold') {
        const last = alert.checkedAt?.getTime() ?? -Infinity;
        if (verdict.judgedTo && verdict.judgedTo.getTime() - last >= ALERT_CHECK_KEPT_EVERY_MS)
          await this.store.judgedTo(alert.id, verdict.judgedTo);
        return { outcome: stillWaiting(mark ?? null, alert.targetPrice), notificationId: null };
      }
      if (verdict.kind === 'ended') {
        if (verdict.unread)
          await this.notify.create({
            userId: alert.userId,
            kind: WAIT_ENDED.kind,
            ...waitEndedMessage(alert, verdict.unread),
            href: waitHref(alert),
            severity: 'action',
            sourceSubject: WAIT_ENDED.sourceSubject,
            sourceIdempotencyKey: `${alert.id}:ended`,
          });
        await this.store.settleWait(alert.id, {
          status: 'expired',
          unread: verdict.unread && { from: verdict.unread.from.toISOString(), to: verdict.unread.to.toISOString() },
        });
        return { outcome: { kind: 'refuse', code: 'alert.not_active', detail: 'the waiting order ended' }, notificationId: null };
      }
      fired = verdict;
      const { plan, owner, held } = alert.wait;
      const now =
        plan.do === 'order' || owner === null ? 'unknown' : await this.positions({ userId: alert.userId, owner, symbol: plan.symbol });
      message = waitMessage(alert, verdict, standingOf(plan, held, now));
    }

    const created = await this.notify.create({
      userId: alert.userId,
      kind: WAIT_READY.kind,
      ...message,
      href: waitHref(alert),
      severity: 'action',
      sourceSubject: WAIT_READY.sourceSubject,
      sourceIdempotencyKey: key,
    });
    const notificationId = created.notification?.id ?? created.dispatch?.notificationId ?? told?.id ?? null;
    const outcome: AlertEvalOutcome = { kind: 'fire', markPrice: fired.price };
    if (notificationId === null && at < alert.expiresAt) return { outcome, notificationId };
    if ((await this.ownerLimits()).triggerLogDays !== null)
      await this.triggerLog.record(triggerOf(alert, fired.price, fired.at, notificationId, alert.fireCount + 1));
    const owed = !alert.wait.answer && (await this.deliveryOwed(alert.userId, created, notificationId));
    await this.store.settleWait(alert.id, { status: 'fired', fired: firedWire(fired), at, owed });
    return { outcome, notificationId };
  }

  private async deliveryOwed(userId: string, created: CreateResult, notificationId: string | null): Promise<boolean> {
    if (!created.dispatch?.retry) return false;
    if (created.dispatch.outcomes.some((one) => one.untold)) return true;
    if (notificationId === null || typeof this.notify.deliveriesFor !== 'function') return true;
    const rows = await this.notify.deliveriesFor(userId, notificationId);
    return rows.some((row) => row.status === 'failed' || (row.status === 'pending' && row.attempts > 0));
  }

  private async unfinishedFiring(alert: PriceAlert): Promise<{ markPrice: string; at: Date } | null> {
    if (typeof this.notify.findBySource !== 'function') return null;
    const row = await this.notify.findBySource(alert.userId, FIRE_COPY[alert.kind].sourceSubject, onceKey(alert));
    const markPrice = row?.params['markPrice'];
    return row && typeof markPrice === 'string' ? { markPrice, at: row.createdAt } : null;
  }

  private async webhookBody(alert: PriceAlert, markPrice: string, at: Date, seq: number): Promise<Record<string, unknown>> {
    return {
      type: 'alert.fired',
      alertId: alert.id,
      fireNumber: seq,
      kind: alert.kind,
      market: await this.marketLabel(alert.marketId, at, marketKindOf(alert)),
      marketId: alert.marketId,
      condition: alert.condition,
      targetPrice: alert.targetPrice,
      markPrice,
      source: alert.source,
      firedAt: at.toISOString(),
      name: alert.name,
      message: alert.message ? renderAlertMessage(alert.message, alert, markPrice, at) : null,
    };
  }

  private async fireNotification(alert: PriceAlert, markPrice: string, at: Date, repeatNumber: number | null): Promise<CreateResult> {
    const copy = FIRE_COPY[alert.kind];
    const stockBody = alert.kind === 'price' ? FIRED_COPY[alert.source].plain : copy.bodyKey;
    const noteBody = alert.kind === 'price' ? FIRED_COPY[alert.source].noted : 'notify.alert.price.crossed.message.body';
    const market = await this.marketLabel(alert.marketId, at, marketKindOf(alert));
    return this.notify.create({
      userId: alert.userId,
      kind: copy.kind,
      titleKey: alert.name ? 'notify.alert.price.crossed.named.title' : copy.titleKey,
      bodyKey: !alert.message ? stockBody : usesPlaceholder(alert.message) ? 'notify.alert.price.crossed.message.body' : noteBody,
      ...(alert.channels !== null ? { askedChannels: alert.channels, onlyAsked: true } : {}),
      params: {
        market,
        firedAt: `${at.toISOString().slice(0, 19).replace('T', ' ')} UTC`,
        alertId: alert.id,
        alertKind: alert.kind,
        marketId: alert.marketId,
        direction: firedSide(markPrice, alert),
        condition: alert.condition,
        targetPrice: alert.targetPrice,
        markPrice,
        ...(repeatNumber !== null ? { fireNumber: repeatNumber } : {}),
        ...(alert.name ? { name: alert.name } : {}),
        ...(alert.message ? { message: renderAlertMessage(alert.message, alert, markPrice, at) } : {}),
      },
      ...deskLink(alert, market),
      severity: 'action',
      sourceSubject: copy.sourceSubject,
      sourceIdempotencyKey: repeatNumber === null ? onceKey(alert) : `${alert.id}:n${repeatNumber}`,
    });
  }

  private namedOutOfAppRefusal() {
    const status = typeof this.notify.channelStatus === 'function' ? this.notify.channelStatus() : [];
    return outOfAppRequiredRefusal(status);
  }
}

/** A close is judged by its candle, so a missing live price does not end the wait; the sweep still counts that it had none. */
const stillWaiting = (mark: MarkQuote | null, written: string): AlertEvalOutcome =>
  mark === null || mark.kind === 'ok'
    ? { kind: 'hold', markPrice: mark?.price ?? written }
    : { kind: 'refuse', code: 'alert.price_unavailable', detail: mark.detail ?? mark.reason };

/** Several orders that wait for the same candle read it once per look. */
function oncePerPass(read: CandleReader): CandleReader {
  const reads = new Map<string, ReturnType<CandleReader>>();
  return (symbol, interval, span) => {
    const key = [symbol, interval, span.since.getTime(), span.before.getTime()].join('|');
    const known = reads.get(key) ?? read(symbol, interval, span);
    reads.set(key, known);
    return known;
  };
}

type WatchRing = {
  readonly message: Pick<Notification, 'titleKey' | 'bodyKey' | 'params'> & { readonly id?: string };
  readonly price: string;
  readonly at: Date;
  readonly goesOn?: { readonly where: Where; readonly judgedTo: Date };
};
/** So many markets are read side by side, so that a slow one doesn't hold up the rest and the exchange isn't asked for everything at once. */
const WATCHED_AT_ONCE = 4;
/** A watch rings when it turns round, so it is a crossing, whichever way it waits for. */
const watchCondition = ({ way }: Watch): AlertCondition =>
  way === 'through' ? 'crossing' : way === 'above' ? 'crossing_up' : 'crossing_down';
const onceKey = (alert: PriceAlert): string => (alert.fireCount === 0 ? `${alert.id}:once` : `${alert.id}:once:${alert.fireCount + 1}`);

function deskLink(alert: PriceAlert, market: string): { href: string } {
  if (marketKindOf(alert) !== 'venue')
    return { href: market === alert.marketId ? '/trade' : `/trade/spot/${encodeURIComponent(market.replace('/', '-'))}` };
  if (alert.marketId.endsWith('-PERP')) return { href: `/trade/perps?symbol=${encodeURIComponent(alert.marketId)}` };
  return { href: `/trade/spot/${encodeURIComponent(alert.marketId)}` };
}

const sideUnavailable: MarkQuote = { kind: 'unavailable', reason: 'refused', detail: NOTIFY_PRICE_SOURCE_UNAVAILABLE };

function quoteRoute(alert: PriceAlert): { kind: 'whale' } | { kind: 'side'; side: AlertPriceSide } | { kind: 'mark' } {
  if (alert.kind === 'whale') return { kind: 'whale' };
  if (alert.kind === 'price' && alert.source !== 'mark') return { kind: 'side', side: alert.source };
  return { kind: 'mark' };
}

function sideQuote(bySide: ReadonlyMap<AlertPriceSide, MarkQuote>, side: AlertPriceSide): MarkQuote {
  return bySide.get(side) ?? sideUnavailable;
}
