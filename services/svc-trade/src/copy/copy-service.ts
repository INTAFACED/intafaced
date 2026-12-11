import { listSettlements, reconcileSettlements, sqlSettlementOversight } from './settlement-oversight.js';
import { NO_PAUSES, mirrorPausedReason, type PauseSnapshot } from './platform-pauses.js';
import type { Sql } from 'postgres';
import { formatAmount, parseAmount, type Amount, type LedgerClient } from '@intafaced/ledger-client';
import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { requireScope, type Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import { StepUpCheckError } from '@intafaced/contracts/step-up-check';
import type { AlgoQuotedMark } from '../algo/types.js';
import {
  copyLimitPriceFromPlan,
  copyMirrorClientOrderId,
  parseCopyPlaceMirrorFlag,
  COPY_AUTO_MIRROR_PLACE_RESIDUAL,
  COPY_AUTO_MIRROR_PLACE_SOCKET,
  COPY_PAPER_LIVE_RESIDUAL,
  COPY_PLACE_DISABLED_RESIDUAL,
  type InspectCopyMarket,
  type PlaceFollowerOrderPort,
} from './auto-mirror-place.js';
import { logRefusalSpec } from '../refusal-spec-log.js';
import { presentCopyOpsStatus, presentCustomerCopyDesk, type CopyDeskFacts } from './desk-status.js';
import { COPY_FEE_SHARE_RESIDUAL, CopyError } from './errors.js';
import { NO_COPY_NOTICES, type CopyNotices } from './copy-notices.js';
import {
  requirePublishedCopyFeeShareLaw,
  UNPUBLISHED_COPY_FEE_SHARE_LAW,
  UNPUBLISHED_COPY_JURISDICTION_LAW,
  type CopyFeeShareLaw,
  type CopyJurisdictionLaw,
} from './fee-share-law.js';
import {
  applyCopyFlatten,
  COPY_FLATTEN_REFUSED_RESIDUAL,
  flattenFollowerCopyPosition,
  presentCopyFlattenAck,
  type FlattenCopyPositionPort,
} from './copy-flatten.js';
import {
  applyCopyDetach,
  applyCopyLeave,
  applyCopyPause,
  applyCopyResume,
  applyCopyStop,
  applyCopyStopCloseOnly,
  followRelationshipState,
  presentCopyControlAck,
  requireCopyFollowId,
  requireNewCopyIntentAllowed,
  copyFollowHoldsLeader,
} from './copy-lifecycle.js';
import {
  assertCopyRegionAllowed,
  copyRegionClosed,
  parseCopyEnvelope,
  presentCopyFollow,
  type CopyCursor,
  type CopyEnvelope,
  type CopyFollow,
  type PresentCopyFollow,
} from './follows.js';
import { randomUUID } from 'node:crypto';
import {
  assertMayFollow,
  assertReserveFits,
  copyFollowIdFor,
  copyQuoteAsset,
  freeSpotBalance,
  totalInAsset,
  type CopyTier,
} from './follow-gate.js';
import {
  assertCopyCaps,
  assertCopyMinInvestment,
  copyOwnerDay,
  copySmartSyncFrom,
  parseCopySizingMode,
  parseOptionalCopyCap,
  type CopyMinInvestment,
  type CopyOwnerDay,
  type CopySizingModeInput,
} from './follow-rules.js';
import {
  attributeCopyFeeShare,
  canonicalizeCopyFillId,
  planCopyFeeShareSettle,
  postCopyFeeShareSettle,
  presentFeeShareAttribution,
  refusePnlLinkedCopyFee,
} from './fee-share.js';
import { parseLeaderFillObservation, planMirror, presentMirrorPlan, refuseCopyLeaderRanking, type MirrorSide } from './mirror.js';
import {
  MemoryCopyFollowStore,
  isPendingFeeShareClaim,
  rethrowCopyFollowUnique,
  stampedPendingFeeShareReserve,
  type CopyFollowStore,
} from './follow-store.js';
import { generateCopySessionKey, requireUnrevokedCopySessionKey } from './session-key.js';
import { captureAlgoPlaceGrant, principalFromAlgoGrant } from '../algo/durable-principal.js';
import type { TradingAdmissionPort } from '../controls/trading-controls.js';
import { TradingControlError } from '../controls/trading-controls.js';
import { businessPayload } from '../controls/business-payload.js';
import {
  bindCopyFollowerLimits,
  bindEnvelopeLimits,
  envelopeWithBoundLimits,
  followerLimitsFromEnvelope,
  type CopyLeaderLimitSettings,
} from './follower-limits.js';
import { assertCopyConcurrency, assertCopySlippage, assertLeverageUnsupported, drawdownDecision } from './follow-limits-extra.js';
import { followResultFigure, readFollowResult, type FollowResult } from './follow-result.js';
import {
  MemoryMirrorEventLog,
  observeCopyMirrorFill,
  recordPlaceMirrorEvents,
  recordPlanMirrorEvents,
  type CopyMirrorFillNotice,
  type MirrorEventLog,
} from './mirror-events.js';
import { exportMirrorTrail, listMirrorTrail, type MirrorTrailPage, type MirrorTrailQuery } from './mirror-trail.js';
import {
  LeaderDirectory,
  memoryLeaderDirectory,
  type ListLeadersQuery,
  type OperatorListingResult,
  type SetLeaderStateInput,
} from './leader-directory.js';
import type { LeaderDirectoryPage } from './leader-listing.js';
import {
  decodeLeaderTradesCursor,
  leaderTradesLimit,
  pageLeaderTrades,
  pairLeaderTrades,
  UNPUBLISHED_COPY_METRIC_DEFINITIONS,
  presentLeaderProfile,
  readLeaderOrderFills,
  type CopyMetricDefinitions,
  type LeaderProfile,
  type LeaderTradesPage,
} from './leader-profile.js';
import type { LeaderEventsPage } from './leader-events.js';
import type { UpsertLeaderListingInput } from './leader-listing.js';
import { CopyCloseError } from './copy-close-errors.js';
import { copyCloseAttemptKey, copyCloseKey, type CopyClosePort } from './copy-close.js';
import {
  copiedMarketPositions,
  copiedPositionWire,
  sellableInMarket,
  sqlCopiedPositions,
  type ReadCopiedPositions,
} from './copied-positions.js';
import {
  LEAD_EARNINGS_PAGE_MAX,
  presentLeadEarnings,
  presentLeadLevel,
  refuseLeadMaxRatio,
  refuseLeadProfitShare,
  sqlLeadFeeShares,
  type ReadLeadFeeShares,
} from './lead-desk.js';
import { readMyCopyFees, type MyCopyFees, type MyCopyFeesDeps } from './my-copy-fees.js';
import { COPY_SKIP_LOG_LIMIT, asCopySkipReason, copySkipReasonFor, isCopySkipRefusal, recordCopySkip } from './skip-log.js';

export type FollowerFillFee = {
  readonly fillId: string;
  readonly userId: string;
  readonly feeAsset: string;
  readonly feeAmount: Amount;
  readonly createdAt?: Date;
};

export type LookupFollowerFillFeePort = (fillId: string) => Promise<FollowerFillFee | null>;

export type LeaderFill = {
  readonly fillId: string;
  readonly userId: string;
  readonly marketId: string;
  readonly side: MirrorSide;
  readonly qty: Amount;
  readonly notional: Amount;
  readonly price?: Amount;
  readonly notLead?: boolean;
};

export type LookupLeaderFillPort = (fillId: string, leaderId?: string) => Promise<LeaderFill | null>;

export type CheckVenueFollowAnswer =
  | { readonly followId: string; readonly follow: PresentCopyFollow }
  | { readonly followId: string; readonly follow: null; readonly quoteAsset: string; readonly maxAggregateExposure: string };

export type CopyPosition = {
  readonly orderId: string;
  readonly market: string;
  readonly side: 'buy' | 'sell';
  readonly qty: string;
  readonly filledQty: string;
  readonly price: string;
  readonly status: string;
  readonly placedAt: string;
  readonly venue?: CopyPositionOnVenue;
};

export type CopyPositionOnVenue = {
  readonly venueName: string;
  readonly test: boolean;
  readonly asOf: string;
  readonly placedBy: string;
  readonly fills: ReadonlyArray<{
    readonly fillId: string;
    readonly amount: string;
    readonly price: string;
    readonly venueFee: string;
    readonly builderFee: string;
    readonly feeAsset: string;
    readonly filledAt: string;
  }>;
};

export type ListLeaderFillsSincePort = (
  leaderId: string,
  after: CopyCursor,
  limit: number,
  followId?: string,
) => Promise<ReadonlyArray<{ readonly fillId: string; readonly marketId: string; readonly at: Date }>>;

const LEADER_FILL_MISSING = 'Leader fill not found — refuse rather than invent observation from caller qty/notional';

export interface CopyServiceOptions {
  feeShareLaw?: CopyFeeShareLaw;
  feeSharePoster?: RecipePoster;
  notices?: CopyNotices;
  stepUp?: StepUpCheck | null;
  gridUnusedReserves?: (userId: string, asset: string) => Promise<Amount>;
  minTier?: CopyTier | null;
  minInvestment?: CopyMinInvestment;
  ownerDay?: CopyOwnerDay;
  jurisdictionLaw?: CopyJurisdictionLaw;
  now?: () => Date;
  store?: CopyFollowStore;
  placeFollowerOrder?: PlaceFollowerOrderPort;
  accountAdmission?: TradingAdmissionPort;
  placeMirrorEnabled?: boolean;
  inspectMarket?: InspectCopyMarket;
  platformPauses?: () => Promise<PauseSnapshot>;
  lookupFollowerFillFee?: LookupFollowerFillFeePort;
  lookupLeaderFill?: LookupLeaderFillPort;
  listLeaderFillsSince?: ListLeaderFillsSincePort;
  flattenCopyPosition?: FlattenCopyPositionPort;
  mirrorEvents?: MirrorEventLog;
  sql?: Sql;
  lookupMark?: (marketId: string) => Promise<AlgoQuotedMark | null>;
  leadFeeShares?: ReadLeadFeeShares;
  myCopyFees?: MyCopyFeesDeps;
  directory?: LeaderDirectory;
  metricDefinitions?: CopyMetricDefinitions;
  readResultFigure?: (follow: CopyFollow) => Promise<{ figure: Amount | null; missing: string | null }>;
  copiedPositions?: ReadCopiedPositions;
  copyClose?: CopyClosePort;
  venueFollows?: VenueFollowsPort;
}

export interface VenueFollowsPort {
  bind(followerId: string, followId: string, accountId: string, quoteAsset: string, at: Date): Promise<void>;
  copiedOrders(followId: string, followerId: string): Promise<CopyPosition[] | null>;
  openCopies(followId: string, followerId: string): Promise<number | null>;
  followResult(follow: CopyFollow, now: Date): Promise<FollowResult | null>;
}

type FollowRef = { followId: string };
export type CopyFlattenInput = { followId: string; requestId?: string | null; stepUpApprovalId?: string | null };
const COPY_FLATTEN_REQUEST_KEY = /^[A-Za-z0-9:._-]{8,64}$/;
const COPY_STEP_UP_REQUEST_ID_MAX = 128;

type PlanMirrorInput = {
  followId: string;
  fillId: string;
  marketId: string;
  side: MirrorSide;
  qty: string;
  notional: string;
  leaderSettings?: CopyLeaderLimitSettings;
  sessionLoss?: string;
};

type SettleFeeShareInput = {
  followId: string;
  fillId: string;
  followerFillId?: string;
  assetId: string;
  followerFillNotional: string;
  protocolFeeBps: number;
  fillFeeAmount?: string;
};

export const TRADE_LIST_MY_FOLLOWS_LIMIT_UNSET = 'trade.list_my_follows_limit_unset' as const;
const LIST_MY_FOLLOWS_LIMIT_MAX = 500;

export class ListMyFollowsLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof TRADE_LIST_MY_FOLLOWS_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'ListMyFollowsLimitUnsetError';
  }
}

export function publishedListMyFollowsLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > LIST_MY_FOLLOWS_LIMIT_MAX) {
    throw new ListMyFollowsLimitUnsetError('listMyFollows limit is unset — refuse to invent 50', TRADE_LIST_MY_FOLLOWS_LIMIT_UNSET);
  }
  return value;
}

export class CopyService {
  private readonly accountAdmission: TradingAdmissionPort | undefined;
  private readonly store: CopyFollowStore;
  private readonly feeShareLaw: CopyFeeShareLaw;
  private readonly jurisdictionLaw: CopyJurisdictionLaw;
  private readonly now: () => Date;
  private readonly placeFollowerOrder: PlaceFollowerOrderPort | null;
  private readonly placeMirrorEnabled: boolean;
  private readonly platformPauses: () => Promise<PauseSnapshot>;
  private readonly inspectMarket: InspectCopyMarket | null;
  private readonly lookupFollowerFillFee: LookupFollowerFillFeePort | null;
  private readonly lookupLeaderFill: LookupLeaderFillPort | null;
  private readonly listLeaderFillsSince: ListLeaderFillsSincePort | null;
  private readonly flattenCopyPosition: FlattenCopyPositionPort | null;
  private readonly mirrorEvents: MirrorEventLog;
  private readonly sql: Sql | null;
  private readonly lookupMark: ((marketId: string) => Promise<AlgoQuotedMark | null>) | null;
  private readonly directory: LeaderDirectory;
  private readonly metricDefinitions: CopyMetricDefinitions;
  private readonly minTier: CopyTier | null;
  private readonly minInvestment: CopyMinInvestment;
  private readonly ownerDay: CopyOwnerDay;
  private readonly readResultFigure: ((follow: CopyFollow) => Promise<{ figure: Amount | null; missing: string | null }>) | null;
  private readonly gridUnusedReserves: (userId: string, asset: string) => Promise<Amount>;
  private readonly copiedPositionsPort: ReadCopiedPositions | null;
  private readonly leadFeeShares: ReadLeadFeeShares | null;
  private readonly myCopyFeesDeps: MyCopyFeesDeps | null;
  private readonly copyClose: CopyClosePort | null;
  private readonly stepUp: StepUpCheck | null;
  private readonly notices: CopyNotices;
  private readonly venueFollows: VenueFollowsPort | null;
  private readonly feeSharePoster: RecipePoster | null;

  constructor(
    private readonly ledger: LedgerClient,
    options: CopyServiceOptions = {},
  ) {
    this.accountAdmission = options.accountAdmission;
    this.feeShareLaw = options.feeShareLaw ?? UNPUBLISHED_COPY_FEE_SHARE_LAW;
    this.feeSharePoster = options.feeSharePoster ?? null;
    this.jurisdictionLaw = options.jurisdictionLaw ?? UNPUBLISHED_COPY_JURISDICTION_LAW;
    this.now = options.now ?? (() => new Date());
    this.store = options.store ?? new MemoryCopyFollowStore();
    this.placeFollowerOrder = options.placeFollowerOrder ?? null;
    this.placeMirrorEnabled = options.placeMirrorEnabled ?? parseCopyPlaceMirrorFlag(process.env.TRADE_COPY_PLACE_MIRROR);
    this.platformPauses = options.platformPauses ?? (async () => NO_PAUSES);
    this.inspectMarket = options.inspectMarket ?? null;
    this.lookupFollowerFillFee = options.lookupFollowerFillFee ?? null;
    this.lookupLeaderFill = options.lookupLeaderFill ?? null;
    this.listLeaderFillsSince = options.listLeaderFillsSince ?? null;
    this.flattenCopyPosition = options.flattenCopyPosition ?? null;
    this.mirrorEvents = options.mirrorEvents ?? new MemoryMirrorEventLog();
    this.sql = options.sql ?? null;
    this.lookupMark = options.lookupMark ?? null;
    this.readResultFigure = options.readResultFigure ?? null;
    this.gridUnusedReserves = options.gridUnusedReserves ?? (async () => 0n);
    this.copiedPositionsPort = options.copiedPositions ?? (options.sql ? sqlCopiedPositions(options.sql) : null);
    this.leadFeeShares = options.leadFeeShares ?? (options.sql ? sqlLeadFeeShares(options.sql) : null);
    this.myCopyFeesDeps = options.myCopyFees ?? null;
    this.copyClose = options.copyClose ?? null;
    this.stepUp = options.stepUp ?? null;
    this.notices = options.notices ?? NO_COPY_NOTICES;
    this.venueFollows = options.venueFollows ?? null;
    this.metricDefinitions = options.metricDefinitions ?? UNPUBLISHED_COPY_METRIC_DEFINITIONS;
    this.minTier = options.minTier ?? null;
    this.minInvestment = options.minInvestment ?? { published: false };
    this.ownerDay = options.ownerDay ?? { published: false };
    this.directory =
      options.directory ??
      memoryLeaderDirectory({
        now: this.now,
        feeShareLaw: this.feeShareLaw,
        countActive: (leaderId) => this.store.countActiveFollowsByLeader(leaderId),
      });
  }

  private async presentFollow(follow: CopyFollow, currentExposure: Amount = 0n) {
    return presentCopyFollow(follow, currentExposure, await this.directory.listingIdentity(follow.leaderId));
  }

  private deskFacts(): CopyDeskFacts {
    return {
      mounted: true,
      fee: this.feeShareLaw,
      jurisdiction: this.jurisdictionLaw,
      placeEnabled: this.placeMirrorEnabled && this.placeFollowerOrder !== null,
      minInvestment: this.minInvestment,
    };
  }

  deskStatus() {
    return presentCustomerCopyDesk(this.deskFacts());
  }

  opsStatus() {
    return presentCopyOpsStatus(this.deskFacts());
  }

  private blankLawRefusal(err: unknown): never {
    if (err instanceof CopyError && (err.code === 'trade.copy_fee_share_blank' || err.code === 'trade.copy_jurisdiction_blank')) {
      throw new CopyError(err.message, err.code, err.residual, err.orderIds, this.deskStatus().blockers);
    }
    throw err;
  }

  async placeMirrorForFollow(principal: Principal, input: { followId: string; fillId: string; leaderPaper: boolean }) {
    return this.store.runFollowExclusive(requireCopyFollowId(input.followId), (store) =>
      recordPlaceMirrorEvents(this.mirrorEvents, store, principal, input, this.now(), async () => {
        let follow: CopyFollow;
        try {
          follow = await this.requireOwnedFollow(store, principal, input.followId);
        } catch (err) {
          if (!this.placeMirrorEnabled && err instanceof CopyError && err.code === 'trade.copy_not_following') {
            throw new CopyError(
              'copy.placeMirror is refuse-closed until TRADE_COPY_PLACE_MIRROR is on',
              'trade.copy_place_disabled',
              COPY_PLACE_DISABLED_RESIDUAL,
            );
          }
          throw err;
        }
        await this.directory.refuseNewMirror(follow.leaderId);
        if (!this.placeMirrorEnabled) {
          throw new CopyError(
            'copy.placeMirror is refuse-closed until TRADE_COPY_PLACE_MIRROR is on',
            'trade.copy_place_disabled',
            COPY_PLACE_DISABLED_RESIDUAL,
          );
        }
        requirePublishedCopyFeeShareLaw(this.feeShareLaw);

        await this.refuseIfFollowRegionClosed(store, follow);
        if (follow.envelope.expiresAt.getTime() <= this.now().getTime()) {
          throw new CopyError('Copy session envelope has expired', 'trade.copy_key_expired');
        }
        const closeOnly = followRelationshipState(follow) === 'CLOSE_ONLY';
        const planned = closeOnly ? await store.getMirroredFill(follow.followId, canonicalizeCopyFillId(input.fillId)) : null;
        if (!closeOnly || planned?.side !== 'sell') requireNewCopyIntentAllowed(follow);
        requireUnrevokedCopySessionKey(follow);
        const prior = closeOnly ? planned : await store.getMirroredFill(follow.followId, canonicalizeCopyFillId(input.fillId));
        if (!prior) {
          throw new CopyError(
            'No durable mirror plan for this fillId — planMirror first',
            'trade.copy_auto_mirror_place_socket',
            COPY_AUTO_MIRROR_PLACE_RESIDUAL,
          );
        }
        const pausedWhy = mirrorPausedReason(await this.platformPauses(), follow.leaderId, prior.marketId);
        if (pausedWhy) throw new CopyError(pausedWhy, 'trade.copy_paused_by_platform');
        if (!this.placeFollowerOrder) {
          throw new CopyError(
            `Auto-mirror place into spot is refuse-closed (${COPY_AUTO_MIRROR_PLACE_SOCKET}) — planMirror claimed fill ${prior.fillId}; never invent a spot fill`,
            'trade.copy_auto_mirror_place_socket',
            COPY_AUTO_MIRROR_PLACE_RESIDUAL,
          );
        }

        const market = this.inspectMarket ? await this.inspectMarket(prior.marketId) : null;
        if (input.leaderPaper) {
          if (!market || market.paper !== true) {
            throw new CopyError(
              'Paper leader fill cannot place a live follower order',
              'trade.copy_paper_live_forbidden',
              COPY_PAPER_LIVE_RESIDUAL,
            );
          }
        } else if (market?.paper === true) {
          throw new CopyError(
            'Live leader fill cannot place onto a paper market',
            'trade.copy_paper_live_forbidden',
            COPY_PAPER_LIVE_RESIDUAL,
          );
        }

        const price = copyLimitPriceFromPlan(prior.qty, prior.notional);
        const once = await store.runPlaceMirrorOnce(follow.followId, prior.fillId, async () => {
          const leaderFill = this.lookupLeaderFill ? await this.lookupLeaderFill(prior.fillId, follow.leaderId) : null;
          assertCopySlippage({
            capBps: follow.envelope.maxSlippageBps,
            followerPrice: price,
            leaderPrice: leaderFill?.price ?? null,
          });
          if (prior.side === 'sell') {
            const sellable = sellableInMarket(await this.readCopiedPositions(follow), prior.marketId);
            if (prior.qty > sellable) {
              throw new CopyCloseError('Nothing copied is left open to close in this market', 'trade.copy_position_closed');
            }
          }
          if (!closeOnly && prior.side === 'buy' && follow.envelope.maxConcurrent !== undefined) {
            assertCopyConcurrency(await this.countOpenCopies(store, follow), follow.envelope.maxConcurrent);
          }
          if (!closeOnly && follow.envelope.maxDrawdown !== undefined) {
            const reading = await this.currentResultFigure(follow);
            if (reading.figure === null) {
              throw new CopyError(
                `Drawdown cannot be evaluated: ${reading.missing ?? 'followResult'} is missing`,
                'trade.copy_limit_unevaluable',
              );
            }
            const latest = await store.getFollow(follow.followId);
            const decision = drawdownDecision(latest?.peakResult ?? null, reading.figure, follow.envelope.maxDrawdown);
            if (decision.stop) {
              throw new CopyError(
                'Drawdown from the peak result is at the cap — new mirrors stop and existing positions stay',
                'trade.copy_drawdown_stop',
              );
            }
          }
          const clientOrderId = copyMirrorClientOrderId(follow.followId, prior.fillId);
          const placed = await this.placeFollowerOrder!(principal, {
            followId: follow.followId,
            symbol: prior.marketId,
            marketId: prior.marketId,
            side: prior.side,
            qty: prior.qty,
            price,
            clientOrderId,
          });
          return {
            followId: follow.followId,
            fillId: prior.fillId,
            orderId: placed.orderId,
            clientOrderId,
            price,
          };
        });

        return {
          followId: follow.followId,
          fillId: prior.fillId,
          orderId: once.record.orderId,
          marketId: prior.marketId,
          side: prior.side,
          qty: formatAmount(prior.qty),
          price: formatAmount(price),
          duplicate: once.status === 'duplicate',
        };
      }),
    );
  }

  async listMyFollows(principal: Principal, limit?: number) {
    const capped = publishedListMyFollowsLimit(limit);
    const mine = await this.store.listFollowsByFollower(principal.userId, capped);
    return Promise.all(
      mine.map(async (follow) => {
        const current = copyRegionClosed(this.jurisdictionLaw, follow.region)
          ? await this.store.runFollowExclusive(follow.followId, async (store) => {
              const latest = (await store.getFollow(follow.followId)) ?? follow;
              return this.persistClosedRegionFollow(store, latest);
            })
          : follow;
        const currentExposure = await this.store.getExposure(current.followId);
        return this.presentFollow(current, currentExposure);
      }),
    );
  }

  async closeFollowsInClosedRegions() {
    const all = await this.store.listFollows();
    let closed = 0;
    let alreadyClosed = 0;
    let stillOpen = 0;
    for (const follow of all) {
      if (!copyRegionClosed(this.jurisdictionLaw, follow.region)) {
        stillOpen += 1;
        continue;
      }
      await this.store.runFollowExclusive(follow.followId, async (store) => {
        const latest = await store.getFollow(follow.followId);
        if (!latest || !copyRegionClosed(this.jurisdictionLaw, latest.region)) return;
        if (followRelationshipState(latest) === 'DETACHED') {
          alreadyClosed += 1;
          return;
        }
        await store.saveFollow(applyCopyDetach(latest));
        closed += 1;
      });
    }
    return { scanned: all.length, closed, alreadyClosed, stillOpen, flattenInvented: false as const };
  }

  async startFollow(principal: Principal, input: Parameters<CopyService['follow']>[1] & { readonly clientRequestId: string }) {
    let region: string;
    try {
      region = assertCopyRegionAllowed(this.jurisdictionLaw, input.region);
    } catch (err) {
      this.blankLawRefusal(err);
    }
    assertMayFollow(principal, this.minTier);
    const leaderId = await this.directory.resolveLeaderId(input.leaderId, input.leaderRef);
    const followId = copyFollowIdFor(principal.userId, leaderId, input.clientRequestId);
    const already = await this.store.getFollow(followId);
    if (already) {
      if (already.followerId !== principal.userId) throw new CopyError('Follow not found', 'trade.copy_not_following');
      return this.presentFollow(already);
    }

    const asset = copyQuoteAsset(input.permittedMarkets);
    let amount: Amount;
    try {
      amount = parseAmount(input.maxAggregateExposure);
    } catch {
      throw new CopyError('Copy envelope caps must be valid decimal amounts', 'trade.copy_envelope_invalid');
    }
    assertCopyMinInvestment(this.minInvestment, amount, asset);
    const free = async () => freeSpotBalance(await this.ledger.balances('user', principal.userId), asset);
    const gridUnused = () => this.gridUnusedReserves(principal.userId, asset);
    assertReserveFits({
      amount,
      asset,
      free: await free(),
      reservedElsewhere: (await this.store.sumUnusedReserves(principal.userId, asset)) + (await gridUnused()),
    });
    return this.follow(principal, input, {
      followId,
      leaderId,
      region,
      reserveAsset: asset,
      beforeSave: async (store, follow) => {
        await store.lockReserves(principal.userId, asset);
        assertReserveFits({
          amount: follow.reserve!.amount,
          asset,
          free: await free(),
          reservedElsewhere: (await store.sumUnusedReserves(principal.userId, asset)) + (await gridUnused()),
        });
      },
    });
  }

  async startVenueFollow(
    principal: Principal,
    input: Parameters<CopyService['follow']>[1] & { readonly clientRequestId: string; readonly agentAccountId: string },
  ) {
    if (!this.venueFollows) throw new CopyError('Copy trading on the venue is not connected here', 'trade.copy_unavailable');
    let region: string;
    try {
      region = assertCopyRegionAllowed(this.jurisdictionLaw, input.region);
    } catch (err) {
      this.blankLawRefusal(err);
    }
    assertMayFollow(principal, this.minTier);
    const leaderId = await this.directory.resolveLeaderId(input.leaderId, input.leaderRef);
    const followId = copyFollowIdFor(principal.userId, leaderId, input.clientRequestId);
    const already = await this.store.getFollow(followId);
    if (already) {
      if (already.followerId !== principal.userId) throw new CopyError('Follow not found', 'trade.copy_not_following');
      return this.presentFollow(already);
    }
    const asset = copyQuoteAsset(input.permittedMarkets);
    const venueFollows = this.venueFollows;
    try {
      return await this.follow(principal, input, {
        followId,
        leaderId,
        region,
        reserveAsset: null,
        beforeSave: async () => {
          await venueFollows.bind(principal.userId, followId, input.agentAccountId, asset, this.now());
        },
      });
    } catch (err) {
      if (err instanceof CopyError && err.code === 'trade.copy_already_following') {
        const won = await this.store.getFollow(followId);
        if (won && won.followerId === principal.userId) return this.presentFollow(won);
      }
      throw err;
    }
  }

  private async vetFollowTerms(principal: Principal, input: Parameters<CopyService['follow']>[1], leaderId: string) {
    if (leaderId === principal.userId) {
      throw new CopyError('Cannot follow yourself', 'trade.copy_self_follow');
    }
    assertLeverageUnsupported(input.maxLeverage);
    const sizingMode = parseCopySizingMode(input.sizingMode);
    const maxPerMarket = parseOptionalCopyCap(input.maxPerMarket, 'The most per contract');
    const maxPerDay = parseOptionalCopyCap(input.maxPerDay, 'The most per day');
    if (maxPerDay !== undefined) copyOwnerDay(this.ownerDay, this.now());

    for (const f of await this.store.listFollowsByFollower(principal.userId)) {
      if (f.leaderId === leaderId && copyFollowHoldsLeader(f)) {
        throw new CopyError('Already following this leader', 'trade.copy_already_following');
      }
    }

    const parsed = parseCopyEnvelope({
      permittedMarkets: input.permittedMarkets,
      maxNotionalPerOrder: input.maxNotionalPerOrder,
      maxAggregateExposure: input.maxAggregateExposure,
      maxLoss: input.maxLoss,
      fixedOrderSize: input.fixedOrderSize,
      expiresAt: input.expiresAt,
      now: this.now(),
    });
    if (sizingMode === 'smart_sync' && parsed.fixedOrderSize !== undefined) {
      throw new CopyError('Smart sync sizes each copy itself: leave the fixed amount blank.', 'trade.copy_envelope_invalid');
    }
    const bound = envelopeWithBoundLimits(
      parsed,
      bindCopyFollowerLimits({
        follower: {
          ...followerLimitsFromEnvelope(parsed),
          maxSlippageBps: input.maxSlippageBps,
          maxConcurrent: input.maxConcurrent,
          maxDrawdown: input.maxDrawdown,
        },
        leader: input.leaderSettings,
      }),
    );

    const envelope: CopyEnvelope = {
      ...bound,
      sizingMode,
      ...(sizingMode === 'smart_sync'
        ? {
            smartSync: copySmartSyncFrom(
              bound.maxAggregateExposure,
              totalInAsset(await this.ledger.balances('user', leaderId), copyQuoteAsset(bound.permittedMarkets)),
            ),
          }
        : {}),
      ...(maxPerMarket !== undefined ? { maxPerMarket } : {}),
      ...(maxPerDay !== undefined ? { maxPerDay } : {}),
    };

    if (envelope.fixedOrderSize !== undefined && envelope.fixedOrderSize > envelope.maxNotionalPerOrder) {
      throw new CopyError(
        `The fixed amount cannot be above the most per order, ${formatAmount(envelope.maxNotionalPerOrder)}`,
        'trade.copy_fixed_size_above_cap',
      );
    }
    return envelope;
  }

  async checkVenueFollow(
    principal: Principal,
    input: Parameters<CopyService['follow']>[1] & { readonly clientRequestId: string },
  ): Promise<CheckVenueFollowAnswer> {
    if (!this.venueFollows) throw new CopyError('Copy trading on the venue is not connected here', 'trade.copy_unavailable');
    try {
      assertCopyRegionAllowed(this.jurisdictionLaw, input.region);
    } catch (err) {
      this.blankLawRefusal(err);
    }
    assertMayFollow(principal, this.minTier);
    const leaderId = await this.directory.resolveLeaderId(input.leaderId, input.leaderRef);
    const followId = copyFollowIdFor(principal.userId, leaderId, input.clientRequestId);
    const already = await this.store.getFollow(followId);
    if (already) {
      if (already.followerId !== principal.userId) throw new CopyError('Follow not found', 'trade.copy_not_following');
      return { followId, follow: await this.presentFollow(already) };
    }
    const envelope = await this.vetFollowTerms(principal, input, leaderId);
    return {
      followId,
      follow: null,
      quoteAsset: copyQuoteAsset(input.permittedMarkets),
      maxAggregateExposure: formatAmount(envelope.maxAggregateExposure),
    };
  }

  async follow(
    principal: Principal,
    input: {
      leaderId?: string;
      leaderRef?: string;
      region: string;
      permittedMarkets: readonly string[];
      maxNotionalPerOrder: string;
      maxAggregateExposure: string;
      maxLoss?: string;
      maxSlippageBps?: number | null;
      maxConcurrent?: number | null;
      maxDrawdown?: string | null;
      maxLeverage?: string | number | null;
      expiresAt: string;
      fixedOrderSize?: string | null;
      sizingMode?: CopySizingModeInput | null;
      maxPerMarket?: string | null;
      maxPerDay?: string | null;
      leaderSettings?: CopyLeaderLimitSettings;
    },
    admitted?: {
      readonly followId: string;
      readonly leaderId: string;
      readonly region: string;
      readonly reserveAsset: string | null;
      readonly beforeSave: (store: CopyFollowStore, follow: CopyFollow) => Promise<void>;
    },
  ) {
    let leaderId: string;
    let region: string;
    if (admitted) {
      ({ leaderId, region } = admitted);
    } else {
      try {
        region = assertCopyRegionAllowed(this.jurisdictionLaw, input.region);
      } catch (err) {
        this.blankLawRefusal(err);
      }
      leaderId = await this.directory.resolveLeaderId(input.leaderId, input.leaderRef);
    }
    const envelope = await this.vetFollowTerms(principal, input, leaderId);

    const follow: CopyFollow = {
      followId: admitted?.followId ?? randomUUID(),
      followerId: principal.userId,
      leaderId,
      envelope,
      region,
      createdAt: this.now(),
      feeShareKilled: false,
      relationshipState: 'ACTIVE',
      ...(admitted?.reserveAsset
        ? { reserve: { asset: admitted.reserveAsset, amount: envelope.maxAggregateExposure, heldAt: this.now(), releasedAt: null } }
        : {}),
    };
    if (!this.accountAdmission) throw new TradingControlError('authority.unavailable');
    await this.accountAdmission.admit(
      principal,
      'strategy.start',
      `copy.follow:${follow.followId}`,
      businessPayload({
        followId: follow.followId,
        followerId: follow.followerId,
        leaderId: follow.leaderId,
        envelope: follow.envelope,
        region: follow.region,
        ...(follow.reserve ? { reserve: { asset: follow.reserve.asset, amount: follow.reserve.amount } } : {}),
      }),
    );
    try {
      await this.directory.admitNewFollow(leaderId, this.store, follow, admitted?.beforeSave);
    } catch (err) {
      if (err instanceof CopyError) throw err;
      rethrowCopyFollowUnique(err);
    }
    return this.presentFollow(follow);
  }

  async runMirrorSweep(
    options: { readonly fillsPerFollow?: number; readonly onFollowFailed?: (followId: string, err: unknown) => void } = {},
  ): Promise<{ placed: number; refused: number; failed: number }> {
    const totals = { placed: 0, refused: 0, failed: 0 };
    if (!this.placeMirrorEnabled || !this.placeFollowerOrder || !this.listLeaderFillsSince) return totals;
    const now = this.now();
    for (const follow of await this.store.listCopyingFollows(now, ['ACTIVE', 'PAUSED', 'CLOSE_ONLY'])) {
      try {
        await this.copyNewLeaderFills(follow, now, options.fillsPerFollow ?? 20, totals);
      } catch (err) {
        totals.failed += 1;
        options.onFollowFailed?.(follow.followId, err);
      }
    }
    return totals;
  }

  private async copyNewLeaderFills(
    follow: CopyFollow,
    now: Date,
    limit: number,
    totals: { placed: number; refused: number },
  ): Promise<void> {
    if (!follow.placeGrant || !follow.copyCursor) return;
    const principal = principalFromAlgoGrant({
      userId: follow.followerId,
      grant: follow.placeGrant,
      expiresAt: follow.envelope.expiresAt,
      now,
    });
    if (followRelationshipState(follow) === 'PAUSED') {
      await this.store.runFollowExclusive(follow.followId, async (store) => {
        const latest = await store.getFollow(follow.followId);
        if (latest && followRelationshipState(latest) === 'PAUSED') await this.skipLeaderFillsWhilePaused(store, latest, limit);
      });
      return;
    }
    const fills = await this.listLeaderFillsSince!(follow.leaderId, follow.copyCursor, limit, follow.followId);
    for (const fill of fills) {
      const leaderFillId = canonicalizeCopyFillId(fill.fillId);
      const toCopy =
        follow.envelope.permittedMarkets.includes(fill.marketId) && !(await this.store.getPlacedMirror(follow.followId, fill.fillId));
      const skipped = toCopy ? await this.mirrorEvents.findSkip(follow.followId, leaderFillId) : null;
      if (skipped) {
        await this.releaseRefusedMirror(follow.followId, leaderFillId);
        await this.notices.skipped({
          followId: follow.followId,
          leaderFillId,
          reason: asCopySkipReason(skipped.code),
          at: skipped.at,
          followerId: follow.followerId,
          leaderId: follow.leaderId,
        });
      } else if (toCopy) {
        try {
          const sessionLoss = await this.followSessionLoss(follow);
          await this.planMirrorForFollow(principal, {
            followId: follow.followId,
            fillId: fill.fillId,
            marketId: fill.marketId,
            side: 'buy',
            qty: '0',
            notional: '0',
            ...(sessionLoss !== null ? { sessionLoss } : {}),
          });
          await this.placeMirrorForFollow(principal, { followId: follow.followId, fillId: fill.fillId, leaderPaper: false });
          totals.placed += 1;
        } catch (err) {
          if (!isCopySkipRefusal(err)) throw err;
          totals.refused += 1;
          const skip = {
            followId: follow.followId,
            leaderFillId,
            reason: copySkipReasonFor(err),
            at: this.now(),
          };
          await recordCopySkip(this.mirrorEvents, skip);
          await this.releaseRefusedMirror(follow.followId, leaderFillId);
          await this.notices.skipped({ ...skip, followerId: follow.followerId, leaderId: follow.leaderId });
        }
      }
      await this.store.setCopyCursor(follow.followId, { at: fill.at, fillId: fill.fillId }, 'forward');
    }
  }

  private async releaseRefusedMirror(followId: string, leaderFillId: string): Promise<void> {
    await this.store.runFollowExclusive(followId, (store) => store.releaseRefusedMirror(followId, leaderFillId));
  }

  private async skipLeaderFillsWhilePaused(store: CopyFollowStore, follow: CopyFollow, limit: number, pages = 1): Promise<void> {
    if (!this.listLeaderFillsSince || !follow.copyCursor) return;
    let cursor = follow.copyCursor;
    for (let page = 0; page < pages; page += 1) {
      const fills = await this.listLeaderFillsSince(follow.leaderId, cursor, limit, follow.followId);
      for (const fill of fills) {
        if (follow.envelope.permittedMarkets.includes(fill.marketId) && !(await store.getPlacedMirror(follow.followId, fill.fillId))) {
          await recordCopySkip(this.mirrorEvents, {
            followId: follow.followId,
            leaderFillId: canonicalizeCopyFillId(fill.fillId),
            reason: 'paused',
            at: this.now(),
          });
        }
        cursor = { at: fill.at, fillId: fill.fillId };
        await store.setCopyCursor(follow.followId, cursor, 'forward');
      }
      if (fills.length < limit) return;
    }
  }

  private async flushPausedSkips(store: CopyFollowStore, follow: CopyFollow): Promise<void> {
    if (followRelationshipState(follow) !== 'PAUSED') return;
    await this.skipLeaderFillsWhilePaused(store, follow, 50, 20);
  }

  private async countOpenCopies(store: CopyFollowStore, follow: CopyFollow): Promise<number> {
    const onVenue = this.venueFollows ? await this.venueFollows.openCopies(follow.followId, follow.followerId) : null;
    return onVenue ?? (await store.countOpenMirrors(follow.followId));
  }

  private async readCopiedPositions(follow: CopyFollow) {
    if (!this.copiedPositionsPort) {
      throw new CopyCloseError('Copied positions need the spot tables', 'trade.copy_close_unavailable');
    }
    return this.copiedPositionsPort({ followId: follow.followId, followerId: follow.followerId });
  }

  async skipLog(principal: Principal, input: { followId: string }) {
    const follow = await this.requireOwnedFollow(this.store, principal, input.followId);
    const rows = await this.mirrorEvents.listSkips(follow.followId, COPY_SKIP_LOG_LIMIT);
    return {
      items: rows.map((row) => ({ leaderFillId: row.leaderFillId, reason: asCopySkipReason(row.code), at: row.at.toISOString() })),
    };
  }

  async opsSettlements() {
    return listSettlements(this.settlementDeps(), this.now());
  }

  async opsReconcileSettlements(window: string | null | undefined) {
    return reconcileSettlements(this.settlementDeps(), this.now(), window);
  }

  async opsFollowAccounting(followId: string) {
    const id = requireCopyFollowId(followId);
    const follow = await this.store.getFollow(id);
    if (!follow) throw new CopyError('Follow not found', 'trade.copy_not_following');
    const [shares, positions] = await Promise.all([
      listSettlements(this.settlementDeps(), this.now(), id),
      this.readCopiedPositions(follow),
    ]);
    return {
      followId: follow.followId,
      leaderId: follow.leaderId,
      followerId: follow.followerId,
      createdAt: follow.createdAt.toISOString(),
      feeShares: shares.rows,
      positions: positions.map(copiedPositionWire),
      asOf: shares.asOf,
    };
  }

  private settlementDeps() {
    if (!this.sql) throw new CopyError('Settlement oversight needs the copy tables', 'trade.copy_unavailable');
    return sqlSettlementOversight(this.sql, this.ledger);
  }

  async copiedPositions(principal: Principal, input: { followId: string }) {
    const follow = await this.requireOwnedFollow(this.store, principal, input.followId);
    const positions = await this.readCopiedPositions(follow);
    return { positions: positions.map(copiedPositionWire), markets: copiedMarketPositions(positions) };
  }

  async closePosition(principal: Principal, input: { followId: string; positionId: string; qty?: string }) {
    return this.store.runFollowExclusive(requireCopyFollowId(input.followId), async (store) => {
      const follow = await this.requireOwnedFollow(store, principal, input.followId);
      if (!this.placeMirrorEnabled || !this.placeFollowerOrder || !this.copyClose) {
        throw new CopyCloseError('Closing a copied position needs the follower place port', 'trade.copy_close_unavailable');
      }
      const positions = await this.readCopiedPositions(follow);
      const position = positions.find((row) => row.orderId === input.positionId);
      if (!position) throw new CopyCloseError('No copied position of this follow has that id', 'trade.copy_position_not_found');

      let partial: Amount | null = null;
      if (input.qty !== undefined) {
        try {
          partial = parseAmount(input.qty.trim());
        } catch {
          throw new CopyCloseError('Close amount must be a decimal amount', 'trade.copy_close_qty_invalid');
        }
        if (partial <= 0n) throw new CopyCloseError('Close amount must be above zero', 'trade.copy_close_qty_invalid');
      }

      const baseKey = copyCloseKey(follow.followId, position.leaderFillId, partial);
      const prior = await this.copyClose.latest(follow.followId, baseKey);
      if (prior && !prior.settled) {
        const resumed = await this.copyClose.resume(principal, prior.record);
        return {
          followId: follow.followId,
          positionId: position.orderId,
          orderId: resumed.orderId,
          qty: formatAmount(prior.record.qty),
          duplicate: true,
        };
      }
      const closeKey = copyCloseAttemptKey(baseKey, (prior?.attempts ?? 0) + 1);

      if (position.open === 0n) throw new CopyCloseError('Nothing is open on this copied position', 'trade.copy_position_closed');
      if (partial !== null && partial > position.open) {
        throw new CopyCloseError('Close amount is above what is open on this copied position', 'trade.copy_close_qty_exceeds');
      }
      const qty = partial ?? position.open;
      const placed = await this.copyClose.place(principal, {
        closeKey,
        followId: follow.followId,
        followerId: follow.followerId,
        leaderFillId: position.leaderFillId,
        symbol: position.symbol,
        baseAsset: position.baseAsset,
        qty,
      });
      return { followId: follow.followId, positionId: position.orderId, orderId: placed.orderId, qty: formatAmount(qty), duplicate: false };
    });
  }

  private async followSessionLoss(follow: CopyFollow): Promise<string | null> {
    if (follow.envelope.maxLoss === undefined) return null;
    const reading = await this.currentResultFigure(follow);
    if (reading.figure === null) return null;
    return formatAmount(reading.figure < 0n ? -reading.figure : 0n);
  }

  async followPositions(principal: Principal, input: { followId: string }): Promise<{ positions: CopyPosition[] }> {
    const follow = await this.requireOwnedFollow(this.store, principal, input.followId);
    const onVenue = this.venueFollows ? await this.venueFollows.copiedOrders(follow.followId, follow.followerId) : null;
    if (onVenue) return { positions: onVenue };
    if (!this.sql) throw new CopyError('Copied orders need the spot tables', 'trade.copy_unavailable');
    const rows = await this.sql<
      Array<{
        order_id: string;
        symbol: string;
        side: string;
        qty: string;
        filled_qty: string;
        price: string;
        status: string;
        created_at: Date;
      }>
    >`
      SELECT o.id AS order_id, m.symbol, o.side::text AS side, o.qty::text AS qty, o.filled_qty::text AS filled_qty,
             pm.price::text AS price, o.status::text AS status, pm.created_at
        FROM copy_placed_mirrors pm
        INNER JOIN orders o ON o.id = pm.order_id::uuid AND o.user_id = ${follow.followerId}
        INNER JOIN markets m ON m.id = o.market_id
       WHERE pm.follow_id = ${follow.followId}
       ORDER BY pm.created_at DESC, o.id DESC
       LIMIT 50
    `;
    return {
      positions: rows.map((row) => ({
        orderId: row.order_id,
        market: row.symbol,
        side: row.side === 'sell' ? 'sell' : 'buy',
        qty: formatAmount(parseAmount(row.qty)),
        filledQty: formatAmount(parseAmount(row.filled_qty)),
        price: formatAmount(parseAmount(row.price)),
        status: row.status,
        placedAt: (row.created_at instanceof Date ? row.created_at : new Date(row.created_at)).toISOString(),
      })),
    };
  }

  async listLeaders(principal: Principal, input: ListLeadersQuery): Promise<LeaderDirectoryPage> {
    void principal;
    return this.directory.listLeaders(input);
  }

  async followEvents(principal: Principal, input: { followId: string; limit?: number; cursor?: string | null }): Promise<LeaderEventsPage> {
    const follow = await this.requireOwnedFollow(this.store, principal, input.followId);
    return this.directory.followEvents({
      leaderUserId: follow.leaderId,
      since: follow.createdAt,
      limit: input.limit,
      cursor: input.cursor,
    });
  }

  async leaderProfile(principal: Principal, input: { leaderRef: string }): Promise<LeaderProfile> {
    void principal;
    const { row } = await this.directory.listedLeader(input.leaderRef);
    return presentLeaderProfile(row, 'listed', this.metricDefinitions);
  }

  async leaderTrades(
    principal: Principal,
    input: { leaderRef: string; limit?: number; cursor?: string | null },
  ): Promise<LeaderTradesPage> {
    void principal;
    const limit = leaderTradesLimit(input.limit);
    const after = decodeLeaderTradesCursor(input.cursor);
    const { leaderUserId } = await this.directory.listedLeader(input.leaderRef);
    if (!this.sql) throw new CopyError('Leader trades need the spot tables', 'trade.copy_unavailable');
    return pageLeaderTrades(pairLeaderTrades(await readLeaderOrderFills(this.sql, leaderUserId)), after, limit);
  }

  upsertListing(principal: Principal, input: UpsertLeaderListingInput): Promise<OperatorListingResult> {
    return this.directory.upsertListing(principal, input);
  }

  setLeaderState(principal: Principal, input: SetLeaderStateInput): Promise<OperatorListingResult> {
    return this.directory.setLeaderState(principal, input);
  }

  async unfollow(principal: Principal, input: FollowRef) {
    return this.store.runFollowExclusive(requireCopyFollowId(input.followId), async (store) => {
      const follow = await this.requireOwnedFollow(store, principal, input.followId);
      await store.deleteFollow(follow.followId);
      return { followId: follow.followId, revoked: true as const };
    });
  }

  async grantSessionKey(principal: Principal, input: FollowRef) {
    return this.store.runFollowExclusive(requireCopyFollowId(input.followId), async (store) => {
      const follow = await this.requireOwnedFollow(store, principal, input.followId);
      await this.refuseIfFollowRegionClosed(store, follow);
      const generated = generateCopySessionKey();
      const { placeGrant: _earlier, ...rest } = follow;
      const next: CopyFollow = {
        ...rest,
        sessionKeyHash: generated.hash,
        sessionKeyPrefix: generated.prefix,
        sessionKeyRevoked: false,
        ...(principal.scopes?.includes('trade:write') ? { placeGrant: captureAlgoPlaceGrant(principal) } : {}),
      };
      await store.saveFollow(next);
      await store.setCopyCursor(follow.followId, { at: this.now(), fillId: null }, 'reset');
      const currentExposure = await store.getExposure(follow.followId);
      return {
        ...(await this.presentFollow(next, currentExposure)),
        sessionKeyId: generated.id,
        sessionKey: generated.key,
      };
    });
  }

  async killSessionKey(principal: Principal, input: FollowRef) {
    return this.store.runFollowExclusive(requireCopyFollowId(input.followId), async (store) => {
      const follow = await this.requireOwnedFollow(store, principal, input.followId);
      const { placeGrant: _revoked, ...rest } = follow;
      const next: CopyFollow = { ...rest, sessionKeyRevoked: true };
      await store.saveFollow(next);
      const currentExposure = await store.getExposure(follow.followId);
      return this.presentFollow(next, currentExposure);
    });
  }

  async amendFollow(
    principal: Principal,
    input: FollowRef & { sizingMode?: CopySizingModeInput | null; maxPerMarket?: string | null; maxPerDay?: string | null },
  ) {
    return this.store.runFollowExclusive(requireCopyFollowId(input.followId), async (store) => {
      const follow = await this.requireOwnedFollow(store, principal, input.followId);
      if (followRelationshipState(follow) === 'DETACHED') {
        throw new CopyError('This follow has ended, so its limits can’t change.', 'trade.copy_detached');
      }
      if (input.sizingMode !== undefined && input.sizingMode !== null) {
        const asked = parseCopySizingMode(input.sizingMode);
        if (asked !== (follow.envelope.sizingMode ?? 'fixed_amount')) {
          throw new CopyError(
            'The sizing mode can’t change while the follow is active. Stop this follow and start a new one to use another mode.',
            'trade.copy_mode_locked',
          );
        }
      }
      const { maxPerMarket: _m, maxPerDay: _d, ...rest } = follow.envelope;
      const maxPerMarket =
        input.maxPerMarket === undefined ? follow.envelope.maxPerMarket : parseOptionalCopyCap(input.maxPerMarket, 'The most per contract');
      const maxPerDay =
        input.maxPerDay === undefined ? follow.envelope.maxPerDay : parseOptionalCopyCap(input.maxPerDay, 'The most per day');
      if (maxPerDay !== undefined) copyOwnerDay(this.ownerDay, this.now());
      const next: CopyFollow = {
        ...follow,
        envelope: { ...rest, ...(maxPerMarket !== undefined ? { maxPerMarket } : {}), ...(maxPerDay !== undefined ? { maxPerDay } : {}) },
      };
      const currentExposure = await store.getExposure(follow.followId);
      await store.saveFollow(next, currentExposure);
      return this.presentFollow(next, currentExposure);
    });
  }

  async pause(principal: Principal, input: FollowRef) {
    return this.store.runFollowExclusive(requireCopyFollowId(input.followId), async (store) => {
      const follow = await this.requireOwnedFollow(store, principal, input.followId);
      const next = applyCopyPause(follow);
      await store.saveFollow(next);
      return presentCopyControlAck(next, 'PAUSE_NEW');
    });
  }

  async resume(principal: Principal, input: FollowRef) {
    return this.store.runFollowExclusive(requireCopyFollowId(input.followId), async (store) => {
      const follow = await this.requireOwnedFollow(store, principal, input.followId, { refuseLeaderResume: true });
      await this.refuseIfFollowRegionClosed(store, follow);
      await this.flushPausedSkips(store, follow);
      const next = applyCopyResume(follow);
      await store.saveFollow(next);
      return presentCopyControlAck(next, 'RESUME');
    });
  }

  async stop(principal: Principal, input: FollowRef & { closeOnly?: boolean }) {
    const closeOnly = input.closeOnly === true;
    const next = await this.store.runFollowExclusive(requireCopyFollowId(input.followId), async (store) => {
      const follow = await this.requireOwnedFollow(store, principal, input.followId);
      const stopped = closeOnly ? applyCopyStopCloseOnly(follow) : applyCopyStop(follow);
      await this.flushPausedSkips(store, follow);
      await store.saveFollow(stopped);
      return stopped;
    });
    await this.notices.stopped({
      followId: next.followId,
      followerId: next.followerId,
      leaderId: next.leaderId,
      reason: 'follower',
      closeOnly,
      at: this.now(),
    });
    return presentCopyControlAck(next, closeOnly ? 'STOP_CLOSE_ONLY' : 'STOP_NEW');
  }

  async detach(principal: Principal, input: FollowRef) {
    return this.store.runFollowExclusive(requireCopyFollowId(input.followId), async (store) => {
      const follow = await this.requireOwnedFollow(store, principal, input.followId);
      const next = applyCopyLeave(follow);
      await store.saveFollow(next);
      return presentCopyControlAck(next, 'DETACH_KEEP');
    });
  }

  async flatten(principal: Principal, input: CopyFlattenInput) {
    const followId = requireCopyFollowId(input.followId);
    if (!this.stepUp) {
      throw new StepUpCheckError(
        'Your confirmation could not be checked right now, so nothing was changed: identity is not wired in this deployment',
        'identity.step_up_unavailable',
      );
    }
    if (!input.stepUpApprovalId?.trim()) {
      throw new StepUpCheckError('Confirm this with your passkey or authenticator code first', 'identity.step_up_required');
    }
    const requestId = input.requestId?.trim() ?? '';
    const stepUpRequestId = `copy.flatten:${followId}:${requestId}`;
    if (!COPY_FLATTEN_REQUEST_KEY.test(requestId) || stepUpRequestId.length > COPY_STEP_UP_REQUEST_ID_MAX) {
      throw new CopyError('requestId must be 8 to 64 letters, digits or : . _ -', 'trade.copy_request_key_invalid');
    }
    const approved = await this.stepUp.require({
      scope: 'trade.step_up.copy.flatten',
      userId: principal.userId,
      sessionId: principal.sid,
      approvalId: input.stepUpApprovalId,
      fields: { followId, requestId },
      requestId: stepUpRequestId,
    });
    return this.store.runFollowExclusive(followId, async (store) => {
      const follow = await this.requireOwnedFollow(store, principal, input.followId);
      if (followRelationshipState(follow) === 'DETACHED') {
        if (approved.replayed && this.flattenCopyPosition) {
          const answered = await this.flattenCopyPosition(principal, {
            followId: follow.followId,
            followerId: follow.followerId,
            lookupOnly: true,
          });
          if (!answered.refuse && !answered.unplaced && answered.orderIds.length > 0) {
            return presentCopyFlattenAck(follow, answered.orderIds);
          }
        }
        throw new CopyError('Cannot close all on a DETACHED copy follow: you have left this leader', 'trade.copy_detached');
      }
      if (!this.placeMirrorEnabled || !this.placeFollowerOrder || !this.flattenCopyPosition) {
        throw new CopyError(
          'copy.flatten is refuse-closed until the follower flatten port is wired — never invent a close',
          'trade.copy_flatten_refused',
          COPY_FLATTEN_REFUSED_RESIDUAL,
        );
      }
      const closed = await flattenFollowerCopyPosition(principal, follow, this.flattenCopyPosition);
      const next = applyCopyFlatten(follow);
      await store.saveFollow(next);
      return presentCopyFlattenAck(next, closed.orderIds);
    });
  }

  async killFeeShare(principal: Principal, input: FollowRef) {
    return this.store.runFollowExclusive(requireCopyFollowId(input.followId), async (store) => {
      const follow = await this.requireOwnedFollow(store, principal, input.followId);
      const next: CopyFollow = { ...follow, feeShareKilled: true };
      await store.saveFollow(next);
      const currentExposure = await store.getExposure(follow.followId);
      return this.presentFollow(next, currentExposure);
    });
  }

  async planMirrorForFollow(principal: Principal, input: PlanMirrorInput) {
    return this.store.runFollowExclusive(requireCopyFollowId(input.followId), (store) =>
      recordPlanMirrorEvents(this.mirrorEvents, store, principal, input, this.now(), () =>
        this.planMirrorForFollowExclusive(store, principal, input),
      ),
    );
  }

  private async planMirrorForFollowExclusive(store: CopyFollowStore, principal: Principal, input: PlanMirrorInput) {
    const follow = await this.requireOwnedFollow(store, principal, input.followId);
    await this.directory.refuseNewMirror(follow.leaderId);
    await this.refuseIfFollowRegionClosed(store, follow);
    const closeOnly = followRelationshipState(follow) === 'CLOSE_ONLY';
    if (!closeOnly) requireNewCopyIntentAllowed(follow);

    const gated = { ...follow, envelope: bindEnvelopeLimits(follow.envelope, input.leaderSettings) };
    if (closeOnly) {
    } else if (gated.envelope.maxLoss !== undefined) {
      const sessionLossRaw = input.sessionLoss?.trim();
      if (!sessionLossRaw) {
        throw new CopyError(
          'Follower session loss is required when a loss limit is set — refuse rather than invent',
          'trade.copy_limit_missing',
        );
      }
      let sessionLoss: Amount;
      try {
        sessionLoss = parseAmount(sessionLossRaw);
      } catch {
        throw new CopyError('sessionLoss must be a valid decimal amount', 'trade.copy_envelope_invalid');
      }
      if (sessionLoss < 0n) {
        throw new CopyError('sessionLoss must not be negative', 'trade.copy_envelope_invalid');
      }
      if (sessionLoss >= gated.envelope.maxLoss) {
        if (followRelationshipState(follow) === 'ACTIVE') {
          await store.saveFollow(applyCopyPause(follow));
        }
        throw new CopyError(
          `Session loss ${formatAmount(sessionLoss)} exceeds follower loss cap ${formatAmount(gated.envelope.maxLoss)}`,
          'trade.copy_cap_exceeded',
        );
      }
    } else if (input.sessionLoss?.trim()) {
      throw new CopyError('Follower loss limit is required — refuse rather than inherit a leader cap', 'trade.copy_limit_missing');
    }

    const fillId = this.canonicalMirrorFillId(input.fillId);
    const prior = await store.getMirroredFill(follow.followId, fillId);
    if (prior) {
      return presentMirrorPlan({ ...prior, reason: 'within_envelope' });
    }

    const { observation, leaderPrice } = await this.observationFromLeaderFill(follow, fillId);
    if (closeOnly && observation.side !== 'sell') requireNewCopyIntentAllowed(follow);
    assertCopySlippage({
      capBps: gated.envelope.maxSlippageBps,
      followerPrice: copyLimitPriceFromPlan(observation.qty, observation.notional),
      leaderPrice,
    });
    if (!closeOnly && observation.side === 'buy' && gated.envelope.maxConcurrent !== undefined) {
      assertCopyConcurrency(await this.countOpenCopies(store, follow), gated.envelope.maxConcurrent);
    }

    const current = await store.getExposure(follow.followId);
    const market = this.inspectMarket ? await this.inspectMarket(observation.marketId) : null;
    const planFollow = closeOnly
      ? {
          ...gated,
          envelope: {
            ...gated.envelope,
            maxNotionalPerOrder: [gated.envelope.maxNotionalPerOrder, observation.notional, gated.envelope.fixedOrderSize ?? 0n].reduce(
              (a, b) => (a > b ? a : b),
            ),
          },
        }
      : gated;
    const sized = planMirror({
      follow: planFollow,
      observation,
      currentExposure: current,
      now: this.now(),
      ...(market?.lotSize !== undefined ? { lotSize: market.lotSize } : {}),
    });
    const planned = observation.side === 'sell' ? await this.capCopiedSell(follow, sized) : sized;
    if (planned.side === 'buy' && (follow.envelope.maxPerMarket !== undefined || follow.envelope.maxPerDay !== undefined)) {
      const day = follow.envelope.maxPerDay !== undefined ? copyOwnerDay(this.ownerDay, this.now()) : undefined;
      assertCopyCaps({
        notional: planned.notional,
        marketId: planned.marketId,
        asset: copyQuoteAsset(follow.envelope.permittedMarkets),
        ...(follow.envelope.maxPerMarket !== undefined ? { maxPerMarket: follow.envelope.maxPerMarket } : {}),
        marketUsed:
          follow.envelope.maxPerMarket !== undefined ? await store.sumCopiedBuys(follow.followId, { marketId: planned.marketId }) : 0n,
        ...(follow.envelope.maxPerDay !== undefined ? { maxPerDay: follow.envelope.maxPerDay } : {}),
        dayUsed: day ? await store.sumCopiedBuys(follow.followId, { since: day.start }) : 0n,
        ...(day ? { nextDay: day.next } : {}),
      });
    }

    let drawdown: { current: Amount; cap: Amount } | undefined;
    if (!closeOnly && gated.envelope.maxDrawdown !== undefined) {
      const reading = await this.currentResultFigure(follow);
      if (reading.figure === null) {
        throw new CopyError(
          `Drawdown cannot be evaluated: ${reading.missing ?? 'followResult'} is missing`,
          'trade.copy_limit_unevaluable',
        );
      }
      drawdown = { current: reading.figure, cap: gated.envelope.maxDrawdown };
    }

    const claimed = await store.claimMirrorFill({
      followId: follow.followId,
      fillId: observation.fillId,
      at: this.now(),
      maxAggregate: gated.envelope.maxAggregateExposure,
      plan: {
        fillId: planned.fillId,
        followId: planned.followId,
        followerId: planned.followerId,
        leaderId: planned.leaderId,
        marketId: planned.marketId,
        side: planned.side,
        qty: planned.qty,
        notional: planned.notional,
      },
      ...(drawdown ? { drawdown } : {}),
    });

    if (claimed.status === 'drawdown_stop') {
      throw new CopyError(
        'Drawdown from the peak result is at the cap — new mirrors stop and existing positions stay',
        'trade.copy_drawdown_stop',
      );
    }
    if (claimed.status === 'duplicate') {
      return presentMirrorPlan({ ...claimed.plan, reason: 'within_envelope' });
    }
    if (claimed.status === 'cap_exceeded') {
      throw new CopyError(
        `Mirror would exceed aggregate exposure cap ${formatAmount(gated.envelope.maxAggregateExposure)}`,
        'trade.copy_cap_exceeded',
      );
    }
    return presentMirrorPlan({ ...claimed.plan, reason: 'within_envelope' });
  }

  private async capCopiedSell<T extends { marketId: string; qty: Amount; notional: Amount }>(follow: CopyFollow, planned: T): Promise<T> {
    const sellable = sellableInMarket(await this.readCopiedPositions(follow), planned.marketId);
    if (sellable === 0n) throw new CopyCloseError('Nothing copied is left open to close in this market', 'trade.copy_position_closed');
    if (planned.qty <= sellable) return planned;
    return { ...planned, qty: sellable, notional: (planned.notional * sellable) / planned.qty };
  }

  private canonicalMirrorFillId(fillId: string): string {
    const trimmed = fillId.trim();
    if (!trimmed) {
      throw new CopyError('Leader fill id required — without it a redelivered fill would mirror twice', 'trade.copy_envelope_invalid');
    }
    if (trimmed.length > 128) {
      throw new CopyError('Leader fill id exceeds 128 chars', 'trade.copy_envelope_invalid');
    }
    return canonicalizeCopyFillId(trimmed);
  }

  private async observationFromLeaderFill(follow: CopyFollow, fillId: string) {
    if (!this.lookupLeaderFill) {
      throw new CopyError(LEADER_FILL_MISSING, 'trade.copy_leader_fill_not_found');
    }
    const fill = await this.lookupLeaderFill(fillId, follow.leaderId);
    if (!fill) {
      throw new CopyError(LEADER_FILL_MISSING, 'trade.copy_leader_fill_not_found');
    }
    if (fill.userId !== follow.leaderId) {
      throw new CopyError(
        'Fill does not belong to this leader — refuse rather than invent observation',
        'trade.copy_leader_fill_not_found',
      );
    }
    if (fill.notLead) {
      throw new CopyError('The leader marked this order as not a lead trade, so it is not copied', 'trade.copy_not_lead_order');
    }
    return {
      observation: parseLeaderFillObservation({
        fillId,
        leaderId: follow.leaderId,
        marketId: fill.marketId,
        side: fill.side,
        qty: formatAmount(fill.qty),
        notional: formatAmount(fill.notional),
        observedAt: this.now(),
      }),
      leaderPrice: fill.price ?? null,
    };
  }

  private async readFollowResultFor(follow: CopyFollow): Promise<FollowResult | null> {
    if (this.venueFollows) {
      const onVenue = await this.venueFollows.followResult(follow, this.now());
      if (onVenue) return onVenue;
    }
    if (!this.sql) return null;
    return readFollowResult(this.sql, follow, {
      lookupFollowerFillFee: this.lookupFollowerFillFee,
      lookupMark: this.lookupMark,
      now: this.now(),
    });
  }

  private async currentResultFigure(follow: CopyFollow): Promise<{ figure: Amount | null; missing: string | null }> {
    if (this.readResultFigure) return this.readResultFigure(follow);
    const result = await this.readFollowResultFor(follow);
    if (!result) return { figure: null, missing: 'followResult' };
    const figured = followResultFigure(result);
    return {
      figure: figured.figure === null ? null : parseAmount(figured.figure),
      missing: figured.missing,
    };
  }

  private async resolveSettledProtocolFee(follow: CopyFollow, fillId: string, assetId: string): Promise<Amount> {
    if (!this.lookupFollowerFillFee) {
      throw new CopyError('Follower fill not found — refuse rather than invent protocolFee from notional×bps', 'trade.copy_settle_refused');
    }
    const fill = await this.lookupFollowerFillFee(fillId);
    if (!fill) {
      throw new CopyError('Follower fill not found — refuse rather than invent protocolFee from notional×bps', 'trade.copy_settle_refused');
    }
    if (fill.userId !== follow.followerId) {
      throw new CopyError('Fill does not belong to this follower — refuse fee-share', 'trade.copy_settle_refused');
    }
    if (fill.feeAsset !== assetId) {
      throw new CopyError('Fill fee asset does not match settle asset — refuse fee-share', 'trade.copy_settle_refused');
    }
    if (fill.feeAmount < 0n) {
      throw new CopyError('fillFeeAmount must not be negative', 'trade.copy_settle_refused');
    }
    const filledAt = fill.createdAt?.getTime();
    if (filledAt === undefined || Number.isNaN(filledAt) || filledAt < follow.createdAt.getTime()) {
      throw new CopyError('Fill predates this follow — refuse fee-share', 'trade.copy_settle_refused');
    }
    return fill.feeAmount;
  }

  async settleFeeShare(principal: Principal, input: SettleFeeShareInput) {
    return this.store.runFollowExclusive(requireCopyFollowId(input.followId), (store) =>
      this.settleFeeShareExclusive(store, principal, input),
    );
  }

  private async persistClosedRegionFollow(store: CopyFollowStore, follow: CopyFollow): Promise<CopyFollow> {
    if (followRelationshipState(follow) === 'DETACHED') return follow;
    const next = applyCopyDetach(follow);
    await store.saveFollow(next);
    return next;
  }

  private async refuseIfFollowRegionClosed(store: CopyFollowStore, follow: CopyFollow): Promise<void> {
    const closed = copyRegionClosed(this.jurisdictionLaw, follow.region);
    if (!closed) return;
    await this.persistClosedRegionFollow(store, follow);
    throw closed;
  }

  private async requireOwnedFollow(
    store: CopyFollowStore,
    principal: Principal,
    followId: string,
    opts: { refuseLeaderResume?: boolean } = {},
  ): Promise<CopyFollow> {
    const id = requireCopyFollowId(followId);
    const follow = await store.getFollow(id);
    if (!follow) {
      throw new CopyError('Follow not found', 'trade.copy_not_following');
    }
    if (opts.refuseLeaderResume && follow.leaderId === principal.userId) {
      throw new CopyError('Leader cannot force-resume a follower copy session', 'trade.copy_leader_resume_forbidden');
    }
    if (follow.followerId !== principal.userId) {
      throw new CopyError('Follow belongs to another user', 'trade.copy_not_following');
    }
    return follow;
  }

  private async settleFeeShareExclusive(store: CopyFollowStore, principal: Principal, input: SettleFeeShareInput) {
    const follow = await this.requireOwnedFollow(store, principal, input.followId);
    const poster = this.feeSharePoster;
    await this.refuseIfFollowRegionClosed(store, follow);
    if (follow.envelope.expiresAt.getTime() <= this.now().getTime()) {
      throw new CopyError('Copy session envelope has expired', 'trade.copy_key_expired');
    }

    const fillId = canonicalizeCopyFillId(input.fillId);
    const followerFillId = input.followerFillId?.trim() ? canonicalizeCopyFillId(input.followerFillId) : fillId;
    const assetId = input.assetId.trim();
    const once = await store.runFeeShareSettleOnce(follow.followId, fillId, async (ctx) => {
      const key = `${follow.leaderId}:${follow.followerId}`;
      const period = await store.getPeriodStats(key);
      requirePublishedCopyFeeShareLaw(this.feeShareLaw);
      if (!poster) {
        throw new CopyError('No ledger door to settle fee shares on — refuse before reserving', 'trade.copy_settle_refused');
      }
      const mirrored = await store.getMirroredFill(follow.followId, fillId);
      if (!mirrored) {
        throw new CopyError('Fill is not a copy-mirrored fill for this follow — refuse fee-share', 'trade.copy_settle_refused');
      }
      const settledFee = await this.resolveSettledProtocolFee(follow, followerFillId, assetId);
      const attribution = attributeCopyFeeShare({
        law: this.feeShareLaw,
        fillId,
        leaderId: follow.leaderId,
        followerId: follow.followerId,
        assetId,
        followerFillNotional: parseAmount(input.followerFillNotional),
        protocolFeeBps: input.protocolFeeBps,
        fillFeeAmount: settledFee,
        roundTripsThisPeriod: period.roundTrips,
        earningsPaidThisPeriod: period.earningsPaid,
        feeShareKilled: follow.feeShareKilled,
      });

      const law = this.feeShareLaw;
      if (law.published !== true) {
        logRefusalSpec('trade.copy_fee_share_blank');
        throw new CopyError(COPY_FEE_SHARE_RESIDUAL, 'trade.copy_fee_share_blank', COPY_FEE_SHARE_RESIDUAL);
      }
      const cap = parseAmount(law.earningsCapPerFollower);

      const intend = attribution.skippedReason !== null ? 0n : attribution.cappedLeaderShare;
      let reservedAmount: Amount;
      if (ctx.insertedThisCall) {
        ctx.reservedThisCall = true;
        const reserved = await store.reserveAndStampPendingFeeShare(key, intend, cap, follow.followId, fillId);
        reservedAmount = reserved.reserved;
      } else {
        const pending = await store.getSettledFeeShare(follow.followId, fillId);
        const alreadyReserved = stampedPendingFeeShareReserve(pending);
        if (alreadyReserved > 0n) {
          reservedAmount = alreadyReserved;
        } else if (intend > 0n) {
          ctx.reservedThisCall = true;
          const reserved = await store.reserveAndStampPendingFeeShare(key, intend, cap, follow.followId, fillId);
          reservedAmount = reserved.reserved;
        } else {
          reservedAmount = 0n;
        }
      }

      if (reservedAmount <= 0n) {
        if (!ctx.insertedThisCall) {
          const pending = await store.getSettledFeeShare(follow.followId, fillId);
          if (pending && isPendingFeeShareClaim(pending)) {
            throw new CopyError(
              'Pending fee-share has no stamped reserve — refuse rather than stamp skip over a reserved fill',
              'trade.copy_settle_refused',
            );
          }
        }
        const skipped =
          attribution.skippedReason !== null
            ? attribution
            : {
                ...attribution,
                cappedLeaderShare: 0n,
                skippedReason: 'cap_reached' as const,
              };
        return {
          fillId: skipped.fillId,
          followId: follow.followId,
          leaderId: skipped.leaderId,
          followerId: skipped.followerId,
          assetId: skipped.assetId,
          protocolFee: skipped.protocolFee,
          appliedShareBps: skipped.appliedShareBps,
          grossLeaderShare: skipped.grossLeaderShare,
          cappedLeaderShare: skipped.cappedLeaderShare,
          skippedReason: skipped.skippedReason,
          settled: false as const,
        };
      }

      const finalAttribution = {
        ...attribution,
        cappedLeaderShare: reservedAmount,
        skippedReason: null as null,
      };
      const plan = planCopyFeeShareSettle(finalAttribution);
      await postCopyFeeShareSettle(poster, plan);
      return {
        fillId: finalAttribution.fillId,
        followId: follow.followId,
        leaderId: finalAttribution.leaderId,
        followerId: finalAttribution.followerId,
        assetId: finalAttribution.assetId,
        protocolFee: finalAttribution.protocolFee,
        appliedShareBps: finalAttribution.appliedShareBps,
        grossLeaderShare: finalAttribution.grossLeaderShare,
        cappedLeaderShare: finalAttribution.cappedLeaderShare,
        skippedReason: null as null,
        settled: true as const,
      };
    });

    const record = once.record;
    return {
      ...presentFeeShareAttribution({
        fillId: record.fillId,
        leaderId: record.leaderId,
        followerId: record.followerId,
        assetId: record.assetId,
        protocolFee: record.protocolFee,
        appliedShareBps: record.appliedShareBps,
        grossLeaderShare: record.grossLeaderShare,
        cappedLeaderShare: record.cappedLeaderShare,
        skippedReason: record.skippedReason,
      }),
      settled: record.settled,
    };
  }

  async result(principal: Principal, followId: string): Promise<FollowResult> {
    requireScope(principal, 'trade:read');
    if (!this.sql && !this.venueFollows) throw new CopyError('copy result is not mounted', 'trade.copy_unavailable');
    const follow = await this.requireOwnedFollow(this.store, principal, followId);
    const result = await this.readFollowResultFor(follow);
    if (!result) throw new CopyError('copy result is not mounted', 'trade.copy_unavailable');
    return result;
  }

  async mirrorTrail(principal: Principal, input: MirrorTrailQuery): Promise<MirrorTrailPage> {
    requireScope(principal, 'trade:read');
    if (!this.sql) throw new CopyError('copy trail is not mounted', 'trade.copy_unavailable');
    await this.requireOwnedFollow(this.store, principal, input.followId);
    return listMirrorTrail(this.sql, principal, input);
  }

  async exportMirrorTrail(principal: Principal, query: { followId?: string; from?: string; to?: string }): Promise<string> {
    requireScope(principal, 'trade:read');
    if (!this.sql) throw new CopyError('copy trail is not mounted', 'trade.copy_unavailable');
    const followId = requireCopyFollowId(query.followId);
    await this.requireOwnedFollow(this.store, principal, followId);
    return exportMirrorTrail(this.sql, principal, { followId, from: query.from, to: query.to });
  }

  async observeFollowerFill(notice: CopyMirrorFillNotice): Promise<void> {
    if (!this.sql) return;
    await observeCopyMirrorFill(this.sql, this.mirrorEvents, notice, this.now());
  }

  async leadEarnings(principal: Principal, input: { limit: number }) {
    requireScope(principal, 'trade:read');
    if (!this.leadFeeShares) throw new CopyError('lead earnings are not mounted', 'trade.copy_unavailable');
    const limit = input.limit;
    if (!Number.isInteger(limit) || limit < 1 || limit > LEAD_EARNINGS_PAGE_MAX) {
      throw new CopyError(`limit must be a whole number from 1 to ${LEAD_EARNINGS_PAGE_MAX}`, 'trade.copy_limit_missing');
    }
    return presentLeadEarnings(this.feeShareLaw, await this.leadFeeShares(principal.userId, limit));
  }

  async myCopyFees(principal: Principal, input: { limit: number }): Promise<MyCopyFees> {
    requireScope(principal, 'trade:read');
    if (!this.myCopyFeesDeps) throw new CopyError('Copy trading on the venue is not connected here', 'trade.copy_unavailable');
    return readMyCopyFees(this.myCopyFeesDeps, principal.userId, input.limit);
  }

  async leadLevel(principal: Principal) {
    requireScope(principal, 'trade:read');
    return presentLeadLevel(await this.directory.listingIdentity(principal.userId));
  }

  setProfitShare(): never {
    return refuseLeadProfitShare();
  }

  setMaxRatio(): never {
    return refuseLeadMaxRatio();
  }

  rankLeadersByReturns(): never {
    return refuseCopyLeaderRanking();
  }

  chargePnlPerformanceFee(): never {
    return refusePnlLinkedCopyFee();
  }
}
