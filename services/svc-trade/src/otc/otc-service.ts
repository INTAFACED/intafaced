import { randomUUID } from 'node:crypto';
import { formatAmount, parseAmount, type LedgerClient } from '@intafaced/ledger-client';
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
import { riskPass } from '../futures/overload.js';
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

type PublishedLaw = Extract<OtcDeskLaw, { published: true }>;

function assertDeskLevel(law: PublishedLaw, principal: Principal): void {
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

const settingsOf = (options: OtcDeskServiceOptions) => ({
  accountAdmission: options.accountAdmission,
  emailProof: options.emailProof,
  law: options.law ?? UNPUBLISHED_OTC_DESK_LAW,
  platformCounterpartyId: options.platformCounterpartyId ?? 'platform:otc-desk',
  midSource: options.midSource ?? NO_OTC_MIDS,
  liveObservationFeed: options.liveObservationFeed === true,
  midFeedWiring: options.midFeedWiring ?? null,
  store: options.store ?? new MemoryOtcQuoteStore(),
  makerDirectory: options.makerDirectory ?? UNPUBLISHED_OTC_MAKER_DIRECTORY,
  convertBounds: options.convertBounds ?? NO_OTC_CONVERT_BOUNDS,
  now: options.now ?? (() => new Date()),
});

const notFound = () => new OtcError('OTC quote not found', 'trade.otc_quote_missing');

export type OtcLedger = Pick<LedgerClient, 'getTxByKey'> & RecipePoster;

export class OtcDeskService {
  private readonly s: ReturnType<typeof settingsOf>;

  constructor(
    private readonly ledger: OtcLedger,
    private readonly stakes: OtcStakeSource,
    options: OtcDeskServiceOptions = {},
  ) {
    this.s = settingsOf(options);
  }

  listMakers() {
    return listOtcMakers(this.s.makerDirectory);
  }

  selectMakers(makerIds: readonly string[]) {
    const directory = this.s.makerDirectory;
    return { makers: selectOtcMakers(directory, makerIds), selectCap: directory.published ? directory.selectCap : null };
  }

  deskStatus() {
    const law = this.s.law.published === true ? this.s.law : null;
    const deskLaw = law ? null : OTC_DESK_LAW_RESIDUAL;
    const { midFeedWiring, liveObservationFeed } = this.s;
    return {
      published: law != null,
      statusLine: otcDeskLawStatusLine(this.s.law),
      residual: deskLaw,
      assets: law ? (law.assets ?? null) : null,
      minTier: law ? (law.minTier ?? null) : null,
      makerRouting: otcMakerRoutingStatus(),
      midFeed: midFeedWiring ?? (liveObservationFeed ? otcMidFeedStatus(true) : describeOtcPolicy().bootMidFeedWiring),
      residuals: {
        deskLaw,
        assets: law?.assets?.length ? null : OTC_DESK_LAW_RESIDUAL,
        minTier: law?.minTier ? null : OTC_DESK_LAW_RESIDUAL,
        makerRouting: OTC_MAKER_ROUTING_RESIDUAL,
        midFeed: midFeedWiring?.residual ?? (liveObservationFeed ? null : OTC_MID_FEED_RESIDUAL),
      },
    };
  }

  convertBoundsStatus() {
    return describeOtcConvertBounds(this.s.convertBounds);
  }

  async convertQuote(
    principal: Principal,
    input: { flow: OtcConvertFlow; side: OtcSide; baseAsset: string; quoteAsset: string; qty: string },
  ) {
    const law = requirePublishedOtcDeskLaw(this.s.law);
    assertDeskLevel(law, principal);
    const { flow, side, baseAsset, quoteAsset, qty } = input;
    if (flow === 'oneClickBuy' && side !== 'buy')
      throw new OtcError('One-click buy only buys; use convert to sell', 'trade.convert_flow_side_refused');
    assertOtcConvertBounds(this.s.convertBounds, flow, parseRequiredOtcSize(qty));
    const quote = await this.quote(principal, { side, baseAsset, quoteAsset, qty }, { desk: false });
    return { flow, ...quote, settleWindowMs: law.settleWindowMs ?? null };
  }

  async quote(
    principal: Principal,
    input: { side: OtcSide; baseAsset: string; quoteAsset: string; qty: string; makerId?: string; makerIds?: readonly string[] },
    options: { desk: boolean } = { desk: true },
  ) {
    const law = requirePublishedOtcDeskLaw(this.s.law);
    assertDeskLevel(law, principal);
    const qty = parseRequiredOtcSize(input.qty);
    const baseAsset = normalizeOtcAsset(input.baseAsset);
    const quoteAsset = normalizeOtcAsset(input.quoteAsset);
    const minNotional = options.desk && quoteAsset != null ? otcMinNotionalFor(law, quoteAsset) : null;
    if (options.desk && quoteAsset != null && minNotional == null) {
      throw new OtcError(`The desk minimum for ${quoteAsset} requests is not set — the request refuses`, 'trade.rfq_size_not_set');
    }
    if (!law.assets?.length) {
      throw new OtcError('The desk asset list is not set — the request refuses', 'trade.otc_assets_unset', OTC_DESK_LAW_RESIDUAL);
    }
    if (baseAsset != null && !law.assets.includes(baseAsset)) {
      const list = law.assets.length <= 10 ? law.assets.join(', ') : `${law.assets.length} assets`;
      throw new OtcError(`${baseAsset} is not on the desk's asset list (${list})`, 'trade.otc_asset_unlisted');
    }

    let picked: readonly OtcMakerEntry[] = [];
    const pricesLocalTest = law.counterparty === 'platform';
    if (options.desk) {
      picked = selectOtcMakers(this.s.makerDirectory, input.makerIds ?? (input.makerId == null ? [] : [input.makerId]), {
        pricesLocalTest,
      });
    } else if (law.counterparty === 'maker') {
      picked = selectOtcMakers(this.s.makerDirectory, [input.makerId ?? ''], { pricesLocalTest });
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
    if (stake < law.minStake) {
      throw new OtcError(
        `OTC staked-tier gate refused: stake ${formatAmount(stake)} < min ${formatAmount(law.minStake)}`,
        'trade.otc_stake_gate',
      );
    }

    const pair = baseAsset && quoteAsset ? otcPairKey(baseAsset, quoteAsset) : null;
    if (baseAsset == null || quoteAsset == null || pair == null) {
      throw new OtcError('OTC asset pair is not a usable pair of ledger asset ids', 'trade.otc_no_reference_price');
    }
    const sourced = await this.s.midSource(pair);
    if (sourced == null || String(sourced.mid).trim() === '') {
      throw new OtcError(
        `No reference mid for ${pair} — the desk refuses rather than quote off a price it cannot source`,
        'trade.otc_no_reference_price',
      );
    }
    const ageSeconds = (this.s.now().getTime() - sourced.asOf.getTime()) / 1_000;
    if (ageSeconds > law.maxMidAgeSeconds || ageSeconds < -30) {
      throw new OtcError(
        `Reference mid for ${pair} is not fresh (age ${Math.round(ageSeconds)}s, limit ${law.maxMidAgeSeconds}s) — refuse rather than invent`,
        'trade.otc_no_reference_price',
      );
    }
    const midPrice = parseOtcMidPrice(String(sourced.mid));
    const counterpartyId = law.counterparty === 'platform' ? this.s.platformCounterpartyId : quotingMaker!;
    const { counterparty, quoteTtlMs, spreadBps } = law;
    const base = {
      userId: principal.userId,
      side: input.side,
      baseAsset,
      quoteAsset,
      qty,
      midPrice,
      counterparty,
      counterpartyId,
      now: this.s.now(),
      quoteTtlMs,
    };
    const rfqId = randomUUID();
    const quotes =
      counterparty === 'platform' && options.desk
        ? picked.map((maker, i) =>
            buildOtcQuote({
              ...base,
              quoteId: i === 0 ? rfqId : randomUUID(),
              rfqId,
              rfqSeq: i + 1,
              makerId: maker.id,
              spreadBps: maker.spreadBps ?? spreadBps,
              test: maker.route === 'outside',
            }),
          )
        : [buildOtcQuote({ ...base, quoteId: rfqId, makerId: quotingMaker ?? null, spreadBps })];
    if (minNotional != null && quotes.some((quote) => quote.userNotional < minNotional)) {
      throw new OtcError(`Below the desk minimum of ${formatAmount(minNotional)} ${quoteAsset}`, 'trade.rfq_below_minimum');
    }
    await this.s.store.saveOpenRequest(quotes);
    return presentOtcQuote(rankRfqQuotes(quotes)[0]!);
  }

  async accept(principal: Principal, input: { quoteId: string; assertedPrice?: string }) {
    assertDeskLevel(requirePublishedOtcDeskLaw(this.s.law), principal);
    const stored = await this.requireOwnedQuote(principal, input.quoteId);
    if (stored.lifecycle === 'settled') throw new OtcError('OTC quote already settled', 'trade.otc_already_settled');
    if (stored.lifecycle === 'expired') throw new OtcError('OTC quote expired — refuse rather than requote', 'trade.otc_quote_expired');
    const asserted = input.assertedPrice != null && input.assertedPrice.trim() !== '' ? parseAmount(input.assertedPrice) : null;
    if (stored.lifecycle === 'bound') {
      if (asserted !== null && asserted !== stored.bound.fillPrice) {
        throw new OtcError('Last look is not permitted — accept must honour the quoted price', 'trade.otc_last_look_forbidden');
      }
      return presentBoundOtcFill(stored.bound);
    }

    const { quote } = stored;
    const taken = (await this.s.store.listRfq(quote.rfqId)).find(
      (other) => other.quote.quoteId !== quote.quoteId && (other.lifecycle === 'bound' || other.lifecycle === 'settled'),
    );
    if (taken) throw new OtcError(`Another quote of request ${quote.rfqId} was already accepted`, 'trade.rfq_other_quote_accepted');

    const admission = this.s.accountAdmission;
    if (!admission) throw new TradingControlError('authority.unavailable');
    const original = await admission.original(principal.userId, `otc:${quote.quoteId}`);
    if (!original) await assertEmailProved(this.s.emailProof, principal.userId);
    const saved = (original?.payload as { bound?: Record<string, unknown> } | undefined)?.bound;
    const bound = saved
      ? ({
          ...saved,
          qty: parseAmount(String(saved.qty)),
          fillPrice: parseAmount(String(saved.fillPrice)),
          fillNotional: parseAmount(String(saved.fillNotional)),
        } as unknown as BoundOtcFill)
      : acceptOtcQuote({ quote, now: this.s.now(), assertedPrice: asserted });
    if (asserted !== null && asserted !== bound.fillPrice)
      throw new OtcError('Last look is not permitted', 'trade.otc_last_look_forbidden');
    await admission.admit(
      principal,
      riskPass('order.place', 'not_an_order_on_our_book'),
      `otc:${quote.quoteId}`,
      original?.payload ?? businessPayload({ quote, bound }),
    );
    await this.s.store.saveBound(quote, bound);
    return presentBoundOtcFill(bound);
  }

  async settle(principal: Principal, input: { quoteId: string }) {
    const law = requirePublishedOtcDeskLaw(this.s.law);
    const stored = await this.s.store.load(input.quoteId);
    if (!stored || stored.lifecycle === 'open' || stored.lifecycle === 'expired' || stored.bound.userId !== principal.userId) {
      throw new OtcError('OTC bound fill not found — accept first', 'trade.otc_quote_missing');
    }
    const { takerOrderId, makerOrderId, fillId } = otcSettleIdsFor(stored.bound.quoteId);
    const settled = { fillId, takerOrderId, makerOrderId, ...presentBoundOtcFill(stored.bound) };
    if (stored.lifecycle === 'settled') return settled;
    const plan = planOtcSettle({ law, bound: stored.bound, takerOrderId, makerOrderId, fillId });
    const deadline = otcSettleDeadline(law, stored);
    if (this.s.now().getTime() > deadline && !(await this.ledger.getTxByKey(otcSettleKey(plan.mmHold)))) {
      throw new OtcError(
        `The settlement window for this quote closed at ${new Date(deadline).toISOString()} — nothing was settled or held`,
        'trade.rfq_window_passed',
      );
    }
    await postOtcSettle(this.ledger, plan);
    await this.s.store.saveSettled(stored.quote, stored.bound, this.s.now());
    return settled;
  }

  async rfqQuote(
    principal: Principal,
    input: { side: OtcSide; baseAsset: string; quoteAsset: string; qty: string; makerId?: string; makerIds?: readonly string[] },
  ) {
    try {
      const quoted = await this.quote(principal, input);
      const stored = await this.s.store.load(quoted.quoteId);
      if (!stored) throw notFound();
      const quotes = rankRfqQuotes((await this.s.store.listRfq(stored.quote.rfqId)).map((s) => s.quote));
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
    const stored = await this.s.store.load(input.quoteId);
    if (!stored || (stored.lifecycle !== 'bound' && stored.lifecycle !== 'settled')) throw notFound();
    return this.presentBound(stored, bound.acceptedAt);
  }

  async rfqExpire(principal: Principal, input: { quoteId: string }) {
    const stored = await this.requireOwnedQuote(principal, input.quoteId);
    const next = expireOtcQuote({ lifecycle: stored.lifecycle });
    if (stored.lifecycle !== 'expired') await this.s.store.saveExpired(stored.quote);
    for (const other of await this.s.store.listRfq(stored.quote.rfqId)) {
      if (other.quote.quoteId !== stored.quote.quoteId && other.lifecycle === 'open') await this.s.store.saveExpired(other.quote);
    }
    return presentFirmRfq(stored.quote, { lifecycle: next });
  }

  async rfqGet(principal: Principal, quoteId: string) {
    const stored = await this.requireOwnedQuote(principal, quoteId);
    if (stored.lifecycle !== 'open' && stored.lifecycle !== 'expired') return this.presentBound(stored, stored.bound.acceptedAt);
    const expiresAt = Date.parse(stored.quote.expiresAt);
    const open = stored.lifecycle === 'open' && Number.isFinite(expiresAt) && this.s.now().getTime() <= expiresAt;
    return presentFirmRfq(stored.quote, { lifecycle: open ? 'open' : 'expired' });
  }

  private presentBound(stored: Extract<OtcStoredQuote, { lifecycle: 'bound' | 'settled' }>, acceptedAt: string) {
    const law = this.s.law;
    return presentFirmRfq(stored.quote, {
      lifecycle: stored.lifecycle,
      acceptedAt,
      fillPrice: stored.bound.fillPrice,
      settleBy: law.published === true ? new Date(otcSettleDeadline(law, stored)).toISOString() : null,
      settleWindowMs: law.published === true ? (law.settleWindowMs ?? null) : null,
    });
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

  private async requireOwnedQuote(principal: Principal, quoteId: string) {
    const stored = await this.s.store.load(quoteId);
    if (!stored || stored.quote.userId !== principal.userId) throw notFound();
    return stored;
  }
}

export function otcSettleDeadline(law: PublishedLaw, stored: Extract<OtcStoredQuote, { lifecycle: 'bound' | 'settled' }>): number {
  const from = law.settleWindowMs == null ? Date.parse(stored.quote.expiresAt) : Date.parse(stored.bound.acceptedAt) + law.settleWindowMs;
  return Number.isFinite(from) ? from : 0;
}
