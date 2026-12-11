import { randomUUID } from 'node:crypto';
import { formatAmount, parseAmount, type Amount, type LedgerClient } from '@intafaced/ledger-client';
import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { TIER_ORDER, type Principal } from '@intafaced/auth';
import { otcSettleIdsFor } from '../spot/ids.js';
import {
  otcDeskLawStatusLine,
  otcMinNotionalFor,
  requirePublishedOtcDeskLaw,
  type OtcDeskLaw,
  UNPUBLISHED_OTC_DESK_LAW,
} from './desk-law.js';
import { logRefusalSpec } from '../refusal-spec-log.js';
import { OTC_DESK_LAW_RESIDUAL, OtcError, RFQ_ALLOCATION_RESIDUAL, RFQ_GIVE_UP_RESIDUAL } from './errors.js';
import { otcMakerRoutingStatus, OTC_MAKER_ROUTING_RESIDUAL } from './maker-routing.js';
import { otcMidFeedStatus, OTC_MID_FEED_RESIDUAL, type OtcMidFeedWiringStatus } from './mid-feed.js';
import { describeOtcPolicy } from './otc-policy.js';
import { NO_OTC_MIDS, normalizeOtcAsset, otcPairKey, type OtcMidSource } from './mid-source.js';
import {
  acceptOtcQuote,
  buildOtcQuote,
  expireOtcQuote,
  parseOtcMidPrice,
  parseRequiredOtcSize,
  presentBoundOtcFill,
  rankRfqQuotes,
  presentFirmRfq,
  presentOtcQuote,
  type BoundOtcFill,
  type OtcQuote,
  type OtcSide,
} from './rfq.js';
import { otcSettleKey, planOtcSettle, postOtcSettle } from './settle.js';
import {
  assertOtcConvertBounds,
  describeOtcConvertBounds,
  NO_OTC_CONVERT_BOUNDS,
  type OtcConvertBounds,
  type OtcConvertFlow,
} from './otc-convert-bounds.js';
import { assertOtcStakeGate, otcStakeGate } from './stake-gate.js';
import type { OtcStakeSource } from './stake-source.js';
import { MemoryOtcQuoteStore, type OtcQuoteStore, type OtcStoredQuote } from './quote-store.js';
import {
  listOtcMakers,
  selectOtcMakers,
  UNPUBLISHED_OTC_MAKER_DIRECTORY,
  type OtcMakerDirectory,
  type OtcMakerEntry,
} from './maker-directory.js';
import { TradingControlError, type TradingAdmissionPort } from '../controls/trading-controls.js';
import { businessPayload } from '../controls/business-payload.js';
import { assertEmailProved, type EmailProofSource } from '../spot/email-proof.js';

export interface OtcDeskServiceOptions {
  accountAdmission?: TradingAdmissionPort;
  emailProof?: EmailProofSource;
  law?: OtcDeskLaw;
  platformCounterpartyId?: string;
  midSource?: OtcMidSource;
  liveObservationFeed?: boolean;
  midFeedWiring?: OtcMidFeedWiringStatus;
  convertBounds?: OtcConvertBounds;
  store?: OtcQuoteStore;
  makerDirectory?: OtcMakerDirectory;
  now?: () => Date;
}

function assertDeskLevel(law: Extract<OtcDeskLaw, { published: true }>, principal: Principal): void {
  if (!law.minTier) {
    throw new OtcError(
      'The verification level for the desk is not set — the request refuses',
      'trade.otc_level_unset',
      OTC_DESK_LAW_RESIDUAL,
    );
  }
  if ((TIER_ORDER[principal.tier] ?? -1) < TIER_ORDER[law.minTier]) {
    throw new OtcError(
      `The desk prices for ${law.minTier} verification and above. Your account is at ${principal.tier ?? 'none'}.`,
      'trade.otc_level_insufficient',
    );
  }
}

export type OtcLedger = Pick<LedgerClient, 'getTxByKey'> & RecipePoster;

export class OtcDeskService {
  private readonly accountAdmission: TradingAdmissionPort | undefined;
  private readonly emailProof: EmailProofSource | undefined;
  private readonly store: OtcQuoteStore;
  private readonly convertBounds: OtcConvertBounds;
  private readonly law: OtcDeskLaw;
  private readonly platformCounterpartyId: string;
  private readonly midSource: OtcMidSource;
  private readonly liveObservationFeed: boolean;
  private readonly midFeedWiring: OtcMidFeedWiringStatus | null;
  private readonly makerDirectory: OtcMakerDirectory;
  private readonly now: () => Date;

  constructor(
    private readonly ledger: OtcLedger,
    private readonly stakes: OtcStakeSource,
    options: OtcDeskServiceOptions = {},
  ) {
    this.accountAdmission = options.accountAdmission;
    this.emailProof = options.emailProof;
    this.law = options.law ?? UNPUBLISHED_OTC_DESK_LAW;
    this.platformCounterpartyId = options.platformCounterpartyId ?? 'platform:otc-desk';
    this.midSource = options.midSource ?? NO_OTC_MIDS;
    this.liveObservationFeed = options.liveObservationFeed === true;
    this.midFeedWiring = options.midFeedWiring ?? null;
    this.store = options.store ?? new MemoryOtcQuoteStore();
    this.makerDirectory = options.makerDirectory ?? UNPUBLISHED_OTC_MAKER_DIRECTORY;
    this.convertBounds = options.convertBounds ?? NO_OTC_CONVERT_BOUNDS;
    this.now = options.now ?? (() => new Date());
  }

  listMakers() {
    return listOtcMakers(this.makerDirectory);
  }

  selectMakers(makerIds: readonly string[]) {
    return {
      makers: selectOtcMakers(this.makerDirectory, makerIds),
      selectCap: this.makerDirectory.published ? this.makerDirectory.selectCap : null,
    };
  }

  deskStatus() {
    return {
      published: this.law.published === true,
      statusLine: otcDeskLawStatusLine(this.law),
      residual: this.law.published === true ? null : OTC_DESK_LAW_RESIDUAL,
      assets: this.law.published === true ? (this.law.assets ?? null) : null,
      minTier: this.law.published === true ? (this.law.minTier ?? null) : null,
      makerRouting: otcMakerRoutingStatus(),
      midFeed: this.midFeedWiring ?? (this.liveObservationFeed ? otcMidFeedStatus(true) : describeOtcPolicy().bootMidFeedWiring),
      residuals: {
        deskLaw: this.law.published === true ? null : OTC_DESK_LAW_RESIDUAL,
        assets: this.law.published === true && this.law.assets?.length ? null : OTC_DESK_LAW_RESIDUAL,
        minTier: this.law.published === true && this.law.minTier ? null : OTC_DESK_LAW_RESIDUAL,
        makerRouting: OTC_MAKER_ROUTING_RESIDUAL,
        midFeed: this.midFeedWiring?.residual ?? (this.liveObservationFeed ? null : OTC_MID_FEED_RESIDUAL),
      },
    };
  }

  convertBoundsStatus() {
    return describeOtcConvertBounds(this.convertBounds);
  }

  async convertQuote(
    principal: Principal,
    input: { flow: OtcConvertFlow; side: OtcSide; baseAsset: string; quoteAsset: string; qty: string },
  ) {
    const law = requirePublishedOtcDeskLaw(this.law);
    assertDeskLevel(law, principal);
    if (input.flow === 'oneClickBuy' && input.side !== 'buy') {
      throw new OtcError('One-click buy only buys; use convert to sell', 'trade.convert_flow_side_refused');
    }
    assertOtcConvertBounds(this.convertBounds, input.flow, parseRequiredOtcSize(input.qty));
    const quote = await this.quote(
      principal,
      {
        side: input.side,
        baseAsset: input.baseAsset,
        quoteAsset: input.quoteAsset,
        qty: input.qty,
      },
      { desk: false },
    );
    return { flow: input.flow, ...quote, settleWindowMs: law.settleWindowMs ?? null };
  }

  async quote(
    principal: Principal,
    input: {
      side: OtcSide;
      baseAsset: string;
      quoteAsset: string;
      qty: string;
      makerId?: string;
      makerIds?: readonly string[];
    },
    options: { desk: boolean } = { desk: true },
  ) {
    const law = requirePublishedOtcDeskLaw(this.law);
    assertDeskLevel(law, principal);
    const qty = parseRequiredOtcSize(input.qty);

    let minNotional: Amount | null = null;
    if (options.desk) {
      const asset = normalizeOtcAsset(input.quoteAsset);
      minNotional = asset == null ? null : otcMinNotionalFor(law, asset);
      if (asset != null && minNotional == null) {
        throw new OtcError(`The desk minimum for ${asset} requests is not set — the request refuses`, 'trade.rfq_size_not_set');
      }
    }

    if (!law.assets?.length) {
      throw new OtcError('The desk asset list is not set — the request refuses', 'trade.otc_assets_unset', OTC_DESK_LAW_RESIDUAL);
    }
    const listedBase = normalizeOtcAsset(input.baseAsset);
    if (listedBase != null && !law.assets.includes(listedBase)) {
      const list = law.assets.length <= 10 ? law.assets.join(', ') : `${law.assets.length} assets`;
      throw new OtcError(`${listedBase} is not on the desk's asset list (${list})`, 'trade.otc_asset_unlisted');
    }

    let picked: readonly OtcMakerEntry[] = [];
    const pricesLocalTest = law.counterparty === 'platform';
    if (options.desk) {
      picked = selectOtcMakers(this.makerDirectory, input.makerIds ?? (input.makerId == null ? [] : [input.makerId]), { pricesLocalTest });
    } else if (law.counterparty === 'maker') {
      picked = selectOtcMakers(this.makerDirectory, [input.makerId ?? ''], { pricesLocalTest });
    }
    const asked = picked.map((m) => m.id);
    let quotingMaker: string | undefined;
    if (law.counterparty === 'maker') {
      quotingMaker = (input.makerId ?? (asked.length === 1 ? asked[0]! : '')).trim();
      if (!quotingMaker) {
        throw new OtcError(`At most 1 provider can quote one request on this desk (got ${asked.length})`, 'trade.otc_provider_cap');
      }
      if (!asked.includes(quotingMaker)) {
        throw new OtcError(`Provider ${quotingMaker} is not one of the providers asked`, 'trade.otc_provider_unknown');
      }
    }

    const stake = await this.stakes.stakeOf(principal.userId);
    assertOtcStakeGate(otcStakeGate({ stake, minStake: law.minStake }));

    const baseAsset = normalizeOtcAsset(input.baseAsset);
    const quoteAsset = normalizeOtcAsset(input.quoteAsset);
    const pair = baseAsset && quoteAsset ? otcPairKey(baseAsset, quoteAsset) : null;
    if (baseAsset == null || quoteAsset == null || pair == null) {
      throw new OtcError('OTC asset pair is not a usable pair of ledger asset ids', 'trade.otc_no_reference_price');
    }
    const sourced = await this.midSource(pair);
    if (sourced == null || String(sourced.mid).trim() === '') {
      throw new OtcError(
        `No reference mid for ${pair} — the desk refuses rather than quote off a price it cannot source`,
        'trade.otc_no_reference_price',
      );
    }
    const ageSeconds = (this.now().getTime() - sourced.asOf.getTime()) / 1_000;
    if (ageSeconds > law.maxMidAgeSeconds || ageSeconds < -30) {
      throw new OtcError(
        `Reference mid for ${pair} is not fresh (age ${Math.round(ageSeconds)}s, limit ${law.maxMidAgeSeconds}s) — refuse rather than invent`,
        'trade.otc_no_reference_price',
      );
    }
    const midPrice = parseOtcMidPrice(String(sourced.mid));

    const counterpartyId = law.counterparty === 'platform' ? this.platformCounterpartyId : quotingMaker!;
    const now = this.now();
    const base = {
      userId: principal.userId,
      side: input.side,
      baseAsset,
      quoteAsset,
      qty,
      midPrice,
      counterparty: law.counterparty,
      counterpartyId,
      now,
      quoteTtlMs: law.quoteTtlMs,
    };

    const quotes: OtcQuote[] = [];
    if (law.counterparty === 'platform' && options.desk) {
      const rfqId = randomUUID();
      picked.forEach((maker, i) => {
        quotes.push(
          buildOtcQuote({
            ...base,
            quoteId: i === 0 ? rfqId : randomUUID(),
            rfqId,
            rfqSeq: i + 1,
            makerId: maker.id,
            spreadBps: maker.spreadBps ?? law.spreadBps,
            test: maker.route === 'outside',
          }),
        );
      });
    } else {
      quotes.push(buildOtcQuote({ ...base, quoteId: randomUUID(), makerId: quotingMaker ?? null, spreadBps: law.spreadBps }));
    }

    for (const quote of quotes) {
      if (minNotional != null && quote.userNotional < minNotional) {
        throw new OtcError(`Below the desk minimum of ${formatAmount(minNotional)} ${quoteAsset}`, 'trade.rfq_below_minimum');
      }
    }

    await this.store.saveOpenRequest(quotes);
    return presentOtcQuote(rankRfqQuotes(quotes)[0]!);
  }

  async accept(
    principal: Principal,
    input: { quoteId: string; assertedPrice?: string },
  ) {
    assertDeskLevel(requirePublishedOtcDeskLaw(this.law), principal);
    const stored = await this.store.load(input.quoteId);
    if (!stored) {
      throw new OtcError('OTC quote not found', 'trade.otc_quote_missing');
    }
    if (stored.quote.userId !== principal.userId) {
      throw new OtcError('OTC quote not found', 'trade.otc_quote_missing');
    }
    if (stored.lifecycle === 'settled') {
      throw new OtcError('OTC quote already settled', 'trade.otc_already_settled');
    }
    if (stored.lifecycle === 'expired') {
      throw new OtcError('OTC quote expired — refuse rather than requote', 'trade.otc_quote_expired');
    }
    if (stored.lifecycle === 'bound') {
      if (input.assertedPrice != null && input.assertedPrice.trim() !== '') {
        const asserted = parseAmount(input.assertedPrice);
        if (asserted !== stored.bound.fillPrice) {
          throw new OtcError('Last look is not permitted — accept must honour the quoted price', 'trade.otc_last_look_forbidden');
        }
      }
      return presentBoundOtcFill(stored.bound);
    }

    let asserted: Amount | null = null;
    if (input.assertedPrice != null && input.assertedPrice.trim() !== '') {
      asserted = parseAmount(input.assertedPrice);
    }

    const taken = (await this.store.listRfq(stored.quote.rfqId)).find(
      (other) => other.quote.quoteId !== stored.quote.quoteId && (other.lifecycle === 'bound' || other.lifecycle === 'settled'),
    );
    if (taken) {
      throw new OtcError(`Another quote of request ${stored.quote.rfqId} was already accepted`, 'trade.rfq_other_quote_accepted');
    }

    if (!this.accountAdmission) throw new TradingControlError('authority.unavailable');
    const original = await this.accountAdmission.original(principal.userId, `otc:${stored.quote.quoteId}`);
    if (!original) await assertEmailProved(this.emailProof, principal.userId);
    const saved = (original?.payload as { bound?: Record<string, unknown> } | undefined)?.bound;
    const bound = saved
      ? ({
          ...saved,
          qty: parseAmount(String(saved.qty)),
          fillPrice: parseAmount(String(saved.fillPrice)),
          fillNotional: parseAmount(String(saved.fillNotional)),
        } as unknown as BoundOtcFill)
      : acceptOtcQuote({ quote: stored.quote, now: this.now(), assertedPrice: asserted });
    if (asserted !== null && asserted !== bound.fillPrice)
      throw new OtcError('Last look is not permitted', 'trade.otc_last_look_forbidden');
    await this.accountAdmission.admit(
      principal,
      'order.place',
      `otc:${stored.quote.quoteId}`,
      original?.payload ?? businessPayload({ quote: stored.quote, bound }),
    );
    await this.store.saveBound(stored.quote, bound);
    return presentBoundOtcFill(bound);
  }

  async settle(principal: Principal, input: { quoteId: string }) {
    const law = requirePublishedOtcDeskLaw(this.law);
    const stored = await this.store.load(input.quoteId);
    if (!stored || stored.lifecycle === 'open' || stored.lifecycle === 'expired') {
      throw new OtcError('OTC bound fill not found — accept first', 'trade.otc_quote_missing');
    }
    if (stored.bound.userId !== principal.userId) {
      throw new OtcError('OTC bound fill not found — accept first', 'trade.otc_quote_missing');
    }

    const { takerOrderId, makerOrderId, fillId } = otcSettleIdsFor(stored.bound.quoteId);
    if (stored.lifecycle === 'settled') {
      return {
        fillId,
        takerOrderId,
        makerOrderId,
        ...presentBoundOtcFill(stored.bound),
      };
    }
    const plan = planOtcSettle({
      law,
      bound: stored.bound,
      takerOrderId,
      makerOrderId,
      fillId,
    });
    const deadline = otcSettleDeadline(law, stored);
    if (this.now().getTime() > deadline && !(await this.ledger.getTxByKey(otcSettleKey(plan.mmHold)))) {
      throw new OtcError(
        `The settlement window for this quote closed at ${new Date(deadline).toISOString()} — nothing was settled or held`,
        'trade.rfq_window_passed',
      );
    }
    await postOtcSettle(this.ledger, plan);
    await this.store.saveSettled(stored.quote, stored.bound, this.now());
    return {
      fillId,
      takerOrderId,
      makerOrderId,
      ...presentBoundOtcFill(stored.bound),
    };
  }

  async rfqQuote(
    principal: Principal,
    input: { side: OtcSide; baseAsset: string; quoteAsset: string; qty: string; makerId?: string; makerIds?: readonly string[] },
  ) {
    try {
      const quoted = await this.quote(principal, input);
      const stored = await this.store.load(quoted.quoteId);
      if (!stored) {
        throw new OtcError('OTC quote not found', 'trade.otc_quote_missing');
      }
      const quotes = rankRfqQuotes((await this.store.listRfq(stored.quote.rfqId)).map((s) => s.quote));
      return {
        ...presentFirmRfq(stored.quote, { lifecycle: stored.lifecycle }),
        quotes: quotes.map((q, i) => ({ ...presentOtcQuote(q), rank: i + 1 })),
      };
    } catch (err) {
      if (err instanceof OtcError && err.code === 'trade.otc_no_reference_price') {
        throw new OtcError('Professional RFQ price is required — refuse rather than invent a mid', 'trade.rfq_missing_price');
      }
      throw err;
    }
  }

  async rfqAccept(principal: Principal, input: { quoteId: string; assertedPrice?: string }) {
    const bound = await this.accept(principal, input);
    const stored = await this.store.load(input.quoteId);
    if (!stored || (stored.lifecycle !== 'bound' && stored.lifecycle !== 'settled')) {
      throw new OtcError('OTC quote not found', 'trade.otc_quote_missing');
    }
    return presentFirmRfq(stored.quote, {
      lifecycle: stored.lifecycle,
      acceptedAt: bound.acceptedAt,
      fillPrice: stored.bound.fillPrice,
      ...this.settleWindowOf(stored),
    });
  }

  async rfqExpire(principal: Principal, input: { quoteId: string }) {
    const stored = await this.requireOwnedQuote(principal, input.quoteId);
    const next = expireOtcQuote({ lifecycle: stored.lifecycle });
    if (stored.lifecycle !== 'expired') {
      await this.store.saveExpired(stored.quote);
    }
    for (const other of await this.store.listRfq(stored.quote.rfqId)) {
      if (other.quote.quoteId !== stored.quote.quoteId && other.lifecycle === 'open') await this.store.saveExpired(other.quote);
    }
    return presentFirmRfq(stored.quote, { lifecycle: next });
  }

  async rfqGet(principal: Principal, quoteId: string) {
    const stored = await this.requireOwnedQuote(principal, quoteId);
    if (stored.lifecycle === 'open' || stored.lifecycle === 'expired') {
      return presentFirmRfq(stored.quote, { lifecycle: this.openOrLapsed(stored) });
    }
    return presentFirmRfq(stored.quote, {
      lifecycle: stored.lifecycle,
      acceptedAt: stored.bound.acceptedAt,
      fillPrice: stored.bound.fillPrice,
      ...this.settleWindowOf(stored),
    });
  }

  private settleWindowOf(stored: OtcStoredQuote): { settleBy: string | null; settleWindowMs: number | null } {
    if (this.law.published !== true || stored.lifecycle === 'open' || stored.lifecycle === 'expired') {
      return { settleBy: null, settleWindowMs: null };
    }
    return { settleBy: new Date(otcSettleDeadline(this.law, stored)).toISOString(), settleWindowMs: this.law.settleWindowMs ?? null };
  }

  rfqAllocate(_principal: Principal, _input: { quoteId: string }): never {
    logRefusalSpec('trade.rfq_allocation_refused');
    throw new OtcError(
      'Professional RFQ allocation is refuse-closed until owner law names sub-accounts, average price and breaks — never invent a split',
      'trade.rfq_allocation_refused',
      RFQ_ALLOCATION_RESIDUAL,
    );
  }

  rfqGiveUp(_principal: Principal, _input: { quoteId: string }): never {
    logRefusalSpec('trade.rfq_give_up_refused');
    throw new OtcError(
      'Professional RFQ give-up is refuse-closed until owner law names carrying account, affirmation and settlement instruction — never invent a clearing map',
      'trade.rfq_give_up_refused',
      RFQ_GIVE_UP_RESIDUAL,
    );
  }

  private openOrLapsed(stored: Extract<OtcStoredQuote, { lifecycle: 'open' | 'expired' }>): 'open' | 'expired' {
    if (stored.lifecycle === 'expired') return 'expired';
    const expiresAt = Date.parse(stored.quote.expiresAt);
    return Number.isFinite(expiresAt) && this.now().getTime() <= expiresAt ? 'open' : 'expired';
  }

  private async requireOwnedQuote(principal: Principal, quoteId: string) {
    const stored = await this.store.load(quoteId);
    if (!stored) {
      throw new OtcError('OTC quote not found', 'trade.otc_quote_missing');
    }
    if (stored.quote.userId !== principal.userId) {
      throw new OtcError('OTC quote not found', 'trade.otc_quote_missing');
    }
    return stored;
  }
}

export function otcSettleDeadline(
  law: Extract<OtcDeskLaw, { published: true }>,
  stored: Extract<OtcStoredQuote, { lifecycle: 'bound' | 'settled' }>,
): number {
  const from = law.settleWindowMs == null ? Date.parse(stored.quote.expiresAt) : Date.parse(stored.bound.acceptedAt) + law.settleWindowMs;
  return Number.isFinite(from) ? from : 0;
}
