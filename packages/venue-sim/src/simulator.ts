import { createHash } from 'node:crypto';
import {
  add,
  compare,
  div,
  formatAmount,
  max,
  min,
  mul,
  parseAmount,
  proRata,
  sub,
  ZERO,
  type Amount,
} from '@intafaced/ledger-client/money';
import {
  ACCOUNT_RATE_TERMS,
  type AgentPermissionReach,
  type UserVenueNotOffered,
  VenueRefusalError,
  VenueWireError,
  assertSignatureMatches,
  assertSignerMaySign,
  venueClientOrderId,
  positionModesOf,
  ordersTakenTogether,
  entryWithExitsOf,
  entryWithExitsProblem,
  takesExitsWithEntry,
  takesTriggerEntry,
  isTriggerEntry,
  triggerEntryProblem,
  firesAtOnce,
  type AsOf,
  type LiquidationPrice,
  type MaybeKnown,
  type VenueBuilderAccountMode,
  type VenueBuilderTotals,
  type UserVenueBuilderClaim,
  type PlaceUserOrderIntent,
  type PlaceUserOrdersIntent,
  type ReplaceUserOrderIntent,
  type CancelUserOrdersIntent,
  cancelsTakenTogether,
  type VenueLegOutcome,
  type PreparedVenueAction,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueAgent,
  type UserVenueBalance,
  type UserVenueLockSplit,
  type UserVenueScheduledCancel,
  type UserVenueArrival,
  type UserVenueDeparture,
  type UserVenueOwnMove,
  type UserVenueFastWithdrawal,
  type UserVenueWithdrawalTerms,
  type UserVenueAssetRoute,
  type UserVenueDeposit,
  type UserVenueDescriptor,
  type UserVenueFeed,
  type UserVenueFunding,
  type UserVenueFundingPayment,
  type VenuePriceSample,
  type VenueFundingRow,
  type UserVenueFill,
  type UserVenueLeverage,
  type UserVenueLeverageChange,
  type UserVenueIsolatedMargin,
  type UserVenueAccountSummary,
  type UserVenueAccountHistory,
  type UserVenueHistoryPoint,
  type UserVenueHistoryRange,
  type UserVenueAccountMode,
  type UserVenuePortfolioMarginRule,
  type UserVenueVault,
  type UserVenueVaultHoldings,
  type UserVenueStaking,
  type UserVenueStakingAccount,
  type VenueStakingDiscount,
  type UserVenueVaultTransfer,
  type VenueAccountMode,
  type VenuePositionMode,
  type UserVenueCrossMargin,
  type UserVenueAdlRules,
  type UserVenueDeleverage,
  type UserVenueInsuranceFund,
  type UserVenueLiquidation,
  type UserVenueLiquidationPart,
  type UserVenueLiquidationStatus,
  type VenueLiquidationAlert,
  type UserVenueListing,
  type UserVenueMarginAccountRule,
  type UserVenueLongShort,
  type UserVenueMarginTier,
  type UserVenueCollateral,
  type UserVenueCollateralHolding,
  type UserVenuePriceBand,
  type UserVenueMarketMargin,
  type UserVenueMarketEvent,
  type UserVenueSettlement,
  type UserVenueMarket,
  type UserVenueMarketStatus,
  type UserVenueOrder,
  type UserVenueOrderRecord,
  type UserVenuePosition,
  type UserVenueSubAccount,
  type UserVenueSubAccountOpening,
  type UserVenueSession,
  type UserVenueSubAccountReads,
  type UserVenueTransfer,
  type UsdSendIntent,
  type UserVenueWithdrawal,
  type UserVenueMarginChange,
  type VenueAssetAmount,
  type VenueIntent,
  type VenueBook,
  type VenueBookFigures,
  type VenueBookLevel,
  type VenueOrderPreview,
  type VenueFeeRates,
  type VenueFeeTiers,
  type VenueFeeStatus,
  type VenueOtherFee,
  type VenueBestPrices,
  type VenuePerpetualPrice,
  type VenueSpotDay,
  type VenueMarginMode,
  type VenueRefusalCode,
  type VenueSignature,
  type VenueSigner,
  type VenueSubmitOutcome,
  type VenueTrigger,
  type VenueTriggerSource,
  type VenueCandle,
  type VenueCandleInterval,
  type VenuePrint,
  VENUE_BOOK_FIGURES,
  VENUE_CANDLE_INTERVALS,
} from '@intafaced/venue-contracts';
import type { ChainAccounts, WithdrawalEnd } from './chain-deposits.js';
import { TEST_VENUE_CHAIN_ID, buildTypedData, digestOf, recoverSigner, testVenueDomain } from './signing.js';

export const MAX_NAMED_AGENTS_MAIN = 3;
export const MAX_NAMED_AGENTS_SUB = 2;
/** External: Hyperliquid refuses an agent name longer than 16 characters. */
export const MAX_AGENT_NAME_LENGTH = 16;
export const MAX_AGENT_NAME_LENGTH_WITH_EXPIRY = 15;
export type CoreWriterAction =
  | {
      readonly kind: 'add_api_wallet';
      readonly agent: string;
      readonly name: string;
    }
  | {
      readonly kind: 'spot_send';
      readonly destination: string;
      readonly token: string;
      readonly wei: string;
    };

const USDC_TOKEN = '0';
export const USDC_SYSTEM_ADDRESS = '0x2000000000000000000000000000000000000000';

export interface EvmCredit {
  readonly ref: string;
  readonly to: string;
  readonly amount: Amount;
  txHash: string | null;
}
const USDC_WEI_DECIMALS = 8;

export const MAX_AGENT_VALIDITY_MS = 180 * 24 * 60 * 60 * 1000;

const BPS = parseAmount('10000');
const QUOTE_ROUND = 'ceil' as const;
const SPOT_POCKET = '\u0000spot';
/** External: Hyperliquid portfolio margin needs an account value above $10,000 and no open positions, orders or TWAPs (support/faq/portfolio-margin.md). */
const PORTFOLIO_MARGIN_MIN = parseAmount('10000');
const PORTFOLIO_MARGIN_RULE =
  'TEST rule: an account value of more than 10000 USDC, and no open positions, open orders or active TWAP orders before enabling';
/** External: The daily action limit of unified and portfolio margin accounts (Hyperliquid account-abstraction-modes, read 20 Nov 2026). */
const DAILY_ACTION_LIMIT = 50_000;

/** External: Hyperliquid protocol vault deposit lock-up is 4 days, a user vault's 1 day (hypercore/vaults/protocol-vaults.md). */
export const TEST_VENUE_VAULTS: readonly {
  readonly address: string;
  readonly name: string;
  readonly kind: 'protocol' | 'user';
  readonly leader: string | null;
  readonly lockUpSeconds: number;
  readonly profitShareBps: number;
  readonly pastReturn: { readonly bps: number; readonly days: number } | null;
}[] = [
  {
    address: '0x7e57000000000000000000000000000000000a01',
    name: 'TEST protocol vault',
    kind: 'protocol',
    leader: null,
    lockUpSeconds: 4 * 86_400,
    profitShareBps: 0,
    pastReturn: { bps: 120, days: 30 },
  },
  {
    address: '0x7e57000000000000000000000000000000000a02',
    name: 'TEST leader vault',
    kind: 'user',
    leader: '0x7e570000000000000000000000000000000000ee',
    lockUpSeconds: 86_400,
    profitShareBps: 1_000,
    pastReturn: null,
  },
];

/** External: Hyperliquid staking: 1-day delegation lock-up, 7-day unstaking queue, at most 5 pending withdrawals (hypercore/staking.md). */
export const TEST_STAKING = {
  asset: 'HYPE',
  delegationLockUpSeconds: 86_400,
  unstakingQueueSeconds: 7 * 86_400,
  maxPendingWithdrawals: 5,
  rewardRateBps: 230,
  validators: [
    {
      address: '0x7e57000000000000000000000000000000000b01',
      name: 'TEST Validator One',
      commissionBps: 300,
      ownStake: '10000',
      status: 'active',
    },
    {
      address: '0x7e57000000000000000000000000000000000b02',
      name: 'TEST Validator Two',
      commissionBps: 500,
      ownStake: '25000',
      status: 'active',
    },
    {
      address: '0x7e57000000000000000000000000000000000b03',
      name: 'TEST Validator Three',
      commissionBps: 1_000,
      ownStake: '10000',
      status: 'jailed',
    },
  ],
  discountTiers: [
    { name: 'Wood', fromStaked: '10', discountBps: 500 },
    { name: 'Bronze', fromStaked: '100', discountBps: 1_000 },
    { name: 'Silver', fromStaked: '1000', discountBps: 1_500 },
    { name: 'Gold', fromStaked: '10000', discountBps: 2_000 },
    { name: 'Platinum', fromStaked: '100000', discountBps: 3_000 },
    { name: 'Diamond', fromStaked: '500000', discountBps: 4_000 },
  ],
} as const;

export interface SimMarketConfig {
  readonly symbol: string;
  readonly kind: 'spot' | 'perpetual';
  readonly baseAsset: string;
  readonly quoteAsset: string;
  readonly orderTypes: UserVenueMarket['orderTypes'];
  readonly timeInForce: UserVenueMarket['timeInForce'];
  readonly marginModes: readonly VenueMarginMode[];
  readonly maxLeverageBps: number | null;
  readonly tickSize: Amount;
  readonly lotSize: Amount;
  readonly makerFeeBps: MaybeKnown<Amount>;
  readonly takerFeeBps: MaybeKnown<Amount>;
  readonly builderFeeCapBps?: MaybeKnown<Amount>;
  readonly maintenanceMarginRate?: Amount;
  readonly markPrice?: Amount;
  readonly contractSize?: Amount;
  readonly funding?: {
    readonly rate: Amount;
    readonly intervalSeconds: number;
    readonly settles?: { readonly interestRate: Amount; readonly rateCap: Amount; readonly rule?: string };
  };
  readonly status?: UserVenueMarketStatus | null;
  readonly maxOrderQty?: Amount | null;
  readonly maxOrderNotional?: Amount | null;
  readonly minOrderNotional?: Amount | null;
  readonly priceBandBps?: Amount | null;
  readonly maxOpenOrders?: number | null;
  readonly listedBy?: UserVenueListing;
  readonly oracleRule?: string;
  readonly markRule?: string;
  readonly tradingHours?: string;
  readonly oracle?: { readonly staleRule?: string };
  readonly session?: {
    readonly homeMarket: string;
    readonly offHoursMode?: string;
    readonly offHoursBand?: string;
    readonly offHoursBandBps?: number;
    readonly offHoursMaxLeverageBps?: number;
    readonly offHoursRule?: string;
    readonly closedRule?: string;
    readonly closedAtStart?: boolean;
    readonly reopensAfterMs?: number;
  };
  readonly openingWindowEndsAt?: Date | null;
  readonly zone?: 'higher_risk' | null;
  readonly zoneOrderCap?: Amount | null;
  readonly assetClass?: 'crypto' | 'equity';
  readonly marginAccount?: UserVenueMarginAccountRule;
  readonly openInterestCap?: Amount | null;
  readonly triggerSources?: readonly VenueTriggerSource[];
  readonly marginTiers?: readonly UserVenueMarginTier[];
  readonly collateral?: readonly UserVenueCollateral[];
  readonly liquidation?: { readonly feeRate: Amount; readonly priceRule: string; readonly feeRule: string };
}

export const TEST_INSURANCE_FUND_START = '100000';

export const TEST_ADL_RULES: UserVenueAdlRules = {
  version: 'TEST-adl-1',
  text:
    'TEST rule: when a liquidation leaves a loss the insurance fund does not cover, the venue closes positions on the other ' +
    "side, the most profitable and most leveraged first, at the liquidated position's bankruptcy price, and sends each " +
    'account a notice. No fee is charged on an auto-deleveraging close.',
};

export const CROSS_LIQUIDATION_SHARE = parseAmount('0.5');
export const TEST_CROSS_TIERS: readonly UserVenueMarginTier[] = [
  { fromNotional: parseAmount('0'), maxLeverageBps: 200_000, maintenanceRate: parseAmount('0.025') },
  { fromNotional: parseAmount('100000'), maxLeverageBps: 100_000, maintenanceRate: parseAmount('0.05') },
];
export const CROSS_RULE =
  'TEST rule: cross positions share the account’s equity (its free collateral plus each cross position’s margin and result ' +
  'at the mark). The venue calls for margin while equity is below their maintenance requirement, and closes every cross ' +
  'position at its mark once equity falls to half of it; a loss past the account’s equity is paid by the insurance fund, ' +
  'so the account ends at zero and never below.';

export const TEST_CROSS_HAIRCUTS: ReadonlyMap<string, Amount> = new Map([
  ['USDC', parseAmount('0')],
  ['BTC', parseAmount('0.1')],
]);

const ALERTS_KEPT = 500;

export const TEST_VENUE_FIGURE_STALE_AFTER_MS = 60_000;

/** External: Hyperliquid charges 1 USDC to open an account that has never held anything. */
export const TEST_VENUE_ACCOUNT_FEE = '1';

const TEST_VENUE_WITHDRAWAL_DECIMALS = 6;
export const TEST_VENUE_AGENT_VALIDITY_MAX_MS = 180 * 24 * 60 * 60 * 1000;
/** External: Hyperliquid applies a signed action only within a two-day nonce window. */
export const TEST_VENUE_NONCE_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;
const nonceExpiresAtMs = (nonce: string) => Math.floor(Number(nonce) / 1000) + TEST_VENUE_NONCE_WINDOW_MS;

export interface SimSwitches {
  venueDown: boolean;
  builderTotalsUnknown: boolean;
  unlistPerpetuals: boolean;
  withdrawalFee: MaybeKnown<Amount>;
  unpublishedWithdrawalFee: Amount;
  networkFee: MaybeKnown<Amount>;
  withdrawalArrivalSeconds: number | null;
  /** The fast ways out this venue names for an account now. Left out: it has only its standing one. */
  fastWithdrawals?: readonly UserVenueFastWithdrawal[] | null;
  withdrawalsHeld: boolean;
  depositExplorerTxUrl: string | null;
  unpublishedNetworkFee: Amount;
  unpublishedMakerFeeBps: Amount;
  unpublishedTakerFeeBps: Amount;
  otherFeesUnpublished: boolean;
  builderModeRequirementUnpublished: boolean;
  crossTiersUnpublished: boolean;
  loseAnswers: number;
  arrivalsNotOffered: boolean;
  ratesByTier: boolean;
  cancelVisibleNextPoll: boolean;
  weightBudgetPerMinute: number | null;
  /** The same client id signed afresh gives back the first order. Off, it places a second one, as Hyperliquid does (`makeNewest`). */
  mergesSameId: boolean;
}

export const REAL_VENUE_WEIGHT_BUDGET_PER_MINUTE = 20_000;

export type WeightCaller = 'app' | 'journey';

/** External: The most significant figures Hyperliquid accepts on a non-integer price (packages/venue-hyperliquid/src/wire.ts). */
export const REAL_VENUE_MAX_PRICE_SIG_FIGS = 5;

/** External: Hyperliquid allows at most 10 active builder code approvals per account (trading/builder-codes.md). */
export const TEST_VENUE_BUILDER_APPROVAL_LIMIT = 10;

const TEST_VENUE_BUILDER_REQUIRED_MODE: VenueAccountMode = 'standard';

export interface SimOptions {
  readonly id?: string;
  readonly claimIdPrefix?: string;
  readonly feeSchedule?: VenueFeeTiers;
  readonly displayName?: string;
  readonly clock: () => Date;
  readonly markets: readonly SimMarketConfig[];
  readonly switches?: Partial<SimSwitches>;
  readonly chainId?: number;
  readonly ordersPerAction?: number;
  readonly amendsInPlace?: boolean;
  /** External: Hyperliquid's `modify` refuses a builder fee. */
  readonly replacesCarryBuilderFee?: boolean;
  readonly cancelsPerAction?: number;
  readonly scheduledCancelMinLeadMs?: number;
  readonly positionModes?: readonly VenuePositionMode[];
  readonly positionMoves?: boolean;
  readonly realVenue?: UserVenueNotOffered;
  readonly weightBudgetPerMinute?: number | null;
}

const HISTORY_RANGE_MS: Readonly<Record<Exclude<UserVenueHistoryRange, 'all'>, number>> = {
  day: 24 * 3_600_000,
  week: 7 * 24 * 3_600_000,
  month: 30 * 24 * 3_600_000,
};

interface AccountState {
  readonly key: string;
  readonly owner: string;
  readonly balances: Map<string, { free: Amount; locked: Amount }>;
  readonly orders: Map<string, OrderState>;
  readonly fills: UserVenueFill[];
  readonly valueAtFills: UserVenueHistoryPoint[];
  readonly positions: Map<string, PositionState>;
  readonly withdrawals: Map<string, UserVenueWithdrawal>;
  readonly marginChanges: Map<string, UserVenueMarginChange>;
  readonly builderApprovals: Map<string, Amount>;
  readonly agents: Map<string, UserVenueAgent>;
  readonly deposits: Set<string>;
  readonly arrivals: UserVenueArrival[];
  readonly departures: UserVenueDeparture[];
  readonly ownMoves: UserVenueOwnMove[];
  readonly leverage: Map<string, { leverageBps: number; marginMode: VenueMarginMode }>;
  readonly subAccounts: Map<string, UserVenueSubAccount>;
  readonly transfers: Map<string, UserVenueTransfer>;
  readonly retiredAgents: Set<string>;
  readonly marketMargins: Map<string, { free: Amount; locked: Amount }>;
  readonly stakes: Map<string, Amount>;
  readonly stakeRefs: Set<string>;
  readonly deficits: Map<string, Amount>;
  readonly settlements: UserVenueSettlement[];
  scheduled: { cancelsAt: Date | null; lastFired: { firedAt: Date; canceled: number } | null };
  feeTier: { index: number; volume: Amount; updatedAt: Date } | null;
  mode: VenueAccountMode;
  readonly spot: Map<string, { free: Amount; locked: Amount }>;
  actionsToday: number;
  actionsDay: string;
  modeTest: { unreported: boolean; refuseSwitch: string | null };
  readonly hedged: Set<string>;
  readonly vaults: Map<string, { equity: Amount; costBasis: Amount; lockUpEndsAt: Date }>;
  readonly vaultTransfers: UserVenueVaultTransfer[];
  readonly staking: {
    staked: Amount;
    readonly delegations: Map<string, { amount: Amount; lockUpEndsAt: Date }>;
    pending: { amount: Amount; requestedAt: Date; arrivesAt: Date; nonce: string }[];
    readonly arrived: { amount: Amount; requestedAt: Date; arrivedAt: Date; nonce: string }[];
    readonly rewards: { validator: string; amount: Amount; rewardedAt: Date }[];
    readonly rewardRefs: Set<string>;
  };
  readonly liquidations: {
    liquidationId: string;
    symbol: string;
    side: 'long' | 'short';
    state: 'in_progress' | 'done';
    parts: UserVenueLiquidationPart[];
    startedAt: Date;
  }[];
  readonly deleverages: UserVenueDeleverage[];
  readonly fundingPayments: UserVenueFundingPayment[];
}

type LockedBy = Pick<PlaceUserOrderIntent, 'symbol' | 'side' | 'amount' | 'price' | 'reduceOnly'>;

interface OrderState {
  order: UserVenueOrder;
  readonly account: AccountState;
  readonly seq: number;
  readonly placedAt: Date;
  readonly builderFee: { readonly builder: string; readonly feeBps: Amount } | null;
  readonly leverageBps: number | null;
  readonly marginMode: VenueMarginMode | null;
  lockPerUnit: Amount;
  closeLockPerUnit?: Amount;
  closing?: Amount;
  readonly marginAccount: string | null;
  readonly parent?: OrderState | null;
  readonly sentWithEntry?: boolean;
  readonly requested?: Amount;
}

interface PositionState {
  side: 'long' | 'short';
  size: Amount;
  entryPrice: Amount;
  margin: Amount;
  leverageBps: number;
  marginMode: VenueMarginMode;
}

interface SubmittedRecord {
  readonly digest: string;
  readonly outcome: VenueSubmitOutcome;
}

const FUNDING_HISTORY_MS = 24 * 3_600_000;
const FUNDING_HISTORY_ROWS = 500;
const PRICE_SAMPLES_KEPT = 500;

function truncate(value: Amount, drop: number): Amount {
  const q = 10n ** BigInt(drop);
  return value - (value % q);
}
const PRINTS_KEPT = 5_000;
const MARKET_READ_MAX = 500;
const SPOT_DAY_MS = 24 * 60 * 60 * 1000;
const CANDLE_READ_MAX = 720;

const NO_RATES: VenueFeeRates = { makerFeeBps: { known: false }, takerFeeBps: { known: false } };

function refuse(venueId: string, code: VenueRefusalCode, detail: string): never {
  throw new VenueRefusalError({ venueId, code, detail });
}

function accountKey(account: UserVenueAccount): string {
  return `${account.owner.toLowerCase()}/${account.subAccount ?? ''}`;
}

interface FillPart {
  readonly price: Amount;
  readonly qty: Amount;
  readonly lockForQty: Amount;
  readonly fees: Amount;
}

export class TestVenueSimulator implements UserVenue, UserVenueSubAccountReads {
  venue: UserVenueDescriptor;
  readonly switches: SimSwitches;
  private subAccountVolumeRule: UserVenueSubAccountOpening['volumeRule'] = null;
  private readonly stakingTest = { rewardRateUnpublished: false, tiersUnpublished: false };

  declareAgentPermissionReach(reach: AgentPermissionReach): void {
    this.venue = { ...this.venue, agentPermissionReach: reach };
  }
  /** TEST: the volume this venue asks for before it opens a sub-account, and what it counts for every owner. */
  declareSubAccountVolume(rule: UserVenueSubAccountOpening['volumeRule']): void {
    const { subAccountVolume: _dropped, ...rest } = this.venue;
    this.venue = rule ? { ...rest, subAccountVolume: formatAmount(rule.neededVolume) } : rest;
    this.subAccountVolumeRule = rule;
  }
  declareAmendsInPlace(on: boolean): void {
    const { amendsInPlace: _dropped, ...rest } = this.venue;
    this.venue = on ? { ...rest, amendsInPlace: true } : rest;
  }
  declareMovesTriggersInPlace(on: boolean): void {
    const { movesTriggersInPlace: _dropped, ...rest } = this.venue;
    this.venue = on ? { ...rest, movesTriggersInPlace: true } : rest;
  }
  declareExitsWithEntry(on: boolean): void {
    const { exitsWithEntry: _dropped, ...rest } = this.venue;
    this.venue = on ? { ...rest, exitsWithEntry: true } : rest;
  }
  declareEntersOnTrigger(on: boolean): void {
    const { entersOnTrigger: _dropped, ...rest } = this.venue;
    this.venue = on ? { ...rest, entersOnTrigger: true } : rest;
  }
  declareCancelsPerAction(n: number | null): void {
    const { cancelsPerAction: _dropped, ...rest } = this.venue;
    this.venue = n === null ? rest : { ...rest, cancelsPerAction: n };
  }
  venueTime(): Date {
    return this.clock();
  }
  declareTradesSignedBy(signer: 'session_key' | null): void {
    const { tradesSignedBy: _dropped, ...rest } = this.venue;
    this.venue = signer === null ? rest : { ...rest, tradesSignedBy: signer };
  }
  declareScheduledCancel(minLeadMs: number | null, firesPerDay?: number): void {
    const { scheduledCancel: _dropped, ...rest } = this.venue;
    this.venue =
      minLeadMs === null ? rest : { ...rest, scheduledCancel: { minLeadMs, ...(firesPerDay !== undefined ? { firesPerDay } : {}) } };
  }

  private readonly scheduledCancelListeners = new Set<() => void>();

  onScheduledCancel(listener: () => void): () => void {
    this.scheduledCancelListeners.add(listener);
    return () => {
      this.scheduledCancelListeners.delete(listener);
    };
  }

  hasScheduledCancels(): boolean {
    for (const state of this.accounts.values()) {
      if (state.scheduled.cancelsAt !== null) return true;
    }
    return false;
  }

  runScheduledCancels(): number {
    const now = this.clock();
    let total = 0;
    for (const state of this.accounts.values()) {
      const at = state.scheduled.cancelsAt;
      if (at === null || at.getTime() > now.getTime()) continue;
      state.scheduled = { cancelsAt: null, lastFired: state.scheduled.lastFired };
      let canceled = 0;
      for (const order of state.orders.values()) {
        if (!isLive(order)) continue;
        this.release(order, 'canceled', 'scheduled_cancel');
        canceled += 1;
      }
      state.scheduled = { cancelsAt: null, lastFired: { firedAt: now, canceled } };
      total += canceled;
    }
    return total;
  }

  readonly chainId: number;
  private readonly clock: () => Date;
  private readonly marketsBySymbol = new Map<string, SimMarketConfig>();
  private readonly marks = new Map<string, Amount>();
  private readonly staleSince = new Map<string, Date>();
  private readonly sessionUnpublished = new Set<string>();
  private readonly offHours = new Map<string, { closedMark: Amount; reopensAt: Date | null }>();
  private readonly closedSessions = new Map<string, { reopensAt: Date | null }>();
  private readonly bookSequence = new Map<string, number>();
  private readonly accounts = new Map<string, AccountState>();
  private readonly coreActionsTaken = new Set<string>();
  private readonly evmCredits: EvmCredit[] = [];
  private feeSchedule: VenueFeeTiers = { tiers: null, volumeAsset: 'USDC', volumeDays: 14 };
  private readonly submitted = new Map<string, Map<string, SubmittedRecord>>();
  private readonly orderSigners = new Map<string, Map<string, VenueSigner>>();
  private readonly lostAnswers = new Map<string, number>();
  private readonly resting = new Map<string, OrderState[]>();
  private lastNonce = 0;
  private readonly withdrawalFeeCharged = new Map<string, Amount>();
  private readonly networkFeeCharged = new Map<string, Amount>();
  private readonly withdrawalSubmittedAt = new Map<string, Date>();
  private readonly chainDeposits = new Map<string, { readonly accountKey: string; record: UserVenueDeposit }>();
  private seqCounter = 0;
  private fillCounter = 0;
  private readonly builderEarned = new Map<string, Map<string, Amount>>();
  private readonly builderClaimRecord = new Map<string, UserVenueBuilderClaim[]>();
  private builderClaimCounter = 0;
  private readonly claimIdPrefix: string;
  private venueOrderCounter = 0;
  private readonly marketState = new Map<
    string,
    {
      status: UserVenueMarketStatus | null;
      maxOrderQty: Amount | null;
      maxOrderNotional: Amount | null;
      minOrderNotional: Amount | null;
      priceBandBps: Amount | null;
      dynamicBand: { widthBps: Amount; reason: string } | null;
      maxOpenOrders: number | null;
    }
  >();
  private readonly openInterestCaps = new Map<string, Amount | null>();
  private readonly marketEvents = new Map<string, UserVenueMarketEvent>();
  private readonly lastTrades = new Map<string, Amount>();
  private readonly prints = new Map<string, VenuePrint[]>();
  private printCounter = 0;
  private readonly indexes = new Map<string, Amount>();
  private readonly triggers = new Map<string, OrderState[]>();
  private firing = false;
  private insurance: { balance: Amount; published: boolean } = { balance: parseAmount(TEST_INSURANCE_FUND_START), published: true };
  private adl: UserVenueAdlRules | null = TEST_ADL_RULES;
  private readonly alerts: VenueLiquidationAlert[] = [];
  private liquidationCounter = 0;
  private adlCounter = 0;
  private readonly fundingState = new Map<string, { published: boolean; nextAt: number | null; settled: VenueFundingRow[] }>();
  private fundingCounter = 0;
  private readonly priceSamples = new Map<string, { mark: VenuePriceSample[]; index: VenuePriceSample[] }>();
  private readonly indexUnpublished = new Set<string>();
  private readonly dayOpens = new Map<string, Amount>();
  readonly realVenue: boolean;
  readonly notOffered: UserVenueNotOffered | null;
  private readonly marketFeesOverridden = new Set<string>();
  private readonly cancelLag = new Map<
    string,
    { readonly accountKey: string; readonly before: UserVenueOrder; readonly seq: number; openOrdersPolls: number; byIdPolls: number }
  >();
  /** External: Hyperliquid limits each address and IP on its own. */
  private readonly weightBuckets = new Map<WeightCaller, { minute: number; spent: number }>();

  constructor(options: SimOptions) {
    this.notOffered = options.realVenue ?? null;
    this.realVenue = this.notOffered !== null;
    this.claimIdPrefix = options.claimIdPrefix ?? 'sim-builder-claim';
    const id = options.id ?? 'test-venue-sim';
    this.venue = {
      id,
      displayName: options.displayName ?? 'Venue simulator',
      kind: 'external-dex',
      sequencedDepth: true,
      proofLevel: 'simulator',
      figureStaleAfterMs: TEST_VENUE_FIGURE_STALE_AFTER_MS,
      signsExpiry: true,
      reduceOnly: { oversized: 'rejects' },
      agentValidityMaxMs: TEST_VENUE_AGENT_VALIDITY_MAX_MS,
      namedAgentsOnMain: MAX_NAMED_AGENTS_MAIN,
      agentPermissionReach: 'own_account_only',
      positionModes: options.positionModes ?? ['one_way'],
      ...(options.positionMoves ? { positionMoves: true } : {}),
      ...(options.ordersPerAction !== undefined ? { ordersPerAction: options.ordersPerAction } : {}),
      ...(options.amendsInPlace ? { amendsInPlace: true } : {}),
      ...(options.replacesCarryBuilderFee === false ? { replacesCarryBuilderFee: false } : {}),
      ...(this.notOffered && Object.hasOwn(this.notOffered.intents, 'move_trigger') ? {} : { movesTriggersInPlace: true }),
      withdrawalDecimals: TEST_VENUE_WITHDRAWAL_DECIMALS,
      ...(options.cancelsPerAction !== undefined ? { cancelsPerAction: options.cancelsPerAction } : {}),
      ...(options.scheduledCancelMinLeadMs !== undefined ? { scheduledCancel: { minLeadMs: options.scheduledCancelMinLeadMs } } : {}),
    };
    this.clock = options.clock;
    if (options.feeSchedule) this.setFeeSchedule(options.feeSchedule);
    this.chainId = testVenueDomain(options.chainId ?? TEST_VENUE_CHAIN_ID).chainId;
    this.switches = {
      venueDown: false,
      builderTotalsUnknown: false,
      unlistPerpetuals: false,
      withdrawalFee: { known: true, value: parseAmount('1') },
      unpublishedWithdrawalFee: parseAmount('2'),
      networkFee: { known: true, value: parseAmount('0.25') },
      withdrawalArrivalSeconds: 60,
      withdrawalsHeld: false,
      depositExplorerTxUrl: null,
      unpublishedNetworkFee: parseAmount('0.5'),
      unpublishedMakerFeeBps: parseAmount('2'),
      unpublishedTakerFeeBps: parseAmount('5'),
      otherFeesUnpublished: false,
      builderModeRequirementUnpublished: false,
      crossTiersUnpublished: false,
      loseAnswers: 0,
      arrivalsNotOffered: false,
      ratesByTier: this.realVenue,
      cancelVisibleNextPoll: this.realVenue,
      weightBudgetPerMinute:
        options.weightBudgetPerMinute !== undefined
          ? options.weightBudgetPerMinute
          : this.realVenue
            ? REAL_VENUE_WEIGHT_BUDGET_PER_MINUTE
            : null,
      mergesSameId: true,
      ...options.switches,
    };
    for (const market of options.markets) {
      this.marketsBySymbol.set(market.symbol, market);
      this.resting.set(market.symbol, []);
      this.bookSequence.set(market.symbol, 1);
      this.triggers.set(market.symbol, []);
      if (market.session?.closedAtStart) {
        const after = market.session.reopensAfterMs;
        this.closedSessions.set(market.symbol, {
          reopensAt: after === undefined ? null : new Date(this.clock().getTime() + after),
        });
      }
      if (market.markPrice !== undefined) this.marks.set(market.symbol, market.markPrice);
      if (market.kind === 'perpetual' && market.markPrice !== undefined) this.indexes.set(market.symbol, market.markPrice);
      this.samplePrices(market.symbol);
      this.marketState.set(market.symbol, {
        status: market.status === undefined ? 'trading' : market.status,
        maxOrderQty: market.maxOrderQty ?? null,
        maxOrderNotional: market.maxOrderNotional ?? null,
        minOrderNotional: market.minOrderNotional ?? null,
        priceBandBps: this.realVenue ? null : (market.priceBandBps ?? null),
        dynamicBand: null,
        maxOpenOrders: market.maxOpenOrders ?? null,
      });
      if (market.openInterestCap !== undefined) this.openInterestCaps.set(market.symbol, market.openInterestCap);
    }
  }

  addMarket(market: SimMarketConfig): void {
    if (this.marketsBySymbol.has(market.symbol)) {
      refuse(this.venue.id, 'not_offered', `${market.symbol} is already listed on ${this.venue.displayName}`);
    }
    this.marketsBySymbol.set(market.symbol, market);
    this.resting.set(market.symbol, []);
    this.bookSequence.set(market.symbol, 1);
    this.triggers.set(market.symbol, []);
    if (market.session?.closedAtStart) {
      const after = market.session.reopensAfterMs;
      this.closedSessions.set(market.symbol, {
        reopensAt: after === undefined ? null : new Date(this.clock().getTime() + after),
      });
    }
    if (market.markPrice !== undefined) this.marks.set(market.symbol, market.markPrice);
    if (market.kind === 'perpetual' && market.markPrice !== undefined) this.indexes.set(market.symbol, market.markPrice);
    this.samplePrices(market.symbol);
    this.marketState.set(market.symbol, {
      status: market.status === undefined ? 'trading' : market.status,
      maxOrderQty: market.maxOrderQty ?? null,
      maxOrderNotional: market.maxOrderNotional ?? null,
      minOrderNotional: market.minOrderNotional ?? null,
      priceBandBps: market.priceBandBps ?? null,
      dynamicBand: null,
      maxOpenOrders: market.maxOpenOrders ?? null,
    });
    if (market.openInterestCap !== undefined) this.openInterestCaps.set(market.symbol, market.openInterestCap);
  }

  setMarketStatus(symbol: string, status: UserVenueMarketStatus | null): void {
    this.market(symbol);
    this.marketState.get(symbol)!.status = status;
    const event = this.marketEvents.get(symbol);
    if (status === 'trading' && event && event.reopenedAt === null) this.marketEvents.set(symbol, { ...event, reopenedAt: this.clock() });
  }

  settleMarket(symbol: string, kind: UserVenueMarketEvent['kind'], ratio?: Amount): UserVenueMarketEvent {
    const market = this.market(symbol);
    if (market.kind !== 'perpetual') refuse(this.venue.id, 'not_offered', `${symbol} is cash spot: there is no position to settle`);
    const mark = this.marks.get(symbol);
    if (mark === undefined) throw new Error(`TEST simulator: ${symbol} has no mark to settle at`);
    if (kind === 'split' && (ratio === undefined || compare(ratio, ZERO) <= 0))
      refuse(this.venue.id, 'venue_rejected', 'a split needs a ratio above zero');
    const at = this.clock();
    const cancelled = new Map<AccountState, (string | null)[]>();
    for (const order of [...this.bookOf(symbol), ...(this.triggers.get(symbol) ?? [])]) {
      this.release(order, 'canceled');
      cancelled.set(order.account, [...(cancelled.get(order.account) ?? []), order.order.venueClientOrderId]);
    }
    for (const state of this.accounts.values()) {
      const p = state.positions.get(symbol);
      const held = p && p.size !== ZERO ? p : null;
      const lost = cancelled.get(state) ?? [];
      if (!held && lost.length === 0) continue;
      let realisedPnl = ZERO;
      if (held) {
        realisedPnl = max(this.pnl(held, mark, held.size), sub(ZERO, held.margin));
        const balance = this.lockBalance(
          state,
          market.marginAccount?.name ?? null,
          market.marginAccount?.collateralAsset ?? market.quoteAsset,
        );
        balance.locked = sub(balance.locked, held.margin);
        balance.free = add(balance.free, add(held.margin, realisedPnl));
      }
      state.settlements.push({
        symbol,
        kind,
        side: held ? held.side : null,
        size: held ? held.size : ZERO,
        price: mark,
        realisedPnl,
        cancelledOrders: lost,
        settledAt: at,
      });
      if (held) {
        held.size = ZERO;
        held.margin = ZERO;
      }
    }
    const event: UserVenueMarketEvent = {
      kind,
      eventAt: at,
      settlementPrice: mark,
      reopenedAt: null,
      splitRatio: kind === 'split' ? formatAmount(ratio!) : null,
    };
    if (kind === 'deployer_halt') {
      this.marketState.get(symbol)!.status = 'halted';
      this.marketEvents.set(symbol, event);
    } else {
      const split = div(mark, ratio!, 'floor');
      this.marks.set(symbol, split - (split % market.tickSize));
      this.samplePrices(symbol);
      this.marketState.get(symbol)!.status = 'trading';
      this.marketEvents.set(symbol, { ...event, reopenedAt: this.clock() });
    }
    return this.marketEvents.get(symbol)!;
  }

  setMarketFees(symbol: string, fees: { makerFeeBps: MaybeKnown<Amount>; takerFeeBps: MaybeKnown<Amount> }): void {
    const market = this.market(symbol);
    this.marketFeesOverridden.add(symbol);
    this.marketsBySymbol.set(symbol, { ...market, makerFeeBps: fees.makerFeeBps, takerFeeBps: fees.takerFeeBps });
  }

  spendWeight(
    weight: number,
    caller: WeightCaller = 'app',
  ):
    | { readonly allowed: true; readonly spent: number; readonly limit: number | null }
    | { readonly allowed: false; readonly spent: number; readonly limit: number; readonly retryAfterSec: number } {
    const limit = this.switches.weightBudgetPerMinute;
    const nowMs = this.clock().getTime();
    const minute = Math.floor(nowMs / 60_000);
    const kept = this.weightBuckets.get(caller);
    const bucket = kept && kept.minute === minute ? kept : { minute, spent: 0 };
    if (limit === null || weight <= 0) return { allowed: true, spent: kept?.spent ?? 0, limit };
    this.weightBuckets.set(caller, bucket);
    if (bucket.spent + weight > limit) {
      const nextMinuteMs = (minute + 1) * 60_000;
      const retryAfterSec = Math.max(1, Math.ceil((nextMinuteMs - nowMs) / 1_000));
      return { allowed: false, spent: bucket.spent, limit, retryAfterSec };
    }
    bucket.spent += weight;
    return { allowed: true, spent: bucket.spent, limit };
  }

  /** What this caller has spent of the running minute, and when the minute ends. */
  weightMinute(caller: WeightCaller): { readonly spent: number; readonly limit: number | null; readonly endsInMs: number } {
    const nowMs = this.clock().getTime();
    const kept = this.weightBuckets.get(caller);
    const spent = kept && kept.minute === Math.floor(nowMs / 60_000) ? kept.spent : 0;
    return { spent, limit: this.switches.weightBudgetPerMinute, endsInMs: 60_000 - (nowMs % 60_000) };
  }

  setTriggerSources(symbol: string, sources: readonly VenueTriggerSource[]): void {
    const market = this.market(symbol);
    if (market.kind !== 'perpetual' && sources.some((x) => x !== 'last'))
      refuse(this.venue.id, 'not_offered', `${symbol} is cash spot: it has no mark, so a stop there is judged on its last trade`);
    this.marketsBySymbol.set(symbol, { ...market, triggerSources: [...new Set(sources)] });
  }

  setAttachedExits(symbol: string, on: boolean): void {
    this.market(symbol);
    if (on) this.linksNoExits.delete(symbol);
    else this.linksNoExits.add(symbol);
  }
  private readonly linksNoExits = new Set<string>();
  private linksExits(symbol: string): boolean {
    return !takesExitsWithEntry(this.venue) && !this.linksNoExits.has(symbol);
  }

  setMarketMaxLeverage(symbol: string, maxLeverageBps: number): void {
    const market = this.market(symbol);
    if (market.kind !== 'perpetual') refuse(this.venue.id, 'not_offered', `${symbol} is cash spot: no leverage`);
    if (!Number.isInteger(maxLeverageBps) || maxLeverageBps < 10_000 || maxLeverageBps % 10_000 !== 0)
      refuse(this.venue.id, 'venue_rejected', `a leverage cap is a whole number of times, 1x or more (got ${maxLeverageBps} bps)`);
    this.marketsBySymbol.set(symbol, { ...market, maxLeverageBps });
  }

  setOpenInterestCap(symbol: string, cap: Amount | null): void {
    this.market(symbol);
    if (!this.openInterestCaps.has(symbol)) refuse(this.venue.id, 'not_offered', `${symbol} reports no open interest`);
    if (cap !== null && compare(cap, ZERO) <= 0) refuse(this.venue.id, 'venue_rejected', 'an open-interest cap must be positive');
    this.openInterestCaps.set(symbol, cap);
  }

  setMarketLimits(
    symbol: string,
    limits: {
      maxOrderQty?: Amount | null;
      maxOrderNotional?: Amount | null;
      minOrderNotional?: Amount | null;
      priceBandBps?: Amount | null;
      maxOpenOrders?: number | null;
    },
  ): void {
    this.market(symbol);
    const state = this.marketState.get(symbol)!;
    if (limits.maxOrderQty !== undefined) state.maxOrderQty = limits.maxOrderQty;
    if (limits.maxOrderNotional !== undefined) state.maxOrderNotional = limits.maxOrderNotional;
    if (limits.minOrderNotional !== undefined) state.minOrderNotional = limits.minOrderNotional;
    if (limits.priceBandBps !== undefined) state.priceBandBps = limits.priceBandBps;
    if (limits.maxOpenOrders !== undefined) state.maxOpenOrders = limits.maxOpenOrders;
  }

  setDynamicPriceBand(symbol: string, band: { widthBps: Amount; reason: string } | null): void {
    this.market(symbol);
    if (band !== null && compare(band.widthBps, ZERO) <= 0)
      refuse(this.venue.id, 'venue_rejected', 'dynamic price band width must be positive');
    const state = this.marketState.get(symbol);
    if (state) state.dynamicBand = band;
  }

  testAllFills(since: Date): AsOf<readonly { owner: string; subAccount: string | null; fill: UserVenueFill }[]> {
    const out: { owner: string; subAccount: string | null; fill: UserVenueFill }[] = [];
    for (const a of this.accounts.values()) {
      const sub = a.key.slice(a.key.indexOf('/') + 1);
      for (const fill of a.fills)
        if (fill.filledAt.getTime() >= since.getTime()) out.push({ owner: a.owner, subAccount: sub === '' ? null : sub, fill });
    }
    out.sort((x, y) => x.fill.filledAt.getTime() - y.fill.filledAt.getTime());
    return this.asOf(out);
  }

  credit(account: UserVenueAccount, { asset, amount, ref }: Parameters<ChainAccounts['credit']>[1]): boolean {
    return this.deposit(account, asset, amount, ref);
  }

  deposit(account: UserVenueAccount, asset: string, amount: Amount, depositRef: string): boolean {
    if (compare(amount, ZERO) <= 0) refuse(this.venue.id, 'venue_rejected', 'a deposit must be positive');
    const state = this.account(account);
    if (state.deposits.has(depositRef)) return false;
    state.deposits.add(depositRef);
    const balance = this.balance(state, asset);
    balance.free = add(balance.free, amount);
    state.arrivals.push({ arrivalId: depositRef, kind: 'deposit', asset, amount, arrivedAt: this.clock() });
    return true;
  }

  /** External: HyperCore fails a refused CoreWriter action silently. */
  coreWriterAction(user: string, action: CoreWriterAction, actionRef: string): { taken: boolean; refused: string | null } {
    const account: UserVenueAccount = { venueId: this.venue.id, owner: user.toLowerCase(), subAccount: null };
    const state = this.account(account);
    if (this.coreActionsTaken.has(actionRef)) return { taken: false, refused: null };
    this.coreActionsTaken.add(actionRef);
    if (action.kind === 'spot_send') return this.coreSpotSend(state, action, actionRef);
    const [, name = action.name, until] = /^(.*) valid_until (\d+)$/.exec(action.name) ?? [];
    const validUntil = until === undefined ? null : new Date(Number(until));
    try {
      this.checkAgentApproval(account, state, action.agent, name, validUntil);
    } catch (err) {
      return { taken: false, refused: err instanceof Error ? err.message : String(err) };
    }
    const address = action.agent.toLowerCase();
    for (const existing of state.agents.values()) {
      if (existing.address !== address && existing.name.trim() === name.trim()) {
        state.agents.delete(existing.address);
        state.retiredAgents.add(existing.address);
      }
    }
    state.agents.set(address, { address, name, validUntil });
    return { taken: true, refused: null };
  }

  private coreSpotSend(
    state: AccountState,
    action: Extract<CoreWriterAction, { kind: 'spot_send' }>,
    actionRef: string,
  ): { taken: boolean; refused: string | null } {
    if (action.token !== USDC_TOKEN) return { taken: false, refused: `token ${action.token} is not sent here: only USDC (token 0)` };
    if (!/^[1-9][0-9]*$/.test(action.wei)) return { taken: false, refused: 'a spot send must be positive' };
    const destination = action.destination.toLowerCase();
    if (destination === state.owner) return { taken: false, refused: 'a spot send goes to another address' };
    const whole = action.wei.padStart(USDC_WEI_DECIMALS + 1, '0');
    const amount = parseAmount(`${whole.slice(0, -USDC_WEI_DECIMALS)}.${whole.slice(-USDC_WEI_DECIMALS)}`);
    if (destination === USDC_SYSTEM_ADDRESS) return this.coreSendToEvm(state, amount, actionRef);
    const to = this.account({ venueId: this.venue.id, owner: destination, subAccount: null });
    const fee = this.isOpen(to) ? ZERO : parseAmount(TEST_VENUE_ACCOUNT_FEE);
    const from = state.mode === 'standard' ? this.spotOf(state, 'USDC') : this.balance(state, 'USDC');
    if (compare(from.free, add(amount, fee)) < 0)
      return {
        taken: false,
        refused: `free USDC (${formatAmount(from.free)}) does not cover the send of ${formatAmount(amount)}${fee === ZERO ? '' : ` and the account fee of ${formatAmount(fee)}`}`,
      };
    from.free = sub(from.free, add(amount, fee));
    const into = to.mode === 'standard' ? this.spotOf(to, 'USDC') : this.balance(to, 'USDC');
    into.free = add(into.free, amount);
    const at = this.clock();
    to.arrivals.push({ arrivalId: `core-send:${actionRef}`, kind: 'transfer_in', asset: 'USDC', amount, arrivedAt: at });
    state.departures.push({
      departureId: `core-send:${actionRef}`,
      kind: 'transfer_out',
      asset: 'USDC',
      amount,
      destination,
      leftAt: at,
      ...(fee === ZERO ? {} : { accountFee: fee }),
    });
    return { taken: true, refused: null };
  }

  private coreSendToEvm(state: AccountState, amount: Amount, actionRef: string): { taken: boolean; refused: string | null } {
    const from = state.mode === 'standard' ? this.spotOf(state, 'USDC') : this.balance(state, 'USDC');
    if (compare(from.free, amount) < 0)
      return { taken: false, refused: `free USDC (${formatAmount(from.free)}) does not cover the move of ${formatAmount(amount)}` };
    from.free = sub(from.free, amount);
    state.departures.push({
      departureId: `core-send:${actionRef}`,
      kind: 'transfer_out',
      asset: 'USDC',
      amount,
      destination: USDC_SYSTEM_ADDRESS,
      leftAt: this.clock(),
    });
    this.evmCredits.push({ ref: actionRef, to: state.owner, amount, txHash: null });
    return { taken: true, refused: null };
  }

  evmCreditsOwed(): readonly EvmCredit[] {
    return this.evmCredits.filter((c) => c.txHash === null);
  }

  evmCreditPaid(ref: string, txHash: string): boolean {
    const credit = this.evmCredits.find((c) => c.ref === ref);
    if (!credit || credit.txHash !== null) return false;
    credit.txHash = txHash.toLowerCase();
    return true;
  }

  async departures(account: UserVenueAccount): Promise<AsOf<readonly UserVenueDeparture[]>> {
    this.up();
    return this.asOf([...this.account(account).departures]);
  }

  async ownMoves(account: UserVenueAccount): Promise<AsOf<readonly UserVenueOwnMove[]>> {
    this.up();
    return this.asOf([...this.account(account).ownMoves]);
  }

  bookDeficit(
    account: UserVenueAccount,
    { asset, amount, lossRef }: { readonly asset: string; readonly amount: Amount; readonly lossRef: string },
  ): boolean {
    if (compare(amount, ZERO) <= 0) refuse(this.venue.id, 'venue_rejected', 'a deficit must be positive');
    const state = this.account(account);
    if (state.deposits.has(`deficit:${lossRef}`)) return false;
    state.deposits.add(`deficit:${lossRef}`);
    state.deficits.set(asset, add(state.deficits.get(asset) ?? ZERO, amount));
    return true;
  }

  async arrivals(account: UserVenueAccount): Promise<AsOf<readonly UserVenueArrival[]>> {
    this.up();
    if (this.switches.arrivalsNotOffered) {
      refuse(this.venue.id, 'not_offered', `${this.venue.displayName} does not offer arrivals`);
    }
    return this.asOf([...this.account(account).arrivals]);
  }

  trackChainDeposit(
    account: UserVenueAccount,
    seen: Omit<UserVenueDeposit, 'seenAt' | 'status' | 'explorerUrl'> & { readonly status: UserVenueDeposit['status'] },
  ): void {
    const state = this.account(account);
    const before = this.chainDeposits.get(seen.depositRef);
    const credited = state.deposits.has(seen.depositRef);
    const status: UserVenueDeposit['status'] = credited ? 'credited' : before?.record.status === 'credited' ? 'credited' : seen.status;
    this.chainDeposits.set(seen.depositRef, {
      accountKey: state.key,
      record: {
        ...seen,
        status,
        confirmations: Math.max(seen.confirmations, before?.record.confirmations ?? 0),
        seenAt: before?.record.seenAt ?? this.clock(),
        explorerUrl: null,
      },
    });
  }

  async deposits(account: UserVenueAccount): Promise<AsOf<readonly UserVenueDeposit[]>> {
    this.up();
    const key = this.account(account).key;
    const explorer = this.switches.depositExplorerTxUrl;
    const mine = [...this.chainDeposits.values()]
      .filter((d) => d.accountKey === key)
      .map((d) => ({ ...d.record, explorerUrl: explorer ? `${explorer}${d.record.txHash}` : null }));
    return this.asOf(mine.reverse());
  }

  setMark(symbol: string, price: Amount): void {
    if (this.staleSince.has(symbol))
      refuse(this.venue.id, 'feed_stale', `${symbol}'s oracle is stale: its price is not updating, so the mark holds`);
    if (this.offHours.has(symbol))
      refuse(this.venue.id, 'market_off_hours', `${symbol}'s home market is closed: the mark holds at the last open-hours price`);
    this.marks.set(symbol, price);
    this.samplePrices(symbol);
    this.runTriggers();
    this.runLiquidations(symbol);
  }

  setIndex(symbol: string, price: Amount): void {
    const market = this.market(symbol);
    if (market.kind !== 'perpetual') refuse(this.venue.id, 'not_offered', `${symbol} is cash spot: it has no index`);
    if (compare(price, ZERO) <= 0) refuse(this.venue.id, 'venue_rejected', 'an index price must be above zero');
    this.indexes.set(symbol, price);
    this.samplePrices(symbol);
  }

  /** External: Hyperliquid publishes `prevDayPx` on its perpetuals and spot markets. */
  setDayOpen(symbol: string, price: Amount | null): void {
    this.market(symbol);
    if (price === null) {
      this.dayOpens.delete(symbol);
      return;
    }
    if (compare(price, ZERO) <= 0) refuse(this.venue.id, 'venue_rejected', 'a price 24 hours ago must be above zero');
    this.dayOpens.set(symbol, price);
  }

  setIndexPublished(symbol: string, published: boolean): void {
    const market = this.market(symbol);
    if (market.kind !== 'perpetual') refuse(this.venue.id, 'not_offered', `${symbol} is cash spot: it has no index`);
    if (published) this.indexUnpublished.delete(symbol);
    else this.indexUnpublished.add(symbol);
    this.samplePrices(symbol);
  }

  setFundingPublished(symbol: string, published: boolean): void {
    this.fundingStateOf(this.settlingMarket(symbol)).published = published;
  }

  settleFunding(symbol: string, opts: { readonly endsNow?: boolean } = {}): { periodAt: Date; rate: Amount | null; payments: number } {
    const market = this.settlingMarket(symbol);
    const funding = market.funding!;
    const state = this.fundingStateOf(market);
    const periodAt = opts.endsNow ? this.clock() : new Date(this.nextFundingAt(market));
    if (!opts.endsNow) state.nextAt = periodAt.getTime() + funding.intervalSeconds * 1000;
    if (!state.published) return { periodAt, rate: null, payments: 0 };
    const { rate, inputs } = this.builtRate(market);
    const mark = inputs.markPrice;
    const rows: { account: AccountState; p: PositionState; amount: Amount }[] = [];
    for (const account of this.accounts.values()) {
      const p = account.positions.get(symbol);
      if (!p || p.size === ZERO) continue;
      const owed = truncate(mul(mul(p.size, mark), rate), 12);
      const due = p.side === 'long' ? sub(ZERO, owed) : owed;
      const amount = compare(add(p.margin, due), ZERO) < 0 ? sub(ZERO, p.margin) : due;
      rows.push({ account, p, amount });
    }
    const paid = rows.reduce((total, r) => (r.amount < ZERO ? sub(total, r.amount) : total), ZERO);
    const receivers = rows.filter((r) => r.amount > ZERO);
    const dueToReceivers = receivers.reduce((total, r) => add(total, r.amount), ZERO);
    if (compare(paid, dueToReceivers) < 0) {
      let shared = ZERO;
      receivers.forEach((r, i) => {
        r.amount = i === receivers.length - 1 ? sub(paid, shared) : (r.amount * paid) / dueToReceivers;
        shared = add(shared, r.amount);
      });
    }
    let payments = 0;
    for (const { account, p, amount } of rows) {
      if (amount === ZERO) continue;
      p.margin = add(p.margin, amount);
      const balance = this.lockBalance(
        account,
        market.marginAccount?.name ?? null,
        market.marginAccount?.collateralAsset ?? market.quoteAsset,
      );
      balance.locked = add(balance.locked, amount);
      account.fundingPayments.push({
        paymentId: `fund-${++this.fundingCounter}`,
        symbol,
        side: p.side,
        size: p.size,
        markPrice: mark,
        rate,
        amount,
        asset: market.marginAccount?.collateralAsset ?? market.quoteAsset,
        periodAt,
      });
      payments += 1;
    }
    state.settled.push({ fundingAt: periodAt, rate, premium: inputs.premium });
    return { periodAt, rate, payments };
  }

  async fundingPayments(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueFundingPayment[]>> {
    this.up();
    const state = this.account(account);
    return this.asOf(state.fundingPayments.filter((f) => f.periodAt.getTime() >= since.getTime()));
  }

  async priceHistory(
    symbol: string,
    kind: 'mark' | 'index',
    since: Date,
  ): Promise<AsOf<{ known: true; value: readonly VenuePriceSample[] } | { known: false; reason: string }>> {
    this.up();
    const market = this.market(symbol);
    if (market.kind !== 'perpetual') refuse(this.venue.id, 'not_offered', `${symbol} is cash spot: it has no ${kind} price`);
    if (kind === 'index' && this.indexUnpublished.has(symbol))
      return this.asOf({ known: false, reason: `${this.venue.displayName} publishes no index for ${symbol}` });
    const samples = this.priceSamples.get(symbol)?.[kind] ?? [];
    return this.asOf({ known: true, value: samples.filter((x) => x.sampledAt.getTime() >= since.getTime()) });
  }

  loseAnswersOn(account: UserVenueAccount, count: number): void {
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('count must be a whole number, zero or more');
    this.lostAnswers.set(accountKey(account), count);
  }

  expireAgent(account: UserVenueAccount, agentAddress: string): boolean {
    const state = this.account(account);
    const agent = state.agents.get(agentAddress.toLowerCase());
    if (!agent) return false;
    state.agents.set(agent.address, { ...agent, validUntil: this.clock() });
    return true;
  }

  setFeed(symbol: string, state: 'live' | 'stale'): void {
    const market = this.market(symbol);
    if (!market.oracle) refuse(this.venue.id, 'not_offered', `${symbol} is not priced by an oracle on ${this.venue.displayName}`);
    if (state === 'live') this.staleSince.delete(symbol);
    else if (!this.staleSince.has(symbol)) this.staleSince.set(symbol, this.clock());
  }

  setSession(symbol: string, state: 'open' | 'off_hours' | 'closed'): void {
    const market = this.market(symbol);
    if (!market.session) refuse(this.venue.id, 'not_offered', `${symbol} has no home market on ${this.venue.displayName}`);
    if (state === 'open') {
      this.offHours.delete(symbol);
      this.closedSessions.delete(symbol);
      return;
    }
    const after = market.session.reopensAfterMs;
    if (state === 'closed') {
      this.offHours.delete(symbol);
      if (this.closedSessions.has(symbol)) return;
      this.closedSessions.set(symbol, {
        reopensAt: after === undefined ? null : new Date(this.clock().getTime() + after),
      });
      return;
    }
    this.closedSessions.delete(symbol);
    if (this.offHours.has(symbol)) return;
    const closedMark = this.marks.get(symbol);
    if (closedMark === undefined) throw new Error(`TEST simulator: ${symbol} has no mark to hold its off-hours band to`);
    this.offHours.set(symbol, {
      closedMark,
      reopensAt: after === undefined ? null : new Date(this.clock().getTime() + after),
    });
  }

  setSessionPublished(symbol: string, published: boolean): void {
    const market = this.market(symbol);
    if (!market.session) refuse(this.venue.id, 'not_offered', `${symbol} has no home market on ${this.venue.displayName}`);
    if (published) this.sessionUnpublished.delete(symbol);
    else this.sessionUnpublished.add(symbol);
  }

  settleWithdrawals(outcome: 'done' | 'failed' = 'done'): number {
    let settled = 0;
    for (const pending of this.pendingWithdrawals()) {
      if (this.settleWithdrawal(pending.account, pending.nonce, { outcome })) settled += 1;
    }
    return settled;
  }

  pendingWithdrawals(): Array<{
    readonly account: UserVenueAccount;
    readonly nonce: string;
    readonly withdrawal: UserVenueWithdrawal;
    readonly arrives: Amount;
    readonly submittedAt: Date;
  }> {
    const out: ReturnType<TestVenueSimulator['pendingWithdrawals']> = [];
    for (const state of this.accounts.values()) {
      for (const [nonce, withdrawal] of state.withdrawals) {
        if (withdrawal.status !== 'pending') continue;
        const taken = this.networkFeeCharged.get(`${state.key}#${nonce}`) ?? ZERO;
        const arrives = compare(withdrawal.amount, taken) > 0 ? sub(withdrawal.amount, taken) : ZERO;
        const subAccount = state.key.slice(state.key.indexOf('/') + 1);
        out.push({
          account: { venueId: this.venue.id, owner: state.owner, subAccount: subAccount === '' ? null : subAccount },
          nonce,
          withdrawal,
          arrives,
          submittedAt: this.withdrawalSubmittedAt.get(`${state.key}#${nonce}`) ?? new Date(0),
        });
      }
    }
    return out.sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime());
  }

  settleWithdrawal(account: UserVenueAccount, nonce: string, { outcome, txHash }: WithdrawalEnd): boolean {
    const state = this.account(account);
    const withdrawal = state.withdrawals.get(nonce);
    if (!withdrawal || withdrawal.status !== 'pending') return false;
    if (outcome === 'failed') {
      const balance = this.balance(state, withdrawal.asset);
      balance.free = add(balance.free, add(withdrawal.amount, this.withdrawalFeeCharged.get(`${state.key}#${nonce}`) ?? ZERO));
    }
    state.withdrawals.set(nonce, {
      ...withdrawal,
      status: outcome,
      ...(outcome === 'done' && txHash ? { txHash: txHash.toLowerCase() } : {}),
      ...(outcome === 'done' && withdrawal.arrivesOn ? { arrivedAt: this.clock() } : {}),
    });
    return true;
  }

  async markets(account: UserVenueAccount | null): Promise<AsOf<readonly UserVenueMarket[]>> {
    this.up();
    const state = account ? this.account(account) : null;
    const listed = [...this.marketsBySymbol.values()].filter((m) => !(this.switches.unlistPerpetuals && m.kind === 'perpetual'));
    const list: UserVenueMarket[] = listed.map((m) => {
      const fees: VenueFeeRates = this.switches.ratesByTier
        ? state
          ? this.ratesOf(state, m)
          : NO_RATES
        : { makerFeeBps: m.makerFeeBps, takerFeeBps: m.takerFeeBps };
      return {
        symbol: m.symbol,
        kind: m.kind,
        baseAsset: m.baseAsset,
        quoteAsset: m.quoteAsset,
        marginBalance: m.kind === 'perpetual' ? (m.marginAccount?.collateralAsset ?? m.quoteAsset) : null,
        orderTypes: m.orderTypes,
        timeInForce: m.timeInForce,
        marginModes: m.marginModes,
        maxLeverageBps: m.maxLeverageBps,
        tickSize: m.tickSize,
        lotSize: m.lotSize,
        makerFeeBps: fees.makerFeeBps,
        takerFeeBps: fees.takerFeeBps,
        feeTerms: { known: true, value: ACCOUNT_RATE_TERMS },
        status: this.marketState.get(m.symbol)!.status,
        maxOrderQty: this.marketState.get(m.symbol)!.maxOrderQty,
        maxOrderNotional: this.marketState.get(m.symbol)!.maxOrderNotional,
        minOrderNotional: this.marketState.get(m.symbol)!.minOrderNotional,
        priceBandBps: this.marketState.get(m.symbol)?.dynamicBand?.widthBps ?? this.marketState.get(m.symbol)?.priceBandBps ?? null,
        priceBand: this.priceBandOf(m),
        maxOpenOrders: this.marketState.get(m.symbol)!.maxOpenOrders,
        attachedExits: this.linksExits(m.symbol),
        builderFeeCapBps: m.builderFeeCapBps ?? { known: false },
        listedBy: published(m.listedBy),
        oracleRule: published(m.oracleRule),
        markRule: published(m.markRule),
        tradingHours: published(m.tradingHours),
        feed: m.oracle ? { known: true, value: this.feedOf(m) } : { known: false },
        session: m.session ? { known: true, value: this.sessionOf(m) } : { known: false },
        marginAccount: published(m.marginAccount),
        lastEvent: published(this.marketEvents.get(m.symbol)),
        openInterest: this.openInterestCaps.has(m.symbol)
          ? { known: true, value: { size: this.openInterestOf(m.symbol), capSize: this.openInterestCaps.get(m.symbol) ?? null } }
          : { known: false },
        longShort: this.openInterestCaps.has(m.symbol) ? { known: true, value: this.longShortOf(m.symbol) } : { known: false },
        contractSize: published(m.contractSize),
        mark: published(m.kind === 'perpetual' ? this.marks.get(m.symbol) : undefined),
        funding: this.publishedFunding(m),
        triggerSources: m.triggerSources ?? [],
        index: published(m.kind === 'perpetual' && !this.indexUnpublished.has(m.symbol) ? this.indexes.get(m.symbol) : undefined),
        selfTrade: { known: true, value: 'cancel_resting' },
        marginTiers: published(m.kind === 'perpetual' ? m.marginTiers : undefined),
        maintenanceMarginRate: published(m.kind === 'perpetual' && !m.marginTiers ? m.maintenanceMarginRate : undefined),
        collateral: published(m.collateral),
        openingWindowEndsAt: m.openingWindowEndsAt ?? null,
        zone: m.zone ?? null,
        zoneOrderCap: m.zoneOrderCap ?? null,
        assetClass: m.assetClass ?? null,
      };
    });
    return this.asOf(list);
  }

  async bestPrices(symbol: string): Promise<AsOf<VenueBestPrices>> {
    this.up();
    const market = this.market(symbol);
    let bid: Amount | null = null;
    let ask: Amount | null = null;
    for (const o of this.bookOf(market.symbol)) {
      if (o.order.side === 'buy' && (bid === null || compare(o.order.price, bid) > 0)) bid = o.order.price;
      if (o.order.side === 'sell' && (ask === null || compare(o.order.price, ask) < 0)) ask = o.order.price;
    }
    return this.asOf({ symbol: market.symbol, bid, ask });
  }

  async perpetualPrices(): Promise<AsOf<readonly VenuePerpetualPrice[]>> {
    this.up();
    if (this.switches.unlistPerpetuals) return this.asOf([]);
    const list: VenuePerpetualPrice[] = [];
    for (const m of this.marketsBySymbol.values()) {
      const markPrice = m.kind === 'perpetual' ? this.marks.get(m.symbol) : undefined;
      if (markPrice === undefined) continue;
      const indexPrice = this.indexUnpublished.has(m.symbol) ? undefined : this.indexes.get(m.symbol);
      const openPrice = this.dayOpens.get(m.symbol);
      list.push({
        symbol: m.symbol,
        markPrice,
        ...(indexPrice === undefined ? {} : { indexPrice }),
        ...(openPrice === undefined ? {} : { openPrice }),
      });
    }
    return this.asOf(list);
  }

  async spotDays(): Promise<AsOf<readonly VenueSpotDay[]>> {
    this.up();
    const nowMs = this.clock().getTime();
    const fromMs = nowMs - SPOT_DAY_MS;
    const list: VenueSpotDay[] = [];
    for (const m of this.marketsBySymbol.values()) {
      if (m.kind !== 'spot') continue;
      const kept = this.prints.get(m.symbol) ?? [];
      const oldest = kept[0];
      const openPrice = this.dayOpens.get(m.symbol);
      const opened = openPrice === undefined ? {} : { openPrice };
      if (kept.length >= PRINTS_KEPT && oldest !== undefined && oldest.tradedAt.getTime() >= fromMs) {
        list.push({ symbol: m.symbol, ...opened });
        continue;
      }
      let highPrice: Amount | undefined;
      let lowPrice: Amount | undefined;
      let baseVolume: Amount = ZERO;
      let volume: Amount = ZERO;
      for (const p of kept) {
        const t = p.tradedAt.getTime();
        if (t < fromMs || t > nowMs) continue;
        if (highPrice === undefined || compare(p.price, highPrice) > 0) highPrice = p.price;
        if (lowPrice === undefined || compare(p.price, lowPrice) < 0) lowPrice = p.price;
        baseVolume = add(baseVolume, p.amount);
        volume = add(volume, mul(p.price, p.amount, 'floor'));
      }
      list.push({
        symbol: m.symbol,
        baseVolume,
        volume,
        ...(highPrice === undefined || lowPrice === undefined ? {} : { highPrice, lowPrice }),
        ...opened,
      });
    }
    list.sort((a, b) => a.symbol.localeCompare(b.symbol));
    return this.asOf(list);
  }

  async fundingHistory(symbol: string, since: Date): Promise<AsOf<readonly VenueFundingRow[]>> {
    this.up();
    const market = this.market(symbol);
    if (market.kind !== 'perpetual' || !market.funding) refuse(this.venue.id, 'not_offered', `${symbol} publishes no funding`);
    if (market.funding.settles)
      return this.asOf(
        this.fundingStateOf(market)
          .settled.filter((r) => r.fundingAt.getTime() >= since.getTime())
          .slice(-FUNDING_HISTORY_ROWS),
      );
    const step = market.funding.intervalSeconds * 1000;
    const now = this.clock().getTime();
    const from = Math.max(since.getTime(), now - FUNDING_HISTORY_MS);
    const rows: VenueFundingRow[] = [];
    for (let t = Math.ceil(from / step) * step; t <= now && rows.length < FUNDING_HISTORY_ROWS; t += step)
      rows.push({ fundingAt: new Date(t), rate: market.funding.rate });
    return this.asOf(rows);
  }

  async trades(symbol: string, limit: number): Promise<AsOf<readonly VenuePrint[]>> {
    this.up();
    const market = this.market(symbol);
    const kept = this.prints.get(market.symbol) ?? [];
    return this.asOf(kept.slice(-Math.min(limit, MARKET_READ_MAX)).reverse());
  }

  async candles(
    symbol: string,
    interval: VenueCandleInterval,
    query: number | { readonly limit: number; readonly since?: Date; readonly openBefore?: Date },
  ): Promise<AsOf<readonly VenueCandle[]>> {
    this.up();
    const market = this.market(symbol);
    const stepMs = VENUE_CANDLE_INTERVALS[interval] * 1000;
    const limit = typeof query === 'number' ? query : query.limit;
    const sinceMs = typeof query === 'number' ? undefined : query.since?.getTime();
    const beforeMs = typeof query === 'number' ? undefined : query.openBefore?.getTime();
    const out: VenueCandle[] = [];
    for (const p of this.prints.get(market.symbol) ?? []) {
      const openMs = Math.floor(p.tradedAt.getTime() / stepMs) * stepMs;
      if (sinceMs !== undefined && openMs < sinceMs) continue;
      if (beforeMs !== undefined && openMs >= beforeMs) continue;
      if (!this.kept('candles', market.symbol, p.tradedAt)) continue;
      const last = out[out.length - 1];
      if (last && last.openAt.getTime() === openMs)
        out[out.length - 1] = {
          ...last,
          highPrice: max(last.highPrice, p.price),
          lowPrice: min(last.lowPrice, p.price),
          closePrice: p.price,
          baseVolume: add(last.baseVolume, p.amount),
        };
      else
        out.push({
          openAt: new Date(openMs),
          openPrice: p.price,
          highPrice: p.price,
          lowPrice: p.price,
          closePrice: p.price,
          baseVolume: p.amount,
        });
    }
    return this.asOf(out.slice(-Math.min(limit, CANDLE_READ_MAX)));
  }

  testSeedPrints(
    symbol: string,
    entries: readonly { readonly tradedAt: Date; readonly price: Amount; readonly amount: Amount; readonly takerSide: 'buy' | 'sell' }[],
  ): number {
    const market = this.market(symbol);
    const nowMs = this.clock().getTime();
    const prints = [...(this.prints.get(market.symbol) ?? [])];
    for (const entry of entries) {
      if (entry.tradedAt.getTime() > nowMs) refuse(this.venue.id, 'venue_rejected', 'TEST print time cannot be in the future');
      if (compare(entry.price, ZERO) <= 0 || compare(entry.amount, ZERO) <= 0)
        refuse(this.venue.id, 'venue_rejected', 'TEST print price and amount must be above zero');
      this.printCounter += 1;
      prints.push({
        tradeId: `test-print-${this.printCounter}`,
        symbol: market.symbol,
        price: entry.price,
        amount: entry.amount,
        takerSide: entry.takerSide,
        tradedAt: entry.tradedAt,
      });
    }
    prints.sort((a, b) => a.tradedAt.getTime() - b.tradedAt.getTime());
    if (prints.length > PRINTS_KEPT) prints.splice(0, prints.length - PRINTS_KEPT);
    this.prints.set(market.symbol, prints);
    this.bumpBook(market.symbol);
    return entries.length;
  }

  async book(symbol: string, depth: number): Promise<AsOf<VenueBook>> {
    this.up();
    this.market(symbol);
    const levels = (side: 'buy' | 'sell'): VenueBookLevel[] => {
      const out: VenueBookLevel[] = [];
      const resting = this.bookOf(symbol)
        .filter((o) => o.order.side === side && o.order.remaining > ZERO)
        .sort((a, b) => (side === 'buy' ? compare(b.order.price, a.order.price) : compare(a.order.price, b.order.price)));
      for (const o of resting) {
        const last = out[out.length - 1];
        if (last && compare(last.price, o.order.price) === 0)
          out[out.length - 1] = { price: last.price, amount: add(last.amount, o.order.remaining) };
        else if (out.length < depth) out.push({ price: o.order.price, amount: o.order.remaining });
        else break;
      }
      return out;
    };
    return this.asOf({ symbol, bids: levels('buy'), asks: levels('sell'), sequence: this.bookSequence.get(symbol) ?? 1 });
  }

  async wideBook(symbol: string, figures: VenueBookFigures): Promise<AsOf<VenueBook>> {
    this.up();
    this.market(symbol);
    if (!VENUE_BOOK_FIGURES.includes(figures)) throw new RangeError(`a wide book keeps 2, 3 or 4 figures, not ${figures}`);
    const levels = (side: 'buy' | 'sell'): VenueBookLevel[] => {
      const joined = new Map<Amount, Amount>();
      for (const { order } of this.bookOf(symbol)) {
        if (order.side !== side || order.remaining <= ZERO) continue;
        const step = 10n ** BigInt(Math.max(0, String(order.price).length - figures));
        const down = (order.price / step) * step;
        // A bid is joined downwards and an ask upwards, so no level looks better than it is.
        const at = side === 'sell' && down !== order.price ? down + step : down;
        joined.set(at, add(joined.get(at) ?? ZERO, order.remaining));
      }
      return [...joined]
        .sort(([a], [b]) => (side === 'buy' ? compare(b, a) : compare(a, b)))
        .slice(0, 20)
        .map(([price, amount]) => ({ price, amount }));
    };
    return this.asOf({ symbol, bids: levels('buy'), asks: levels('sell') });
  }

  async preview(account: UserVenueAccount, intent: PlaceUserOrderIntent): Promise<AsOf<VenueOrderPreview>> {
    this.up();
    if (account.venueId !== this.venue.id)
      refuse(this.venue.id, 'venue_rejected', `account is on ${account.venueId}, not ${this.venue.id}`);
    const state = this.account(account);
    this.checkOrderOnItsFace(state, intent);
    const market = this.market(intent.symbol);
    const perp = market.kind === 'perpetual';
    const setting = perp ? state.leverage.get(market.symbol) : undefined;
    const builderFee = intent.builderFee ? { builder: intent.builderFee.builder.toLowerCase(), feeBps: intent.builderFee.feeBps } : null;
    const { lockAsset, lockAmount, closing } = this.orderLock(market, intent, setting, builderFee, state);

    const crosses = (o: OrderState) =>
      intent.side === 'buy' ? compare(o.order.price, intent.price) <= 0 : compare(o.order.price, intent.price) >= 0;
    const met = this.bookOf(market.symbol)
      .filter((o) => o.order.side !== intent.side && o.account !== state && crosses(o))
      .sort(
        (a, b) => (intent.side === 'buy' ? compare(a.order.price, b.order.price) : compare(b.order.price, a.order.price)) || a.seq - b.seq,
      );
    const waits = perp && isTriggerEntry(intent);
    const postOnly = intent.timeInForce === 'ALO';
    const refusal: VenueOrderPreview['refusal'] =
      postOnly && met.length > 0
        ? { venueId: this.venue.id, code: 'venue_rejected', detail: 'post-only order would take liquidity' }
        : null;
    const takes: Array<{ qty: Amount; price: Amount }> = waits ? [{ qty: intent.amount, price: intent.price }] : [];
    let left = refusal || waits ? ZERO : intent.amount;
    for (const maker of postOnly ? [] : met) {
      if (left === ZERO) break;
      const qty = min(left, maker.order.remaining);
      takes.push({ qty, price: maker.order.price });
      left = sub(left, qty);
    }
    const immediate = intent.type === 'market' || intent.timeInForce === 'IOC';
    const rests = left !== ZERO && !immediate ? left : ZERO;
    const role: 'maker' | 'taker' = takes.length > 0 || immediate ? 'taker' : 'maker';

    const feeInBase = market.kind === 'spot' && intent.side === 'buy';
    const feeAsset = feeInBase ? market.baseAsset : market.quoteAsset;
    const basisOf = (qty: Amount, price: Amount) => (feeInBase ? qty : mul(price, qty, QUOTE_ROUND));
    const line = (rate: (role: 'maker' | 'taker') => MaybeKnown<Amount>): MaybeKnown<VenueAssetAmount> => {
      let total = ZERO;
      for (const t of takes) {
        const r = rate('taker');
        if (!r.known) return { known: false };
        total = add(total, this.feeOn(basisOf(t.qty, t.price), r.value));
      }
      if (rests !== ZERO) {
        const r = rate('maker');
        if (!r.known) return { known: false };
        total = add(total, this.feeOn(basisOf(rests, intent.price), r.value));
      }
      return { known: true, value: { asset: feeAsset, amount: total } };
    };
    const against = intent.side === 'sell' ? 'floor' : 'ceil';
    const filled = takes.reduce((a, t) => add(a, t.qty), ZERO);
    const notional = takes.reduce((a, t) => add(a, mul(t.price, t.qty, against)), ZERO);
    const fill: VenueOrderPreview['fill'] = {
      known: true,
      value: { amount: filled, averagePrice: filled === ZERO ? null : div(notional, filled, against) },
    };
    const rates = this.ratesOf(state, market);
    const venueFee = line((r) => (r === 'maker' ? rates.makerFeeBps : rates.takerFeeBps));
    const zeroFee: MaybeKnown<Amount> = { known: true, value: ZERO };
    const builderLine = line(() => (builderFee && !feeInBase ? { known: true, value: builderFee.feeBps } : zeroFee));

    let perpetual: VenueOrderPreview['perpetual'] = null;
    if (perp && setting) {
      const opening = sub(intent.amount, closing);
      const initialMargin = mul(this.marginPerUnit(intent, setting), opening, QUOTE_ROUND);
      const held = state.positions.get(market.symbol);
      const against = held && held.size !== ZERO && (held.side === 'long') !== (intent.side === 'buy');
      let after: PositionState | null;
      if (intent.reduceOnly) {
        after = held && compare(held.size, intent.amount) > 0 ? { ...held, size: sub(held.size, intent.amount) } : null;
      } else if (against && compare(held.size, intent.amount) > 0) {
        const size = sub(held.size, intent.amount);
        after = { ...held, size, margin: sub(held.margin, div(mul(held.margin, intent.amount), held.size, QUOTE_ROUND)) };
      } else if (against) {
        after =
          intent.amount === held.size
            ? null
            : {
                side: intent.side === 'buy' ? 'long' : 'short',
                size: sub(intent.amount, held.size),
                entryPrice: intent.price,
                margin: initialMargin,
                leverageBps: setting.leverageBps,
                marginMode: setting.marginMode,
              };
      } else if (held && held.size !== ZERO) {
        const size = add(held.size, intent.amount);
        after = {
          ...held,
          size,
          entryPrice: div(add(mul(held.entryPrice, held.size), mul(intent.price, intent.amount)), size, QUOTE_ROUND),
          margin: add(held.margin, initialMargin),
        };
      } else {
        after = {
          side: intent.side === 'buy' ? 'long' : 'short',
          size: intent.amount,
          entryPrice: intent.price,
          margin: initialMargin,
          leverageBps: setting.leverageBps,
          marginMode: setting.marginMode,
        };
      }
      let riskTier: NonNullable<VenueOrderPreview['perpetual']>['riskTier'] = null;
      if (market.marginTiers?.length) {
        const orderSide = intent.side === 'buy' ? 'long' : 'short';
        const same = held && held.size !== ZERO && held.side === orderSide;
        const current = same ? market.marginTiers.indexOf(tierOf(market.marginTiers, mul(held.size, held.entryPrice, 'ceil'))) + 1 : null;
        if (intent.reduceOnly) {
          const tier = market.marginTiers[(current ?? 1) - 1] ?? market.marginTiers[0];
          if (tier) {
            riskTier = {
              current,
              projected: current ?? 1,
              maxLeverageBps: tier.maxLeverageBps,
              maintenanceRate: tier.maintenanceRate,
              confirmRequired: false,
            };
          }
        } else {
          const notional = mul(add(same ? held.size : ZERO, opening), intent.price, 'ceil');
          const tier = tierOf(market.marginTiers, notional);
          const projected = market.marginTiers.indexOf(tier) + 1;
          riskTier = {
            current,
            projected,
            maxLeverageBps: tier.maxLeverageBps,
            maintenanceRate: tier.maintenanceRate,
            confirmRequired: projected > (current ?? 1),
          };
        }
      }
      perpetual = {
        leverageBps: setting.leverageBps,
        marginMode: setting.marginMode,
        initialMargin: { known: true, value: initialMargin },
        liquidationPrice: after ? this.liquidationPrice(market, after) : { known: false },
        riskTier,
      };
    }

    return this.asOf({
      symbol: market.symbol,
      kind: market.kind,
      lock: { asset: lockAsset, amount: lockAmount },
      refusal,
      role,
      venueFee,
      builderFee: builderLine,
      rates,
      fill,
      perpetual,
      ...(waits ? { atTrigger: { holds: { known: true, value: ZERO } as const } } : {}),
    });
  }

  async prepare(account: UserVenueAccount, signer: VenueSigner, intent: VenueIntent, landBy?: Date): Promise<PreparedVenueAction> {
    return this.prepareAction({ account, signer, intent, landBy }, 'signed');
  }

  private prepareAction(
    action: { readonly account: UserVenueAccount; readonly signer: VenueSigner; readonly intent: VenueIntent; readonly landBy?: Date },
    to: 'signed' | 'unsigned',
  ): PreparedVenueAction {
    const { account, signer, intent, landBy } = action;
    this.up();
    if (landBy && !(landBy.getTime() > this.clock().getTime()))
      refuse(this.venue.id, 'venue_rejected', 'an action must expire after it is prepared');
    this.validate(account, signer, intent);
    const entry = intent.kind === 'place_orders' ? entryWithExitsOf(intent.orders)?.entry : undefined;
    const cloid =
      intent.kind === 'place_order' || intent.kind === 'cancel_order'
        ? venueClientOrderId(this.venue.id, intent.clientOrderKey)
        : intent.kind === 'replace_order'
          ? venueClientOrderId(this.venue.id, intent.order.clientOrderKey)
          : intent.kind === 'amend_order' || intent.kind === 'move_trigger'
            ? intent.venueClientOrderId
            : entry
              ? venueClientOrderId(this.venue.id, entry.clientOrderKey)
              : null;
    const builderFee: PreparedVenueAction['builderFee'] =
      intent.kind === 'place_order' && intent.builderFee
        ? { builder: intent.builderFee.builder.toLowerCase(), feeBps: intent.builderFee.feeBps }
        : null;

    this.lastNonce = Math.max(this.lastNonce + 1, this.clock().getTime() * 1000);
    const nonce = String(this.lastNonce);
    const signedExpiryMs = landBy?.getTime();
    const typedData = buildTypedData({ venueId: this.venue.id, account, signer, intent, nonce, signedExpiryMs }, this.chainId);
    return {
      venueId: this.venue.id,
      account,
      signer,
      intent,
      nonce,
      venueClientOrderId: cloid,
      typedData,
      digest: to === 'signed' ? digestOf(typedData) : `unsigned:${nonce}`,
      builderFee,
      preparedAt: this.clock(),
      expiresAtMs: signedExpiryMs ?? nonceExpiresAtMs(nonce),
      ...(signedExpiryMs === undefined ? {} : { signedExpiryMs }),
    };
  }

  private validate(account: UserVenueAccount, signer: VenueSigner, intent: VenueIntent): void {
    if (account.venueId !== this.venue.id)
      refuse(this.venue.id, 'venue_rejected', `account is on ${account.venueId}, not ${this.venue.id}`);
    assertSignerMaySign(account, signer, intent);
    const state = this.account(account);
    if (signer.role === 'agent' && !this.agentLive(state, signer.address)) {
      refuse(this.venue.id, 'signer_not_authorised', `${signer.address.toLowerCase()} is not an approved, unexpired agent on this account`);
    }
    if (account.subAccount !== null && intent.kind !== 'withdraw') this.subAccountOf(account.owner, account.subAccount);
    this.refuseDuringLiquidation(state, intent);
    switch (intent.kind) {
      case 'place_orders': {
        const group = Array.isArray(intent.orders) ? entryWithExitsOf(intent.orders) : null;
        if (group) {
          if (!takesExitsWithEntry(this.venue)) refuse(this.venue.id, 'not_offered', 'a trigger order is signed on its own');
          const problem = entryWithExitsProblem(group);
          if (problem) refuse(this.venue.id, 'not_offered', problem);
          for (const order of intent.orders) this.validate(account, signer, { ...order, parentClientOrderKey: null });
          return;
        }
        const most = ordersTakenTogether(this.venue);
        if (most < 2)
          refuse(this.venue.id, 'not_offered', `${this.venue.displayName} takes one order per signature: sign each order on its own`);
        if (!Array.isArray(intent.orders) || intent.orders.length < 2)
          refuse(this.venue.id, 'venue_rejected', 'orders signed together are at least two');
        if (intent.orders.length > most)
          refuse(this.venue.id, 'not_offered', `${this.venue.displayName} takes at most ${most} orders in one signed action`);
        const keys = new Set(intent.orders.map((o) => o.clientOrderKey));
        if (keys.size !== intent.orders.length)
          refuse(this.venue.id, 'venue_rejected', 'each order signed together has its own client order key');
        for (const order of intent.orders) {
          if (order?.kind !== 'place_order') refuse(this.venue.id, 'venue_rejected', 'only orders are signed together');
          if (order.trigger || order.parentClientOrderKey) refuse(this.venue.id, 'not_offered', 'a trigger order is signed on its own');
          this.validate(account, signer, order);
        }
        return;
      }
      case 'place_order': {
        this.checkOrderOnItsFace(state, intent);
        venueClientOrderId(this.venue.id, intent.clientOrderKey);
        if (intent.builderFee) {
          if (compare(intent.builderFee.feeBps, ZERO) < 0) refuse(this.venue.id, 'venue_rejected', 'a builder fee cannot be negative');
          const cap = this.builderFeeCap(intent.symbol);
          if (cap !== null && compare(intent.builderFee.feeBps, cap) > 0) {
            refuse(
              this.venue.id,
              'builder_fee_above_cap',
              `${intent.symbol} caps a builder fee at ${formatAmount(cap)} bps; the order carries more`,
            );
          }
          const approved = state.builderApprovals.get(intent.builderFee.builder.toLowerCase()) ?? ZERO;
          if (this.builderApplies(intent) && compare(approved, intent.builderFee.feeBps) < 0) {
            refuse(
              this.venue.id,
              'builder_fee_not_approved',
              `this account has approved ${approved} bps for the builder; the order carries more`,
            );
          }
        }
        return;
      }
      case 'update_leverage':
        this.checkLeverageOnItsFace(intent.symbol, intent.leverageBps, intent.marginMode);
        return;
      case 'update_isolated_margin': {
        const market = this.market(intent.symbol);
        if (market.kind !== 'perpetual') refuse(this.venue.id, 'not_offered', `${intent.symbol} is spot: it has no position margin`);
        const position = this.openIsolated(state, intent.symbol);
        if (intent.direction === 'remove') this.checkRemovable(position, intent.amount);
        return;
      }
      case 'withdraw':
        if (compare(intent.amount, ZERO) <= 0) refuse(this.venue.id, 'venue_rejected', 'a withdrawal must be positive');
        if (account.subAccount !== null) {
          refuse(this.venue.id, 'not_offered', 'a withdrawal from a sub-account is not offered: move the funds to the main account first');
        }
        return;
      case 'approve_builder_fee':
        if (compare(intent.maxFeeBps, ZERO) < 0) refuse(this.venue.id, 'venue_rejected', 'a builder fee approval cannot be negative');
        this.checkApprovalPlace(state, intent.builder, intent.maxFeeBps);
        return;
      case 'amend_order': {
        if (!this.venue.amendsInPlace)
          refuse(this.venue.id, 'not_offered', `${this.venue.displayName} does not amend in place: cancel and replace the order`);
        const resting = this.restingOrder(state, intent.symbol, intent.venueClientOrderId);
        if (compare(intent.price, resting.order.price) !== 0)
          refuse(this.venue.id, 'not_offered', 'a new price is not an amend in place: cancel and replace the order');
        if (compare(intent.amount, ZERO) <= 0) refuse(this.venue.id, 'venue_rejected', 'the amount left must be positive');
        if (compare(intent.amount, resting.order.remaining) >= 0)
          refuse(this.venue.id, 'not_offered', `${this.venue.displayName} amends in place only to lower the amount left`);
        this.checkOrderOnItsFace(state, {
          kind: 'place_order',
          symbol: intent.symbol,
          side: resting.order.side,
          type: resting.order.type,
          amount: intent.amount,
          price: intent.price,
          timeInForce: resting.order.timeInForce,
          reduceOnly: resting.order.reduceOnly,
          clientOrderKey: 'amend:check',
          builderFee: null,
        });
        return;
      }
      case 'move_trigger': {
        if (!this.venue.movesTriggersInPlace)
          refuse(
            this.venue.id,
            'not_offered',
            `${this.venue.displayName} does not move a stop or target in place: cancel and place it again`,
          );
        const resting = this.restingOrder(state, intent.symbol, intent.venueClientOrderId);
        const trigger = resting.order.trigger;
        if (!trigger || trigger.state !== 'waiting')
          refuse(this.venue.id, 'not_offered', 'only a waiting stop or take profit moves in place: this order is not one');
        const market = this.market(intent.symbol);
        if (compare(intent.triggerPrice, ZERO) <= 0 || compare(intent.price, ZERO) <= 0)
          refuse(this.venue.id, 'venue_rejected', 'a trigger price and its order price must be above zero');
        if (intent.triggerPrice % market.tickSize !== ZERO || intent.price % market.tickSize !== ZERO)
          refuse(this.venue.id, 'venue_rejected', `the trigger price is not a multiple of the tick size on ${market.symbol}`);
        this.checkRealVenuePrice(market.symbol, intent.triggerPrice, ' trigger');
        this.checkRealVenuePrice(market.symbol, intent.price);
        const now = this.sourcePrice(market.symbol, trigger.source);
        const moved: VenueTrigger = { price: intent.triggerPrice, source: trigger.source, role: trigger.role };
        if (now !== null && crossed(resting.order.side, moved, now)) {
          const want = (trigger.role === 'take_profit') === (resting.order.side === 'sell') ? 'above' : 'below';
          refuse(
            this.venue.id,
            'venue_rejected',
            `a ${trigger.role === 'take_profit' ? 'take profit' : 'stop loss'} on this side must trigger ${want} the ${trigger.source} price ${formatAmount(now)}: this one would fire at once`,
          );
        }
        return;
      }
      case 'replace_order': {
        if (intent.order?.kind !== 'place_order') refuse(this.venue.id, 'venue_rejected', 'a replacement is an order');
        if (intent.order.symbol !== intent.symbol)
          refuse(this.venue.id, 'venue_rejected', 'the replacement is on the market of the order it replaces');
        if (intent.order.trigger || intent.order.parentClientOrderKey)
          refuse(this.venue.id, 'not_offered', 'a trigger order is not placed as a replacement');
        if (venueClientOrderId(this.venue.id, intent.order.clientOrderKey) === intent.venueClientOrderId)
          refuse(this.venue.id, 'venue_rejected', 'the replacement has a client id of its own');
        if (this.venue.replacesCarryBuilderFee === false && intent.order.builderFee)
          refuse(this.venue.id, 'not_offered', 'a replacement carries no builder fee on this venue');
        this.market(intent.symbol);
        this.validate(account, signer, intent.order);
        return;
      }
      case 'cancel_orders': {
        const most = cancelsTakenTogether(this.venue);
        if (most < 1) refuse(this.venue.id, 'not_offered', `${this.venue.displayName} cancels one order per signature`);
        if (!Array.isArray(intent.orders) || intent.orders.length < 1)
          refuse(this.venue.id, 'venue_rejected', 'a batch cancel names at least one order');
        if (intent.orders.length > most)
          refuse(this.venue.id, 'not_offered', `${this.venue.displayName} cancels at most ${most} orders in one signed action`);
        const ids = new Set(intent.orders.map((o) => o?.venueClientOrderId));
        if (ids.size !== intent.orders.length) refuse(this.venue.id, 'venue_rejected', 'each order in a batch cancel is named once');
        for (const o of intent.orders) {
          if (typeof o?.venueClientOrderId !== 'string' || o.venueClientOrderId === '')
            refuse(this.venue.id, 'venue_rejected', 'each order in a batch cancel is named by its client id');
          this.market(o.symbol);
        }
        return;
      }
      case 'cancel_order':
        this.market(intent.symbol);
        venueClientOrderId(this.venue.id, intent.clientOrderKey);
        return;
      case 'schedule_cancel': {
        const offered = this.venue.scheduledCancel;
        if (!offered) refuse(this.venue.id, 'not_offered', `${this.venue.displayName} offers no scheduled cancel`);
        if (!Number.isSafeInteger(intent.timeoutSec) || intent.timeoutSec < 0)
          refuse(this.venue.id, 'venue_rejected', 'a scheduled cancel names its timeout in whole seconds');
        if (intent.time === null) {
          if (intent.timeoutSec !== 0) refuse(this.venue.id, 'venue_rejected', 'removing a scheduled cancel has timeout 0');
          return;
        }
        const at = new Date(intent.time);
        if (typeof intent.time !== 'string' || Number.isNaN(at.getTime()))
          refuse(this.venue.id, 'venue_rejected', 'a scheduled cancel names its time');
        const lead = at.getTime() - this.clock().getTime();
        if (lead < offered.minLeadMs)
          refuse(
            this.venue.id,
            'venue_rejected',
            `a scheduled cancel must be at least ${offered.minLeadMs / 1000} seconds ahead; this one is ${Math.max(0, Math.floor(lead / 1000))}`,
          );
        return;
      }
      case 'approve_agent':
        this.checkAgentApproval(account, state, intent.agentAddress, intent.agentName, intent.validUntil);
        return;
      case 'revoke_agent':
        if (!state.agents.has(intent.agentAddress.toLowerCase())) {
          refuse(this.venue.id, 'venue_rejected', `${intent.agentAddress.toLowerCase()} is not an agent on this account`);
        }
        return;
      case 'create_sub_account': {
        const name = intent.name.trim();
        if (name === '') refuse(this.venue.id, 'venue_rejected', 'a sub-account needs a name');
        for (const existing of state.subAccounts.values()) {
          if (existing.name === name) refuse(this.venue.id, 'venue_rejected', `this owner already has a sub-account named "${name}"`);
        }
        return;
      }
      case 'sub_account_transfer':
        this.subAccountOf(account.owner, intent.subAccount);
        return;
      case 'usd_send':
        this.checkSend(state, intent);
        return;
      case 'spot_perps_transfer': {
        if (state.mode !== 'standard')
          refuse(
            this.venue.id,
            'venue_rejected',
            `the account is in ${state.mode} mode, which holds one balance for each asset: there is nothing to move between spot and perps`,
          );
        if (intent.asset !== 'USDC') refuse(this.venue.id, 'venue_rejected', 'only USDC moves between perps and spot');
        const fromSpot = intent.direction === 'spot_to_perps';
        const free = (fromSpot ? state.spot : state.balances).get(intent.asset)?.free ?? ZERO;
        if (compare(intent.amount, free) > 0)
          refuse(
            this.venue.id,
            'insufficient_balance',
            `${fromSpot ? 'spot' : 'perps'} holds ${formatAmount(free)} ${intent.asset} free; ${formatAmount(intent.amount)} is more than that`,
          );
        return;
      }
      case 'set_account_mode': {
        if (intent.mode === state.mode) refuse(this.venue.id, 'venue_rejected', `the account is already in ${intent.mode} mode`);
        if ([...state.orders.values()].some(isLive))
          refuse(this.venue.id, 'venue_rejected', 'TEST rule: cancel every open order before the account mode changes');
        if (intent.mode === 'portfolio_margin') {
          if (account.subAccount !== null) refuse(this.venue.id, 'not_offered', 'portfolio margin is set on the main account');
          const rule = this.portfolioRuleOf(account);
          if (!rule.eligible) refuse(this.venue.id, 'venue_rejected', `not eligible for portfolio margin: ${rule.blocking.join('; ')}`);
        }
        return;
      }
      case 'set_position_mode': {
        const market = this.market(intent.symbol);
        if (market.kind !== 'perpetual') refuse(this.venue.id, 'not_offered', `${intent.symbol} is spot: it has no position mode`);
        if (!positionModesOf(this.venue).includes(intent.mode))
          refuse(this.venue.id, 'not_offered', `${this.venue.displayName} offers no ${modeName(intent.mode)} mode`);
        if (this.modeOf(state, intent.symbol) === intent.mode)
          refuse(this.venue.id, 'venue_rejected', `${intent.symbol} is already in ${modeName(intent.mode)} mode on this account`);
        const held = state.positions.get(intent.symbol);
        if (held && held.size !== ZERO)
          refuse(
            this.venue.id,
            'venue_rejected',
            `the position mode of ${intent.symbol} can't change while a position is open on it: this account holds ${held.side} ${formatAmount(held.size)} ${intent.symbol}. Close it first`,
          );
        if ([...state.orders.values()].some((o) => isLive(o) && o.order.symbol === intent.symbol))
          refuse(
            this.venue.id,
            'venue_rejected',
            `the position mode of ${intent.symbol} can't change while an order rests on it: cancel this account's open ${intent.symbol} orders first`,
          );
        return;
      }
      case 'move_position': {
        if (!this.venue.positionMoves)
          refuse(this.venue.id, 'not_offered', `${this.venue.displayName} moves no open position between accounts`);
        this.subAccountOf(account.owner, intent.subAccount);
        const market = this.market(intent.symbol);
        if (market.marginAccount)
          refuse(this.venue.id, 'not_offered', `${intent.symbol} keeps its margin with its deployer: a position on it is not moved`);
        const into = intent.direction === 'into_sub_account';
        const subState = this.account({ venueId: this.venue.id, owner: state.owner, subAccount: intent.subAccount });
        const [from, to] = into ? [state, subState] : [subState, state];
        const moving = from.positions.get(intent.symbol);
        if (!moving || moving.size === ZERO)
          refuse(
            this.venue.id,
            'venue_rejected',
            `the ${into ? 'main account' : 'sub-account'} holds no open ${intent.symbol} position to move`,
          );
        const there = to.positions.get(intent.symbol);
        if (there && there.size !== ZERO)
          refuse(
            this.venue.id,
            'venue_rejected',
            `the ${into ? 'sub-account' : 'main account'} already holds a ${intent.symbol} position: two positions on one contract are not merged by a move`,
          );
        for (const s of [from, to]) {
          if ([...s.orders.values()].some((o) => isLive(o) && o.order.symbol === intent.symbol))
            refuse(
              this.venue.id,
              'venue_rejected',
              `a position moves only while no order rests on ${intent.symbol} on either account: cancel the open ${intent.symbol} orders first`,
            );
          if (s.liquidations.some((l) => l.symbol === intent.symbol && l.state === 'in_progress'))
            refuse(this.venue.id, 'venue_rejected', `${intent.symbol} is being liquidated: its position is not moved until that is done`);
        }
        if (this.modeOf(from, intent.symbol) !== this.modeOf(to, intent.symbol))
          refuse(this.venue.id, 'venue_rejected', `the two accounts hold ${intent.symbol} in different position modes`);
        return;
      }
      case 'staking_transfer':
      case 'staking_delegate': {
        if (intent.asset !== TEST_STAKING.asset)
          refuse(this.venue.id, 'venue_rejected', `${this.venue.displayName} stakes ${TEST_STAKING.asset} only`);
        this.settleUnstaking(state);
        const staking = state.staking;
        if (intent.kind === 'staking_transfer') {
          if (intent.direction === 'to_staking') {
            const free = state.balances.get(intent.asset)?.free ?? ZERO;
            if (compare(intent.amount, free) > 0)
              refuse(
                this.venue.id,
                'insufficient_balance',
                `the spot balance holds ${formatAmount(free)} ${intent.asset} free; ${formatAmount(intent.amount)} is more than that`,
              );
            return;
          }
          if (compare(intent.amount, staking.staked) > 0)
            refuse(
              this.venue.id,
              'insufficient_balance',
              `the staking balance holds ${formatAmount(staking.staked)} ${intent.asset} not delegated; ${formatAmount(intent.amount)} is more than that`,
            );
          return;
        }
        const validator = this.validatorOf(intent.validator);
        if (intent.direction === 'delegate') {
          if (validator.status !== 'active')
            refuse(this.venue.id, 'venue_rejected', `TEST rule: ${validator.name} is ${validator.status} and takes no new delegation`);
          if (compare(intent.amount, staking.staked) > 0)
            refuse(
              this.venue.id,
              'insufficient_balance',
              `the staking balance holds ${formatAmount(staking.staked)} ${intent.asset} not delegated; ${formatAmount(intent.amount)} is more than that`,
            );
          return;
        }
        const held = staking.delegations.get(validator.address);
        if (!held) refuse(this.venue.id, 'venue_rejected', `nothing is delegated to ${validator.name}`);
        if (held.lockUpEndsAt.getTime() > this.clock().getTime())
          refuse(
            this.venue.id,
            'venue_rejected',
            `the delegation to ${validator.name} is locked until ${held.lockUpEndsAt.toISOString()}; it cannot be undelegated before then`,
          );
        if (compare(intent.amount, held.amount) > 0)
          refuse(
            this.venue.id,
            'insufficient_balance',
            `${formatAmount(held.amount)} ${intent.asset} is delegated to ${validator.name}; ${formatAmount(intent.amount)} is more than that`,
          );
        return;
      }
      case 'vault_transfer': {
        const vault = this.vaultOf(intent.vault);
        if (intent.asset !== vault.asset) refuse(this.venue.id, 'venue_rejected', `${vault.name} takes ${vault.asset} only`);
        if (intent.direction === 'deposit') {
          const free = state.balances.get(intent.asset)?.free ?? ZERO;
          if (compare(intent.amount, free) > 0)
            refuse(
              this.venue.id,
              'insufficient_balance',
              `the account holds ${formatAmount(free)} ${intent.asset} free; ${formatAmount(intent.amount)} is more than that`,
            );
          return;
        }
        const position = state.vaults.get(vault.address);
        if (!position) refuse(this.venue.id, 'venue_rejected', `the account holds nothing in ${vault.name}`);
        if (position.lockUpEndsAt.getTime() > this.clock().getTime())
          refuse(
            this.venue.id,
            'venue_rejected',
            `the lock-up on this position in ${vault.name} ends at ${position.lockUpEndsAt.toISOString()}; nothing can be withdrawn before then`,
          );
        if (compare(intent.amount, position.equity) > 0)
          refuse(
            this.venue.id,
            'insufficient_balance',
            `the position in ${vault.name} is worth ${formatAmount(position.equity)} ${vault.asset}; ${formatAmount(intent.amount)} is more than that`,
          );
        return;
      }
      case 'market_margin_transfer': {
        const rule = this.marginAccountOf(intent.symbol);
        if (intent.asset !== rule.collateralAsset)
          refuse(this.venue.id, 'venue_rejected', `${rule.name} takes ${rule.collateralAsset} only, as its deployer set it`);
        if (compare(intent.amount, ZERO) <= 0) refuse(this.venue.id, 'venue_rejected', 'a margin transfer must be positive');
        return;
      }
    }
  }

  private marginAccountOf(symbol: string): UserVenueMarginAccountRule {
    const market = this.market(symbol);
    if (!market.marginAccount)
      refuse(
        this.venue.id,
        'not_offered',
        `${symbol} has no margin account of its own on ${this.venue.displayName}: it uses the main account`,
      );
    return market.marginAccount;
  }

  private subAccountOf(owner: string, id: string): UserVenueSubAccount {
    const main = this.account({ venueId: this.venue.id, owner, subAccount: null });
    const sub = main.subAccounts.get(id);
    if (!sub) refuse(this.venue.id, 'unknown_sub_account', `no sub-account ${id} under ${owner.toLowerCase()}`);
    return sub;
  }

  private checkAgentApproval(
    account: UserVenueAccount,
    state: AccountState,
    agentAddress: string,
    agentName: string,
    validUntil: Date | null,
  ): void {
    const address = agentAddress.toLowerCase();
    if (state.retiredAgents.has(address)) {
      refuse(
        this.venue.id,
        'venue_rejected',
        `agent ${address} was revoked or replaced on this account and is never approved again: use a new key`,
      );
    }
    if (address === state.owner) refuse(this.venue.id, 'venue_rejected', 'the owner wallet cannot be its own agent');
    if (validUntil !== null) {
      const now = this.clock().getTime();
      if (validUntil.getTime() <= now) refuse(this.venue.id, 'venue_rejected', 'an agent expiry must be in the future');
      if (validUntil.getTime() > now + MAX_AGENT_VALIDITY_MS) {
        refuse(this.venue.id, 'venue_rejected', 'an agent expiry is at most 180 days ahead');
      }
    }
    const name = agentName.trim();
    if (name === '') return;
    const longest = validUntil === null ? MAX_AGENT_NAME_LENGTH : MAX_AGENT_NAME_LENGTH_WITH_EXPIRY;
    if (name.length > longest) {
      refuse(
        this.venue.id,
        'venue_rejected',
        `an agent name is at most ${longest} characters${validUntil === null ? '' : ' with an expiry'}: "${name}" has ${name.length}`,
      );
    }
    const named = [...state.agents.values()].filter(
      (a) => a.name.trim() !== '' && a.address !== address && this.agentLive(state, a.address),
    );
    if (named.some((a) => a.name.trim() === name)) return;
    const limit = account.subAccount === null ? MAX_NAMED_AGENTS_MAIN : MAX_NAMED_AGENTS_SUB;
    if (named.length >= limit) {
      refuse(this.venue.id, 'venue_rejected', `at most ${limit} named agents on this account: revoke one first`);
    }
  }

  async submit(prepared: PreparedVenueAction, signature: VenueSignature): Promise<VenueSubmitOutcome> {
    this.up();
    assertSignatureMatches(prepared, signature);
    const typedData = buildTypedData({ ...prepared, venueId: this.venue.id }, this.chainId);
    const digest = digestOf(typedData);
    if (digest.toLowerCase() !== prepared.digest.toLowerCase()) {
      refuse(this.venue.id, 'signature_mismatch', 'the prepared action does not match its own digest');
    }
    const recovered = await recoverSigner(typedData, signature.signature);
    if (recovered !== prepared.signer.address.toLowerCase()) {
      refuse(
        this.venue.id,
        'signature_mismatch',
        `the signature was made by ${recovered ?? 'no valid key'}, not ${prepared.signer.address.toLowerCase()}`,
      );
    }
    return this.applySigned(prepared, { digest, recovered });
  }

  testApplyUnsigned(account: UserVenueAccount, signer: VenueSigner, intent: VenueIntent): VenueSubmitOutcome {
    const prepared = this.prepareAction({ account, signer, intent }, 'unsigned');
    return this.applySigned(prepared, { digest: prepared.digest, recovered: signer.address.toLowerCase() }, false);
  }

  private applySigned(
    prepared: PreparedVenueAction,
    signed: { readonly digest: string; readonly recovered: string | null },
    lagCancel = true,
  ): VenueSubmitOutcome {
    const { digest, recovered } = signed;
    const key = accountKey(prepared.account);
    const byNonce = this.submitted.get(key) ?? new Map<string, SubmittedRecord>();
    this.submitted.set(key, byNonce);
    const seen = byNonce.get(prepared.nonce);
    if (seen) {
      if (seen.digest !== digest) return { definite: false, reason: 'already_submitted' };
      return seen.outcome;
    }
    if (this.clock().getTime() >= nonceExpiresAtMs(prepared.nonce)) {
      return {
        definite: true,
        accepted: false,
        refusal: { venueId: this.venue.id, code: 'nonce_rejected', detail: "the nonce is outside the venue's window" },
        asOf: this.clock(),
      };
    }
    if (prepared.signedExpiryMs !== undefined && this.clock().getTime() >= prepared.signedExpiryMs) {
      return {
        definite: true,
        accepted: false,
        refusal: { venueId: this.venue.id, code: 'venue_rejected', detail: 'the action arrived after its signed expiry' },
        asOf: this.clock(),
      };
    }

    this.actionsOf(prepared.account).actionsToday += 1;
    const outcome = this.apply(prepared, lagCancel);
    this.runTriggers();
    this.assertNoNegativeBalance();
    const placedKeys =
      prepared.intent.kind === 'place_order'
        ? outcome.definite && outcome.accepted
          ? [prepared.intent.clientOrderKey]
          : []
        : prepared.intent.kind === 'place_orders' && outcome.definite && outcome.accepted
          ? prepared.intent.orders.filter((_, i) => outcome.legs?.[i]?.accepted).map((o) => o.clientOrderKey)
          : prepared.intent.kind === 'replace_order' && outcome.definite && outcome.accepted && outcome.legs?.[1]?.accepted
            ? [prepared.intent.order.clientOrderKey]
            : [];
    if (placedKeys.length > 0 && recovered) {
      const signers = this.orderSigners.get(key) ?? new Map<string, VenueSigner>();
      this.orderSigners.set(key, signers);
      for (const clientOrderKey of placedKeys) {
        const cloid = venueClientOrderId(this.venue.id, clientOrderKey);
        if (!signers.has(cloid)) signers.set(cloid, { role: prepared.signer.role, address: recovered });
      }
    }
    byNonce.set(prepared.nonce, { digest, outcome });
    if (this.switches.loseAnswers > 0) {
      this.switches.loseAnswers -= 1;
      return { definite: false, reason: 'timeout' };
    }
    const lost = this.lostAnswers.get(key) ?? 0;
    if (lost > 0) {
      this.lostAnswers.set(key, lost - 1);
      return { definite: false, reason: 'timeout' };
    }
    return outcome;
  }

  async balances(account: UserVenueAccount): Promise<AsOf<readonly UserVenueBalance[]>> {
    this.up();
    const state = this.account(account);
    this.settleUnstaking(state);
    const assets = new Set([...state.balances.keys(), ...state.deficits.keys()]);
    const list = [...assets]
      .sort((a, b) => a.localeCompare(b))
      .map((asset) => {
        const b = state.balances.get(asset) ?? { free: ZERO, locked: ZERO };
        const free = sub(b.free, state.deficits.get(asset) ?? ZERO);
        const lockedBy = this.lockSplit(state, asset, b.locked);
        const positions = lockedBy ? this.marginPositions(state, asset) : [];
        return {
          asset,
          free,
          locked: b.locked,
          total: add(free, b.locked),
          ...(lockedBy ? { lockedBy } : {}),
          ...(lockedBy && positions.length > 0 ? { marginFor: { amount: lockedBy.margin, positions } } : {}),
        };
      });
    return this.asOf(list);
  }

  private marginPositions(state: AccountState, asset: string): { symbol: string; side: 'long' | 'short'; margin: Amount }[] {
    const held: { symbol: string; side: 'long' | 'short'; margin: Amount }[] = [];
    for (const [symbol, p] of state.positions) {
      if (p.size === ZERO) continue;
      const market = this.market(symbol);
      if (!market.marginAccount && market.quoteAsset === asset) held.push({ symbol, side: p.side, margin: p.margin });
    }
    return held.sort((a, b) => a.symbol.localeCompare(b.symbol));
  }

  private lockSplit(state: AccountState, asset: string, locked: Amount): UserVenueLockSplit | null {
    let inOrders = ZERO;
    for (const o of state.orders.values())
      if ((o.order.status === 'open' || o.order.status === 'partially_filled') && o.marginAccount === null && o.order.lockedAsset === asset)
        inOrders = add(inOrders, o.order.locked);
    let margin = ZERO;
    for (const p of this.marginPositions(state, asset)) margin = add(margin, p.margin);
    const staking = asset === TEST_STAKING.asset ? state.staking : null;
    const staked = add(state.stakes.get(asset) ?? ZERO, staking?.staked ?? ZERO);
    const delegated = staking ? this.delegatedOf(state) : ZERO;
    let unstaking = ZERO;
    for (const p of staking?.pending ?? []) unstaking = add(unstaking, p.amount);
    const parts = add(add(add(inOrders, margin), staked), add(delegated, unstaking));
    if (compare(parts, locked) !== 0) return null;
    return delegated === ZERO && unstaking === ZERO ? { inOrders, margin, staked } : { inOrders, margin, staked, delegated, unstaking };
  }

  testStake(account: UserVenueAccount, asset: string, amount: Amount, stakeRef: string): boolean {
    this.up();
    const state = this.account(account);
    if (state.stakeRefs.has(stakeRef)) return false;
    const balance = state.balances.get(asset);
    if (compare(amount, ZERO) <= 0) throw new VenueWireError('stake amount must be above zero');
    if (!balance || compare(balance.free, amount) < 0)
      throw new VenueWireError(`stake of ${formatAmount(amount)} ${asset} is more than free`);
    balance.free = sub(balance.free, amount);
    balance.locked = add(balance.locked, amount);
    state.stakes.set(asset, add(state.stakes.get(asset) ?? ZERO, amount));
    state.stakeRefs.add(stakeRef);
    return true;
  }

  async openOrders(account: UserVenueAccount): Promise<AsOf<readonly UserVenueOrder[]>> {
    this.up();
    const state = this.account(account);
    const live = [...state.orders.values()]
      .filter((o) => o.order.status === 'open' || o.order.status === 'partially_filled')
      .map((o) => ({ seq: o.seq, order: o.order }));
    for (const [lagKey, lag] of this.cancelLag) {
      if (lag.accountKey !== state.key || lag.openOrdersPolls <= 0) continue;
      lag.openOrdersPolls -= 1;
      if (lag.openOrdersPolls === 0 && lag.byIdPolls === 0) this.cancelLag.delete(lagKey);
      live.push({ seq: lag.seq, order: lag.before });
    }
    const open = live.sort((a, b) => a.seq - b.seq).map((o) => o.order);
    return this.asOf(open);
  }

  orderSigner(account: UserVenueAccount, cloid: string): AsOf<VenueSigner | null> {
    this.up();
    return this.asOf(this.orderSigners.get(accountKey(account))?.get(cloid) ?? null);
  }

  async orderByClientId(account: UserVenueAccount, cloid: string): Promise<AsOf<UserVenueOrder | null>> {
    this.up();
    const state = this.account(account);
    const lagKey = `${state.key}:${cloid}`;
    const lag = this.cancelLag.get(lagKey);
    if (lag && lag.byIdPolls > 0) {
      lag.byIdPolls -= 1;
      if (lag.openOrdersPolls === 0 && lag.byIdPolls === 0) this.cancelLag.delete(lagKey);
      return this.asOf(lag.before);
    }
    return this.asOf(state.orders.get(cloid)?.order ?? null);
  }

  async orderHistory(account: UserVenueAccount): Promise<AsOf<readonly UserVenueOrderRecord[]>> {
    this.up();
    const list = [...this.account(account).orders.values()]
      .sort((a, b) => b.seq - a.seq)
      .map((o) => ({ order: o.order, placedAt: o.placedAt }));
    return this.asOf(list);
  }

  async fills(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueFill[]>> {
    this.up();
    return this.asOf(
      this.account(account).fills.filter((f) => f.filledAt.getTime() >= since.getTime() && this.kept('fills', f.symbol, f.filledAt)),
    );
  }

  private readonly historyFrom = new Map<string, { fills: Date | null; candles: Date | null }>();

  private kept(kind: 'fills' | 'candles', symbol: string, at: Date): boolean {
    const from = this.historyFrom.get(symbol)?.[kind];
    return !from || at.getTime() >= from.getTime();
  }

  keepHistoryFrom(
    symbol: string,
    from: { readonly fills?: Date | null; readonly candles?: Date | null },
  ): { symbol: string; fillsFrom: Date | null; candlesFrom: Date | null } {
    this.market(symbol);
    const was = this.historyFrom.get(symbol) ?? { fills: null, candles: null };
    const now = {
      fills: from.fills === undefined ? was.fills : from.fills,
      candles: from.candles === undefined ? was.candles : from.candles,
    };
    this.historyFrom.set(symbol, now);
    return { symbol, fillsFrom: now.fills, candlesFrom: now.candles };
  }

  async positions(account: UserVenueAccount): Promise<AsOf<readonly UserVenuePosition[]>> {
    this.up();
    const state = this.account(account);
    const list: UserVenuePosition[] = [];
    for (const [symbol, p] of [...state.positions.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      if (p.size === ZERO) continue;
      const market = this.market(symbol);
      const mark = this.marks.get(symbol) ?? p.entryPrice;
      list.push({
        symbol,
        side: p.side,
        size: p.size,
        entryPrice: p.entryPrice,
        markPrice: mark,
        unrealisedPnl: this.pnl(p, mark, p.size),
        marginMode: p.marginMode,
        margin: p.margin,
        leverageBps: p.leverageBps,
        liquidationPrice: this.liquidationPrice(market, p),
        maintenanceMargin: this.maintenanceOf(market, p),
      });
    }
    return this.asOf(list);
  }

  private readonly assetRoutes = new Map<string, { readonly network: string; readonly how: string }>();

  setAssetRoute(asset: string, route: { readonly network: string; readonly how: string } | null): void {
    if (!/^[A-Z0-9]{2,16}$/.test(asset)) refuse(this.venue.id, 'not_offered', `${asset} is not an asset name`);
    if (route === null) this.assetRoutes.delete(asset);
    else this.assetRoutes.set(asset, route);
  }

  async depositRoutes(): Promise<AsOf<readonly UserVenueAssetRoute[]>> {
    this.up();
    const assets = new Set<string>(this.assetRoutes.keys());
    for (const m of this.marketsBySymbol.values()) {
      assets.add(m.baseAsset);
      assets.add(m.quoteAsset);
    }
    return this.asOf(
      [...assets].sort().map((asset) => {
        const route = this.assetRoutes.get(asset);
        return { asset, network: route?.network ?? null, how: route?.how ?? null };
      }),
    );
  }

  async withdrawalTerms(asset: string, account?: UserVenueAccount): Promise<AsOf<UserVenueWithdrawalTerms>> {
    this.up();
    return this.asOf({
      asset,
      fee: this.switches.withdrawalFee,
      networkFee: this.switches.networkFee,
      arrivalSeconds: this.switches.withdrawalArrivalSeconds,
      ...(account && this.switches.fastWithdrawals !== undefined ? { fast: this.switches.fastWithdrawals } : {}),
    });
  }

  async withdrawal(account: UserVenueAccount, nonce: string): Promise<AsOf<UserVenueWithdrawal | null>> {
    this.up();
    return this.asOf(this.account(account).withdrawals.get(nonce) ?? null);
  }

  async marginChange(account: UserVenueAccount, nonce: string): Promise<AsOf<UserVenueMarginChange | null>> {
    this.up();
    return this.asOf(this.account(account).marginChanges.get(nonce) ?? null);
  }

  async feeStatus(account: UserVenueAccount | null): Promise<AsOf<VenueFeeStatus>> {
    this.up();
    const otherFees = this.switches.otherFeesUnpublished ? null : this.otherFees();
    const byTier = this.switches.ratesByTier ? { ratesByTier: true as const } : {};
    if (account === null) return this.asOf({ ...byTier, schedule: this.feeSchedule, account: null, otherFees });
    const state = this.account(account);
    const tiers = this.feeSchedule.tiers;
    const tier = tiers ? tiers[state.feeTier?.index ?? 0] : undefined;
    const rates = (kind: 'spot' | 'perpetual'): VenueFeeRates =>
      tier && (this.switches.ratesByTier || (state.feeTier?.index ?? 0) > 0) ? tier[kind] : NO_RATES;
    return this.asOf({
      ...byTier,
      schedule: this.feeSchedule,
      account: {
        tierName: tier?.name ?? null,
        volume: state.feeTier ? { known: true, value: state.feeTier.volume } : { known: false },
        spot: rates('spot'),
        perpetual: rates('perpetual'),
        tierUpdatedAt: state.feeTier?.updatedAt ?? null,
        stakingDiscount: account.subAccount === null ? this.stakingDiscountOf(state) : null,
      },
      otherFees,
    });
  }

  private otherFees(): VenueOtherFee[] {
    const fees: VenueOtherFee[] = [
      {
        kind: 'settlement',
        name: 'TEST settlement fee',
        symbol: null,
        feeBps: ZERO,
        rule: 'TEST rule: no fee is charged when the venue settles positions at a market event (a deployer’s halt or a split).',
      },
    ];
    for (const m of this.marketsBySymbol.values())
      if (m.kind === 'perpetual' && m.liquidation)
        fees.push({
          kind: 'liquidation',
          name: 'TEST liquidation fee',
          symbol: m.symbol,
          feeBps: mul(m.liquidation.feeRate, parseAmount('10000')),
          rule: m.liquidation.feeRule,
        });
    return fees;
  }

  setFeeSchedule(schedule: VenueFeeTiers): void {
    const tiers = schedule.tiers;
    if (tiers) {
      if (tiers.length === 0 || tiers[0]!.fromVolume !== ZERO) throw new Error('TEST fee tiers start with a tier from zero');
      for (let i = 1; i < tiers.length; i++)
        if (compare(tiers[i]!.fromVolume, tiers[i - 1]!.fromVolume) <= 0) throw new Error('TEST fee tiers rise in volume');
      for (const t of tiers)
        for (const r of [t.spot, t.perpetual])
          if (r.takerFeeBps.known && compare(r.takerFeeBps.value, ZERO) < 0) throw new Error('a taker rate is never below zero');
    }
    this.feeSchedule = schedule;
  }

  /** External: Hyperliquid updates fee tiers once a day. */
  updateFeeTier(owner: string): { index: number; volume: Amount; updatedAt: Date } {
    const state = this.account({ venueId: this.venue.id, owner, subAccount: null });
    const since = this.clock().getTime() - this.feeSchedule.volumeDays * 86_400_000;
    let volume = ZERO;
    for (const f of state.fills) if (f.filledAt.getTime() >= since) volume = add(volume, mul(f.price, f.amount, QUOTE_ROUND));
    let index = 0;
    for (const [i, t] of (this.feeSchedule.tiers ?? []).entries()) if (compare(volume, t.fromVolume) >= 0) index = i;
    state.feeTier = { index, volume, updatedAt: this.clock() };
    return state.feeTier;
  }

  private ratesOf(state: AccountState | null, market: SimMarketConfig): VenueFeeRates {
    const rates = this.tierRatesOf(state, market);
    const discount = state ? this.stakingTierOf(state).discountBps : 0;
    if (discount === 0) return rates;
    const off = (r: MaybeKnown<Amount>): MaybeKnown<Amount> =>
      r.known && compare(r.value, ZERO) > 0
        ? { known: true, value: div(mul(r.value, parseAmount(String(10_000 - discount))), BPS, 'floor') }
        : r;
    return { makerFeeBps: off(rates.makerFeeBps), takerFeeBps: off(rates.takerFeeBps) };
  }

  private tierRatesOf(state: AccountState | null, market: SimMarketConfig): VenueFeeRates {
    const own = { makerFeeBps: market.makerFeeBps, takerFeeBps: market.takerFeeBps };
    const index = state?.feeTier?.index ?? 0;
    const tier =
      index > 0
        ? this.feeSchedule.tiers?.[index]
        : this.switches.ratesByTier && !this.marketFeesOverridden.has(market.symbol)
          ? this.feeSchedule.tiers?.[0]
          : undefined;
    if (!tier) return own;
    const r = tier[market.kind === 'perpetual' ? 'perpetual' : 'spot'];
    return {
      makerFeeBps: r.makerFeeBps.known ? r.makerFeeBps : own.makerFeeBps,
      takerFeeBps: r.takerFeeBps.known ? r.takerFeeBps : own.takerFeeBps,
    };
  }

  private checkApprovalPlace(state: AccountState, builder: string, maxFeeBps: Amount): void {
    if (compare(maxFeeBps, ZERO) === 0 || state.builderApprovals.has(builder.toLowerCase())) return;
    const active = state.builderApprovals.size;
    if (active >= TEST_VENUE_BUILDER_APPROVAL_LIMIT)
      refuse(
        this.venue.id,
        'builder_approval_limit',
        `this account already holds ${active} active builder fee approvals, the most ${this.venue.displayName} allows at a time (${TEST_VENUE_BUILDER_APPROVAL_LIMIT})`,
      );
  }

  async builderFeeApproval(account: UserVenueAccount, builder: string): Promise<AsOf<Amount>> {
    this.up();
    return this.asOf(this.account(account).builderApprovals.get(builder.toLowerCase()) ?? ZERO);
  }

  async builderTotals(builder: string): Promise<AsOf<MaybeKnown<VenueBuilderTotals>>> {
    this.up();
    if (this.switches.builderTotalsUnknown) return this.asOf({ known: false });
    const b = builder.toLowerCase();
    const assets = [...(this.builderEarned.get(b) ?? new Map<string, Amount>()).entries()]
      .sort(([x], [y]) => x.localeCompare(y))
      .map(([asset, earned]) => ({ asset, earned, unclaimed: sub(earned, this.builderClaimed(b, asset)) }));
    return this.asOf({ known: true, value: { builder: b, assets } });
  }

  async builderClaims(builder: string): Promise<AsOf<readonly UserVenueBuilderClaim[]>> {
    this.up();
    return this.asOf([...(this.builderClaimRecord.get(builder.toLowerCase()) ?? [])]);
  }

  async builderAccountMode(builder: string): Promise<AsOf<VenueBuilderAccountMode>> {
    this.up();
    const b = builder.toLowerCase();
    const state = this.account({ venueId: this.venue.id, owner: b, subAccount: null });
    return this.asOf({
      builder: b,
      mode: state.modeTest.unreported ? { known: false } : { known: true, value: state.mode },
      required: this.switches.builderModeRequirementUnpublished
        ? { known: false }
        : { known: true, value: TEST_VENUE_BUILDER_REQUIRED_MODE },
    });
  }

  claimBuilderFees(builder: string): readonly UserVenueBuilderClaim[] {
    this.up();
    const b = builder.toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(b)) refuse(this.venue.id, 'venue_rejected', 'builder must be a 0x address');
    const made: UserVenueBuilderClaim[] = [];
    const record = this.builderClaimRecord.get(b) ?? [];
    for (const [asset, earned] of [...(this.builderEarned.get(b) ?? new Map<string, Amount>()).entries()].sort(([x], [y]) =>
      x.localeCompare(y),
    )) {
      const unclaimed = sub(earned, this.builderClaimed(b, asset));
      if (compare(unclaimed, ZERO) <= 0) continue;
      this.builderClaimCounter += 1;
      const claim = {
        claimId: `${this.claimIdPrefix}-${this.builderClaimCounter}`,
        builder: b,
        asset,
        amount: unclaimed,
        claimedAt: this.clock(),
      };
      const balance = this.balance(this.account({ venueId: this.venue.id, owner: b, subAccount: null }), asset);
      balance.free = add(balance.free, unclaimed);
      record.push(claim);
      made.push(claim);
    }
    this.builderClaimRecord.set(b, record);
    return made;
  }

  private builderClaimed(builder: string, asset: string): Amount {
    return (this.builderClaimRecord.get(builder) ?? []).filter((c) => c.asset === asset).reduce((n, c) => add(n, c.amount), ZERO);
  }

  async leverage(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueLeverage | null>> {
    this.up();
    this.market(symbol);
    const setting = this.account(account).leverage.get(symbol);
    return this.asOf(setting ? { symbol, ...setting } : null);
  }

  async leverageChange(
    account: UserVenueAccount,
    symbol: string,
    leverageBps: number,
    marginMode: VenueMarginMode,
  ): Promise<AsOf<UserVenueLeverageChange>> {
    this.up();
    const market = this.checkLeverageOnItsFace(symbol, leverageBps, marginMode);
    const p = this.account(account).positions.get(symbol);
    const open = p && p.size !== ZERO ? p : null;
    const marginNow = open ? open.margin : ZERO;
    const marginAfter = open ? this.marginAt(open, leverageBps) : ZERO;
    return this.asOf({
      symbol,
      leverageBps,
      marginMode,
      maxLeverageBps: market.maxLeverageBps,
      positionSize: open ? open.size : ZERO,
      marginNow,
      marginAfter,
      difference: sub(marginAfter, marginNow),
    });
  }

  async isolatedMargin(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueIsolatedMargin>> {
    this.up();
    const market = this.market(symbol);
    if (market.kind !== 'perpetual') refuse(this.venue.id, 'not_offered', `${symbol} is spot: it has no position margin`);
    const state = this.account(account);
    const p = this.openIsolated(state, symbol);
    const asset = market.marginAccount?.collateralAsset ?? market.quoteAsset;
    const usdc = this.lockBalance(state, market.marginAccount?.name ?? null, asset);
    const floor = this.marginAt(p, p.leverageBps);
    return this.asOf({
      symbol,
      side: p.side,
      size: p.size,
      margin: p.margin,
      minimumMargin: floor,
      removable: max(ZERO, sub(p.margin, floor)),
      free: usdc.free,
      asset,
      liquidationPrice: this.liquidationPrice(market, p),
      rule: `TEST rule: margin may be removed down to the position's entry value at its leverage (${p.leverageBps / 10_000}x)`,
    });
  }

  async positionMode(account: UserVenueAccount, symbol: string): Promise<AsOf<VenuePositionMode>> {
    this.up();
    const market = this.market(symbol);
    if (market.kind !== 'perpetual') refuse(this.venue.id, 'not_offered', `${symbol} is spot: it has no position mode`);
    return this.asOf(this.modeOf(this.account(account), symbol));
  }

  private modeOf(state: AccountState, symbol: string): VenuePositionMode {
    return state.hedged.has(symbol) ? 'hedge' : 'one_way';
  }

  async accountMode(account: UserVenueAccount): Promise<AsOf<UserVenueAccountMode>> {
    this.up();
    const state = this.actionsOf(account);
    if (state.modeTest.unreported) return this.asOf({ mode: null, spot: null, perps: null, actions: null, portfolioMargin: null });
    const standard = state.mode === 'standard';
    const spot = [...state.spot.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([asset, b]) => ({ asset, free: b.free, locked: b.locked, total: add(b.free, b.locked) }));
    return this.asOf({
      mode: state.mode,
      spot: standard ? spot : null,
      perps: standard ? (await this.balances(account)).value : null,
      actions: { usedToday: state.actionsToday, dailyLimit: this.dailyActionLimit(state.mode) },
      portfolioMargin: account.subAccount === null ? this.portfolioRuleOf(account) : null,
    });
  }

  testAccountMode(
    account: UserVenueAccount,
    set: { mode?: VenueAccountMode; actionsToday?: number; unreported?: boolean; refuseSwitch?: string | null },
  ): void {
    const state = this.account(account);
    if (set.mode !== undefined && set.mode !== state.mode) {
      if ([...state.orders.values()].some(isLive)) throw new VenueWireError('TEST: cancel the open orders before the mode changes');
      this.changeMode(state, set.mode);
    }
    if (set.actionsToday !== undefined) {
      state.actionsToday = set.actionsToday;
      state.actionsDay = this.venueDay();
    }
    if (set.unreported !== undefined) state.modeTest.unreported = set.unreported;
    if (set.refuseSwitch !== undefined) state.modeTest.refuseSwitch = set.refuseSwitch;
  }

  private vaultOf(address: string): (typeof TEST_VENUE_VAULTS)[number] & { asset: string } {
    const vault = TEST_VENUE_VAULTS.find((v) => v.address === String(address).toLowerCase());
    if (!vault) refuse(this.venue.id, 'venue_rejected', `${String(address)} is not a vault ${this.venue.displayName} lists`);
    return { ...vault, asset: 'USDC' };
  }

  async vaults(): Promise<AsOf<readonly UserVenueVault[]>> {
    this.up();
    return this.asOf(
      TEST_VENUE_VAULTS.map((v) => {
        let value = ZERO;
        for (const state of this.accounts.values()) value = add(value, state.vaults.get(v.address)?.equity ?? ZERO);
        return {
          address: v.address,
          name: v.name,
          kind: v.kind,
          leader: v.leader,
          asset: 'USDC',
          lockUpSeconds: v.lockUpSeconds,
          profitShareBps: v.profitShareBps,
          vaultValue: value,
          pastReturn: v.pastReturn,
        };
      }),
    );
  }

  async vaultHoldings(account: UserVenueAccount): Promise<AsOf<UserVenueVaultHoldings>> {
    this.up();
    if (account.subAccount !== null) refuse(this.venue.id, 'not_offered', 'vault positions are held on the main account');
    const state = this.account(account);
    const positions = [...state.vaults.entries()].map(([address, p]) => {
      const v = this.vaultOf(address);
      return { vault: address, name: v.name, asset: v.asset, equity: p.equity, lockUpEndsAt: p.lockUpEndsAt };
    });
    const accountValue = this.accountValueOf(account);
    return this.asOf({
      positions,
      accountValue: accountValue === null ? null : { asset: 'USDC', amount: accountValue },
      transfers: [...state.vaultTransfers].reverse(),
    });
  }

  private accountValueOf(account: UserVenueAccount): Amount | null {
    const state = this.account(account);
    const summary = this.summaryOf(account);
    if (summary.asset !== 'USDC') return null;
    let value = summary.equity;
    const spot = state.mode === 'standard' ? state.spot.get('USDC') : undefined;
    if (spot) value = add(value, add(spot.free, spot.locked));
    for (const p of state.vaults.values()) value = add(value, p.equity);
    return value;
  }

  private portfolioRuleOf(account: UserVenueAccount): UserVenuePortfolioMarginRule {
    const state = this.account(account);
    const value = this.accountValueOf(account);
    const blocking: string[] = [];
    if (value === null || compare(value, PORTFOLIO_MARGIN_MIN) <= 0)
      blocking.push(
        `account value ${value === null ? 'not known' : `${formatAmount(value)} USDC`} is not more than ${formatAmount(PORTFOLIO_MARGIN_MIN)} USDC`,
      );
    const positions = [...state.positions.values()].filter((p) => p.size !== ZERO).length;
    if (positions > 0) blocking.push(`${positions} open position${positions === 1 ? '' : 's'}`);
    const orders = [...state.orders.values()].filter(isLive).length;
    if (orders > 0) blocking.push(`${orders} open order${orders === 1 ? '' : 's'}`);
    return {
      rule: PORTFOLIO_MARGIN_RULE,
      minAccountValue: PORTFOLIO_MARGIN_MIN,
      asset: 'USDC',
      accountValue: value,
      blocking,
      eligible: blocking.length === 0,
    };
  }

  testVaultLockUpPassed(account: UserVenueAccount, vault: string): Date {
    const state = this.account(account);
    const v = this.vaultOf(vault);
    const held = state.vaults.get(v.address);
    if (!held) throw new VenueWireError(`TEST: the account holds nothing in ${v.name}`);
    held.lockUpEndsAt = new Date(this.clock().getTime() - 1);
    return held.lockUpEndsAt;
  }

  private validatorOf(address: string): (typeof TEST_STAKING.validators)[number] {
    const v = TEST_STAKING.validators.find((x) => x.address === String(address).toLowerCase());
    if (!v) refuse(this.venue.id, 'venue_rejected', `${String(address)} is not a validator ${this.venue.displayName} lists`);
    return v;
  }

  private settleUnstaking(state: AccountState): void {
    const now = this.clock();
    const due = state.staking.pending.filter((p) => p.arrivesAt.getTime() <= now.getTime());
    if (due.length === 0) return;
    state.staking.pending = state.staking.pending.filter((p) => p.arrivesAt.getTime() > now.getTime());
    const balance = this.balance(state, TEST_STAKING.asset);
    for (const p of due) {
      balance.locked = sub(balance.locked, p.amount);
      balance.free = add(balance.free, p.amount);
      state.staking.arrived.push({ amount: p.amount, requestedAt: p.requestedAt, arrivedAt: p.arrivesAt, nonce: p.nonce });
    }
  }

  private delegatedOf(state: AccountState): Amount {
    let total = ZERO;
    for (const d of state.staking.delegations.values()) total = add(total, d.amount);
    return total;
  }

  private stakingTierOf(state: AccountState): { counted: Amount; name: string | null; discountBps: number } {
    const counted = this.delegatedOf(state);
    let tier: { name: string; discountBps: number } | null = null;
    for (const t of TEST_STAKING.discountTiers) if (compare(counted, parseAmount(t.fromStaked)) >= 0) tier = t;
    return { counted, name: tier?.name ?? null, discountBps: tier?.discountBps ?? 0 };
  }

  private stakingDiscountOf(state: AccountState): VenueStakingDiscount {
    const tier = this.stakingTierOf(state);
    return {
      asset: TEST_STAKING.asset,
      countedStake: tier.counted,
      tierName: tier.name,
      discountBps: tier.discountBps,
      markets: [...this.marketsBySymbol.values()].map((m) => ({
        symbol: m.symbol,
        kind: m.kind,
        before: this.tierRatesOf(state, m),
        after: this.ratesOf(state, m),
      })),
    };
  }

  async staking(): Promise<AsOf<UserVenueStaking>> {
    this.up();
    return this.asOf({
      asset: TEST_STAKING.asset,
      validators: TEST_STAKING.validators.map((v) => {
        let stake = parseAmount(v.ownStake);
        for (const s of this.accounts.values()) stake = add(stake, s.staking.delegations.get(v.address)?.amount ?? ZERO);
        return { address: v.address, name: v.name, commissionBps: v.commissionBps, totalStake: stake, status: v.status };
      }),
      rewardRateBps: this.stakingTest.rewardRateUnpublished ? null : TEST_STAKING.rewardRateBps,
      discountTiers: this.stakingTest.tiersUnpublished
        ? null
        : TEST_STAKING.discountTiers.map((t) => ({
            name: t.name,
            fromStaked: parseAmount(t.fromStaked),
            discountBps: t.discountBps,
          })),
      delegationLockUpSeconds: TEST_STAKING.delegationLockUpSeconds,
      unstakingQueueSeconds: TEST_STAKING.unstakingQueueSeconds,
      maxPendingWithdrawals: TEST_STAKING.maxPendingWithdrawals,
    });
  }

  async stakingAccount(account: UserVenueAccount): Promise<AsOf<UserVenueStakingAccount>> {
    this.up();
    if (account.subAccount !== null) refuse(this.venue.id, 'not_offered', 'staking is held on the main account');
    const state = this.account(account);
    this.settleUnstaking(state);
    const s = state.staking;
    let rewards = ZERO;
    for (const r of s.rewards) rewards = add(rewards, r.amount);
    return this.asOf({
      asset: TEST_STAKING.asset,
      staked: s.staked,
      delegations: [...s.delegations.entries()].map(([validator, d]) => ({
        validator,
        name: this.validatorOf(validator).name,
        amount: d.amount,
        lockUpEndsAt: d.lockUpEndsAt,
      })),
      pending: s.pending.map((p) => ({ ...p })),
      arrived: [...s.arrived].reverse(),
      rewards: { total: rewards, recent: [...s.rewards].reverse() },
    });
  }

  testStakingPublished(set: { rewardRate?: boolean; tiers?: boolean }): void {
    if (set.rewardRate !== undefined) this.stakingTest.rewardRateUnpublished = !set.rewardRate;
    if (set.tiers !== undefined) this.stakingTest.tiersUnpublished = !set.tiers;
  }

  testStaking(
    account: UserVenueAccount,
    set: {
      passLockUp?: string;
      passQueue?: boolean;
      reward?: { validator: string; amount: Amount; rewardRef: string };
      fillPending?: Amount;
    },
  ): void {
    const state = this.account(account);
    const s = state.staking;
    const now = this.clock();
    if (set.passLockUp !== undefined) {
      const v = this.validatorOf(set.passLockUp);
      const held = s.delegations.get(v.address);
      if (!held) throw new VenueWireError(`TEST: nothing is delegated to ${v.name}`);
      held.lockUpEndsAt = new Date(now.getTime() - 1);
    }
    if (set.passQueue) {
      for (const p of s.pending) p.arrivesAt = new Date(Math.min(p.arrivesAt.getTime(), now.getTime() - 1));
      this.settleUnstaking(state);
    }
    if (set.reward && !s.rewardRefs.has(set.reward.rewardRef)) {
      const v = this.validatorOf(set.reward.validator);
      const held = s.delegations.get(v.address);
      if (!held) throw new VenueWireError(`TEST: nothing is delegated to ${v.name}`);
      if (compare(set.reward.amount, ZERO) <= 0) throw new VenueWireError('TEST: a reward must be above zero');
      held.amount = add(held.amount, set.reward.amount);
      const balance = this.balance(state, TEST_STAKING.asset);
      balance.locked = add(balance.locked, set.reward.amount);
      s.rewards.push({ validator: v.address, amount: set.reward.amount, rewardedAt: now });
      s.rewardRefs.add(set.reward.rewardRef);
    }
    if (set.fillPending !== undefined) {
      const each = set.fillPending;
      if (compare(each, ZERO) <= 0) throw new VenueWireError('TEST: a queued withdrawal must be above zero');
      while (s.pending.length < TEST_STAKING.maxPendingWithdrawals) {
        if (compare(s.staked, each) < 0) throw new VenueWireError('TEST: the staking balance does not cover the queued withdrawals');
        s.staked = sub(s.staked, each);
        s.pending.push({
          amount: each,
          requestedAt: now,
          arrivesAt: new Date(now.getTime() + TEST_STAKING.unstakingQueueSeconds * 1000),
          nonce: `test-pending-${s.pending.length + 1}-${now.getTime()}`,
        });
      }
    }
  }

  async accountSummary(account: UserVenueAccount): Promise<AsOf<UserVenueAccountSummary>> {
    this.up();
    return this.asOf(this.summaryOf(account));
  }

  async accountHistory(account: UserVenueAccount, range: UserVenueHistoryRange): Promise<AsOf<UserVenueAccountHistory>> {
    this.up();
    const state = this.account(account);
    const now = this.clock();
    const from = range === 'all' ? null : new Date(now.getTime() - HISTORY_RANGE_MS[range]);
    const inRange = (at: Date) => from === null || at.getTime() >= from.getTime();
    const { asset, equity } = this.perpEquityOf(state);

    const accountValue: UserVenueHistoryPoint[] = [];
    const before = from === null ? undefined : state.valueAtFills.filter((p) => !inRange(p.at)).at(-1);
    if (before && from) accountValue.push({ at: from, value: before.value });
    accountValue.push(...state.valueAtFills.filter((p) => inRange(p.at)), { at: now, value: equity });

    let total = ZERO;
    const pnl: UserVenueHistoryPoint[] = from === null ? [] : [{ at: from, value: ZERO }];
    for (const f of state.fills) {
      if (!inRange(f.filledAt)) continue;
      const market = this.market(f.symbol);
      if (market.kind !== 'perpetual' || market.marginAccount || market.quoteAsset !== asset || f.feeAsset !== asset) continue;
      total = sub(add(total, f.realisedPnl ?? ZERO), add(f.venueFee, f.builderFee));
      pnl.push({ at: f.filledAt, value: total });
    }
    pnl.push({ at: now, value: total });
    return this.asOf({ range, asset, accountValue: { known: true, value: accountValue }, pnl: { known: true, value: pnl } });
  }

  private perpEquityOf(state: AccountState): { asset: string; equity: Amount } {
    const perps = [...this.marketsBySymbol.values()].filter((m) => m.kind === 'perpetual' && !m.marginAccount);
    const asset = perps[0]?.quoteAsset ?? 'USDC';
    const b = state.balances.get(asset) ?? { free: ZERO, locked: ZERO };
    let unrealised = ZERO;
    for (const [symbol, p] of state.positions) {
      if (p.size === ZERO) continue;
      const market = this.market(symbol);
      if (market.marginAccount || market.quoteAsset !== asset) continue;
      unrealised = add(unrealised, this.pnl(p, this.marks.get(symbol) ?? p.entryPrice, p.size));
    }
    return { asset, equity: add(add(b.free, b.locked), unrealised) };
  }

  private summaryOf(account: UserVenueAccount): UserVenueAccountSummary {
    const state = this.account(account);
    const perps = [...this.marketsBySymbol.values()].filter((m) => m.kind === 'perpetual' && !m.marginAccount);
    const asset = perps[0]?.quoteAsset ?? 'USDC';
    const b = state.balances.get(asset) ?? { free: ZERO, locked: ZERO };
    let unrealised = ZERO;
    let used = ZERO;
    let maintenance = ZERO;
    for (const [symbol, p] of state.positions) {
      if (p.size === ZERO) continue;
      const market = this.market(symbol);
      if (market.marginAccount || market.quoteAsset !== asset) continue;
      unrealised = add(unrealised, this.pnl(p, this.marks.get(symbol) ?? p.entryPrice, p.size));
      used = add(used, p.margin);
      const m = this.maintenanceOf(market, p);
      if (m.known) maintenance = add(maintenance, m.value);
    }
    const equity = add(add(b.free, b.locked), unrealised);
    const fee = this.switches.withdrawalFee.known ? this.switches.withdrawalFee.value : this.switches.unpublishedWithdrawalFee;
    const leaves = sub(add(b.free, this.crossLoss(state, asset)), fee);
    return {
      asset,
      equity,
      free: b.free,
      withdrawable: compare(leaves, ZERO) > 0 ? leaves : ZERO,
      usedMargin: used,
      maintenanceMargin: maintenance,
      marginRatio: compare(equity, ZERO) > 0 ? { known: true, value: div(maintenance, equity, 'ceil') } : { known: false },
      cross: this.crossMarginOf(state),
      marginMode: [...state.leverage.values()].some((l) => l.marginMode === 'cross') ? 'cross' : 'isolated',
      crossTiers: this.switches.crossTiersUnpublished ? { known: false } : { known: true, value: TEST_CROSS_TIERS },
      ...this.collateralOf(state, asset),
    };
  }

  private collateralOf(state: AccountState, asset: string): Pick<UserVenueAccountSummary, 'collateral' | 'buyingPower'> {
    const rows: UserVenueCollateralHolding[] = [];
    for (const [held, haircut] of TEST_CROSS_HAIRCUTS) {
      const amount = state.balances.get(held)?.free ?? ZERO;
      if (compare(amount, ZERO) <= 0) continue;
      let price: Amount | null = held === asset ? parseAmount('1') : null;
      if (price === null) {
        const spot = this.marketsBySymbol.get(`${held}-${asset}`);
        for (const o of spot ? this.bookOf(spot.symbol) : [])
          if (o.order.side === 'buy' && (price === null || compare(o.order.price, price) > 0)) price = o.order.price;
      }
      if (price === null) continue;
      const value = mul(amount, price, 'floor');
      rows.push({ asset: held, amount, value, haircut, creditValue: mul(value, sub(parseAmount('1'), haircut), 'floor') });
    }
    return {
      collateral: { known: true, value: rows },
      buyingPower: rows.reduce((sum, r) => add(sum, r.creditValue), ZERO),
    };
  }

  private crossMarginOf(state: AccountState): UserVenueCrossMargin | null {
    const c = this.crossOf(state);
    if (!c) return null;
    return {
      state: compare(c.equity, c.maintenance) < 0 ? 'margin_call' : 'healthy',
      equity: c.equity,
      maintenanceMargin: c.maintenance,
      marginRatio: compare(c.equity, ZERO) > 0 ? { known: true, value: div(c.maintenance, c.equity, 'ceil') } : { known: false },
      liquidationEquity: mul(c.maintenance, CROSS_LIQUIDATION_SHARE),
      rule: CROSS_RULE,
    };
  }

  private crossOf(state: AccountState): {
    asset: string;
    usdc: { free: Amount; locked: Amount };
    open: { market: SimMarketConfig; p: PositionState; mark: Amount }[];
    unrealised: Amount;
    equity: Amount;
    maintenance: Amount;
  } | null {
    const open: { market: SimMarketConfig; p: PositionState; mark: Amount }[] = [];
    for (const [symbol, p] of state.positions)
      if (p.size !== ZERO && p.marginMode === 'cross')
        open.push({ market: this.market(symbol), p, mark: this.marks.get(symbol) ?? p.entryPrice });
    const asset = open[0]?.market.quoteAsset;
    if (asset === undefined) return null;
    const usdc = this.balance(state, asset);
    let unrealised = ZERO;
    let margin = ZERO;
    let maintenance = ZERO;
    for (const { market, p, mark } of open) {
      unrealised = add(unrealised, this.pnl(p, mark, p.size));
      margin = add(margin, p.margin);
      const m = this.maintenanceOf(market, p);
      if (m.known) maintenance = add(maintenance, m.value);
    }
    return { asset, usdc, open, unrealised, equity: add(add(usdc.free, margin), unrealised), maintenance };
  }

  private crossLoss(state: AccountState, asset: string): Amount {
    const c = this.crossOf(state);
    if (!c || c.asset !== asset) return ZERO;
    return min(c.unrealised, ZERO);
  }

  private runCrossLiquidations(): void {
    for (const state of this.accounts.values()) {
      const c = this.crossOf(state);
      if (!c || compare(c.equity, mul(c.maintenance, CROSS_LIQUIDATION_SHARE)) > 0) continue;
      for (const { market } of c.open) this.cancelAllOn(state, market.symbol);
      const usdc = c.usdc;
      let left = usdc.free;
      for (const { market, p, mark } of c.open) {
        const qty = p.size;
        left = add(left, add(p.margin, this.pnl(p, mark, qty)));
        const fee = min(mul(mul(mark, qty), market.liquidation?.feeRate ?? ZERO, QUOTE_ROUND), max(left, ZERO));
        left = sub(left, fee);
        this.insurance.balance = add(this.insurance.balance, fee);
        usdc.locked = sub(usdc.locked, p.margin);
        p.margin = ZERO;
        p.size = ZERO;
        const at = this.clock();
        const liquidationId = `liq-${++this.liquidationCounter}`;
        const partId = `${liquidationId}-1`;
        state.liquidations.push({
          liquidationId,
          symbol: market.symbol,
          side: p.side,
          state: 'done',
          parts: [{ partId, size: qty, price: mark, fee, feeAsset: market.quoteAsset, liquidatedAt: at }],
          startedAt: at,
        });
        this.recordLiquidationOrder({
          state,
          market,
          positionSide: p.side,
          qty,
          mark,
          asset: market.quoteAsset,
          partId,
          at,
        });
        this.alert({ kind: 'liquidation', symbol: market.symbol, side: p.side, size: qty, price: mark, alertedAt: at });
      }
      if (compare(left, ZERO) < 0) this.insurance.balance = sub(this.insurance.balance, min(sub(ZERO, left), this.insurance.balance));
      usdc.free = max(left, ZERO);
    }
  }

  async liquidationStatus(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueLiquidationStatus>> {
    this.up();
    const rules = this.liquidationRules(symbol);
    const latest =
      this.account(account)
        .liquidations.filter((l) => l.symbol === symbol)
        .at(-1) ?? null;
    return this.asOf({
      symbol,
      state: latest ? latest.state : 'none',
      liquidationId: latest ? latest.liquidationId : null,
      priceRule: rules.priceRule,
      feeRule: rules.feeRule,
    });
  }

  async liquidations(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueLiquidation[]>> {
    this.up();
    return this.asOf(
      this.account(account)
        .liquidations.filter((l) => l.startedAt.getTime() >= since.getTime())
        .map((l) => ({ ...l, parts: [...l.parts] })),
    );
  }

  async insuranceFund(): Promise<AsOf<MaybeKnown<UserVenueInsuranceFund>>> {
    this.up();
    if (!this.insurance.published) return this.asOf({ known: false });
    return this.asOf({
      known: true,
      value: {
        name: 'TEST venue insurance fund',
        asset: 'USDC',
        balance: this.insurance.balance,
        whereToRead: `On ${this.venue.displayName} itself: its insurance fund read (POST /insurance-fund) shows the same balance.`,
        rule:
          'TEST rule: every liquidation fee is paid into the fund, and the fund pays any loss a liquidation leaves beyond ' +
          "the position's margin, up to what it holds.",
      },
    });
  }

  async adlRules(): Promise<AsOf<UserVenueAdlRules | null>> {
    this.up();
    return this.asOf(this.adl);
  }

  async deleverages(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueDeleverage[]>> {
    this.up();
    return this.asOf(this.account(account).deleverages.filter((d) => d.deleveragedAt.getTime() >= since.getTime()));
  }

  async liquidationAlerts(symbol: string | null, limit: number): Promise<AsOf<readonly VenueLiquidationAlert[]>> {
    this.up();
    if (symbol !== null) this.market(symbol);
    const n = Math.max(1, Math.min(limit, ALERTS_KEPT));
    return this.asOf(
      this.alerts
        .filter((a) => symbol === null || a.symbol === symbol)
        .slice(-n)
        .reverse(),
    );
  }

  setInsuranceFundPublished(published: boolean): void {
    this.insurance.published = published;
  }

  setAdlRules(rules: UserVenueAdlRules | null): void {
    if (rules && (rules.version.trim() === '' || rules.text.trim() === ''))
      refuse(this.venue.id, 'venue_rejected', 'auto-deleveraging rules need a version and their words');
    this.adl = rules;
  }

  deleverage(account: UserVenueAccount, symbol: string, price: Amount): UserVenueDeleverage {
    const market = this.market(symbol);
    this.liquidationRules(symbol);
    if (compare(price, ZERO) <= 0) refuse(this.venue.id, 'venue_rejected', 'a deleveraging price must be above zero');
    const state = this.account(account);
    const p = state.positions.get(symbol);
    if (!p || p.size === ZERO) refuse(this.venue.id, 'venue_rejected', `no open position on ${symbol} to deleverage`);
    this.cancelAllOn(state, symbol);
    const usdc = this.lockBalance(state, market.marginAccount?.name ?? null, market.marginAccount?.collateralAsset ?? market.quoteAsset);
    const size = p.size;
    const realisedPnl = max(this.pnl(p, price, size), sub(ZERO, p.margin));
    usdc.locked = sub(usdc.locked, p.margin);
    usdc.free = add(usdc.free, add(p.margin, realisedPnl));
    p.margin = ZERO;
    p.size = ZERO;
    const at = this.clock();
    const record: UserVenueDeleverage = {
      adlId: `adl-${++this.adlCounter}`,
      symbol,
      side: p.side,
      size,
      price,
      realisedPnl,
      notice:
        `TEST notice: auto-deleveraging closed your ${p.side} of ${formatAmount(size)} ${symbol} at ${formatAmount(price)}, ` +
        'the bankruptcy price of a liquidated position the insurance fund did not cover. No fee was charged.',
      deleveragedAt: at,
    };
    state.deleverages.push(record);
    this.alert({ kind: 'deleverage', symbol, side: p.side, size, price, alertedAt: at });
    return record;
  }

  async agents(account: UserVenueAccount): Promise<AsOf<readonly UserVenueAgent[]>> {
    this.up();
    return this.asOf([...this.account(account).agents.values()]);
  }

  async subAccounts(account: UserVenueAccount): Promise<AsOf<readonly UserVenueSubAccount[]>> {
    this.up();
    this.mainOnly(account);
    return this.asOf([...this.account(account).subAccounts.values()]);
  }

  async subAccountOpening(account: UserVenueAccount): Promise<AsOf<UserVenueSubAccountOpening>> {
    this.up();
    this.mainOnly(account);
    return this.asOf({ volumeRule: this.subAccountVolumeRule });
  }

  private isOpen(state: AccountState): boolean {
    if (state.deposits.size > 0 || state.arrivals.length > 0) return true;
    for (const b of state.balances.values()) if (b.free !== ZERO || b.locked !== ZERO) return true;
    return false;
  }

  private sendProblem(
    state: AccountState,
    intent: UsdSendIntent,
  ): { code: 'venue_rejected' | 'insufficient_balance'; detail: string } | null {
    if (intent.asset !== 'USDC') return { code: 'venue_rejected', detail: 'only USDC is sent between accounts' };
    const free = state.balances.get(intent.asset)?.free ?? ZERO;
    if (compare(intent.amount, free) > 0)
      return {
        code: 'insufficient_balance',
        detail: `this account holds ${formatAmount(free)} ${intent.asset} free; ${formatAmount(intent.amount)} is more than that`,
      };
    const to = this.accounts.get(accountKey({ venueId: this.venue.id, owner: intent.destination.toLowerCase(), subAccount: null }));
    if ((!to || !this.isOpen(to)) && compare(intent.amount, parseAmount(TEST_VENUE_ACCOUNT_FEE)) <= 0)
      return {
        code: 'venue_rejected',
        detail: `the account it goes to is not open yet, and opening it takes a one-time fee of ${TEST_VENUE_ACCOUNT_FEE} ${intent.asset}: send more than that`,
      };
    return null;
  }

  private checkSend(state: AccountState, intent: UsdSendIntent): void {
    const problem = this.sendProblem(state, intent);
    if (problem) refuse(this.venue.id, problem.code, problem.detail);
  }

  async transfer(account: UserVenueAccount, nonce: string): Promise<AsOf<UserVenueTransfer | null>> {
    this.up();
    this.mainOnly(account);
    return this.asOf(this.account(account).transfers.get(nonce) ?? null);
  }

  async settlements(account: UserVenueAccount, since: Date): Promise<AsOf<readonly UserVenueSettlement[]>> {
    this.up();
    return this.asOf(this.account(account).settlements.filter((s) => s.settledAt.getTime() >= since.getTime()));
  }

  async scheduledCancel(account: UserVenueAccount): Promise<AsOf<UserVenueScheduledCancel>> {
    this.up();
    if (!this.venue.scheduledCancel) refuse(this.venue.id, 'not_offered', `${this.venue.displayName} offers no scheduled cancel`);
    const { cancelsAt, lastFired } = this.account(account).scheduled;
    return this.asOf({ cancelsAt, lastFired });
  }

  async marketMargin(account: UserVenueAccount, symbol: string): Promise<AsOf<UserVenueMarketMargin>> {
    this.up();
    if (account.subAccount !== null) refuse(this.venue.id, 'not_offered', 'a market margin account is read on the main account');
    const rule = this.marginAccountOf(symbol);
    const b = this.account(account).marketMargins.get(rule.name) ?? { free: ZERO, locked: ZERO };
    return this.asOf({ symbol, ...rule, free: b.free, locked: b.locked, total: add(b.free, b.locked) });
  }

  private checkRemovable(p: PositionState, amount: Amount): void {
    const floor = this.marginAt(p, p.leverageBps);
    const removable = max(ZERO, sub(p.margin, floor));
    if (compare(amount, removable) > 0)
      refuse(
        this.venue.id,
        'venue_rejected',
        `removing ${formatAmount(amount)} would leave ${formatAmount(sub(p.margin, amount))} margin, below this venue's minimum of ${formatAmount(floor)} for the position (its entry value at ${p.leverageBps / 10_000}x); at most ${formatAmount(removable)} can be removed`,
      );
  }

  private openIsolated(state: AccountState, symbol: string): PositionState {
    const p = state.positions.get(symbol);
    if (!p || p.size === ZERO) refuse(this.venue.id, 'venue_rejected', `no position is open on ${symbol}, so it has no margin to change`);
    if (p.marginMode !== 'isolated')
      refuse(
        this.venue.id,
        'venue_rejected',
        `the position on ${symbol} is on cross margin: only an isolated position's margin is changed on its own`,
      );
    return p;
  }

  private mainOnly(account: UserVenueAccount): void {
    if (account.subAccount !== null) refuse(this.venue.id, 'not_offered', 'sub-accounts and transfers are read on the main account');
  }

  private assertNoNegativeBalance(): void {
    for (const state of this.accounts.values()) {
      for (const [asset, b] of [...state.balances, ...state.marketMargins, ...state.spot]) {
        if (compare(b.free, ZERO) < 0 || compare(b.locked, ZERO) < 0) {
          throw new Error(`TEST simulator invariant: ${state.key} ${asset} free ${b.free} locked ${b.locked}`);
        }
      }
    }
  }

  private chargedFeeBps(market: SimMarketConfig, role: 'maker' | 'taker', state: AccountState | null): Amount {
    const rates = this.ratesOf(state, market);
    const published = role === 'maker' ? rates.makerFeeBps : rates.takerFeeBps;
    if (published.known) return published.value;
    return role === 'maker' ? this.switches.unpublishedMakerFeeBps : this.switches.unpublishedTakerFeeBps;
  }

  private agentLive(state: AccountState, address: string): boolean {
    const agent = state.agents.get(address.toLowerCase());
    return agent !== undefined && (agent.validUntil === null || agent.validUntil.getTime() > this.clock().getTime());
  }

  private publishedFunding(market: SimMarketConfig): MaybeKnown<UserVenueFunding> {
    const funding = market.funding;
    if (!funding) return { known: false };
    if (!funding.settles) {
      const step = funding.intervalSeconds * 1000;
      const next = (Math.floor(this.clock().getTime() / step) + 1) * step;
      return { known: true, value: { rate: funding.rate, intervalSeconds: funding.intervalSeconds, nextFundingAt: new Date(next) } };
    }
    if (!this.fundingStateOf(market).published) return { known: false };
    const { rate, inputs } = this.builtRate(market);
    return {
      known: true,
      value: {
        rate,
        intervalSeconds: funding.intervalSeconds,
        nextFundingAt: new Date(this.nextFundingAt(market)),
        inputs: this.indexUnpublished.has(market.symbol) ? { known: false } : { known: true, value: inputs },
      },
    };
  }

  private builtRate(market: SimMarketConfig) {
    const settles = market.funding!.settles!;
    const markPrice = this.marks.get(market.symbol);
    const indexPrice = this.indexes.get(market.symbol);
    if (markPrice === undefined || indexPrice === undefined)
      throw new Error(`TEST simulator: ${market.symbol} has no mark or index to build funding from`);
    const premium = truncate(div(sub(markPrice, indexPrice), indexPrice), 10);
    const rate = max(sub(ZERO, settles.rateCap), min(settles.rateCap, add(premium, settles.interestRate)));
    return {
      rate,
      inputs: {
        premium,
        interestRate: settles.interestRate,
        rateCap: settles.rateCap,
        markPrice,
        indexPrice,
        rule: published(settles.rule),
      },
    };
  }

  private settlingMarket(symbol: string): SimMarketConfig {
    const market = this.market(symbol);
    if (market.kind !== 'perpetual' || !market.funding?.settles)
      refuse(this.venue.id, 'not_offered', `${symbol} settles no funding on ${this.venue.displayName}`);
    return market;
  }

  private fundingStateOf(market: SimMarketConfig) {
    let state = this.fundingState.get(market.symbol);
    if (!state) {
      state = { published: true, nextAt: null, settled: [] };
      this.fundingState.set(market.symbol, state);
    }
    return state;
  }

  private nextFundingAt(market: SimMarketConfig): number {
    const state = this.fundingStateOf(market);
    const now = this.clock().getTime();
    if (state.nextAt === null || state.nextAt <= now) {
      const step = market.funding!.intervalSeconds * 1000;
      state.nextAt = (Math.floor(now / step) + 1) * step;
    }
    return state.nextAt;
  }

  private samplePrices(symbol: string): void {
    const market = this.marketsBySymbol.get(symbol);
    if (!market || market.kind !== 'perpetual') return;
    let kept = this.priceSamples.get(symbol);
    if (!kept) {
      kept = { mark: [], index: [] };
      this.priceSamples.set(symbol, kept);
    }
    const at = this.clock();
    const keep = (list: VenuePriceSample[], price: Amount | undefined) => {
      if (price === undefined || list.at(-1)?.price === price) return;
      list.push({ sampledAt: at, price });
      if (list.length > PRICE_SAMPLES_KEPT) list.shift();
    };
    keep(kept.mark, this.marks.get(symbol));
    if (!this.indexUnpublished.has(symbol)) keep(kept.index, this.indexes.get(symbol));
  }

  private feedOf(market: SimMarketConfig): UserVenueFeed {
    const since = this.staleSince.get(market.symbol);
    return {
      state: since ? 'stale' : 'live',
      lastOracleUpdateAt: since ?? this.clock(),
      staleRule: published(market.oracle?.staleRule),
    };
  }

  private sessionOf(market: SimMarketConfig): UserVenueSession {
    const session = market.session!;
    const shut = this.closedSessions.get(market.symbol);
    const off = this.offHours.get(market.symbol);
    const state: UserVenueSession['state'] = shut ? 'closed' : off ? 'off_hours' : 'open';
    const reopensAt = shut?.reopensAt ?? off?.reopensAt ?? null;
    if (this.sessionUnpublished.has(market.symbol)) {
      return {
        state,
        homeMarket: session.homeMarket,
        offHoursMode: { known: false },
        offHoursBand: { known: false },
        offHoursMaxLeverageBps: null,
        reopensAt: null,
        offHoursRule: { known: false },
      };
    }
    return {
      state,
      homeMarket: session.homeMarket,
      offHoursMode: published(session.offHoursMode),
      offHoursBand: published(session.offHoursBand),
      offHoursMaxLeverageBps: session.offHoursMaxLeverageBps ?? null,
      reopensAt,
      offHoursRule: published(shut ? (session.closedRule ?? session.offHoursRule) : session.offHoursRule),
    };
  }

  private checkOffHours(market: SimMarketConfig, intent: PlaceUserOrderIntent, leverageBps: number): void {
    const closed = this.offHours.get(market.symbol);
    if (!closed || intent.reduceOnly || !market.session) return;
    const session = market.session;
    const words = (why: string) =>
      (!this.sessionUnpublished.has(market.symbol) && session.offHoursRule) || `${market.symbol}'s home market is closed: ${why}`;
    if (intent.type === 'market') refuse(this.venue.id, 'market_off_hours', words('no market orders until it reopens'));
    if (session.offHoursMaxLeverageBps !== undefined && leverageBps > session.offHoursMaxLeverageBps)
      refuse(this.venue.id, 'market_off_hours', words(`at most ${session.offHoursMaxLeverageBps / 10_000}x off hours`));
    if (session.offHoursBandBps !== undefined) {
      const reach = div(mul(closed.closedMark, parseAmount(String(session.offHoursBandBps))), BPS, 'floor');
      if (compare(intent.price, add(closed.closedMark, reach)) > 0 || compare(intent.price, sub(closed.closedMark, reach)) < 0)
        refuse(this.venue.id, 'market_off_hours', words('the price is outside the off-hours band'));
    }
  }

  private aboveCap(market: SimMarketConfig, leverageBps: number): never {
    refuse(
      this.venue.id,
      'leverage_above_cap',
      `${market.symbol} allows at most ${(market.maxLeverageBps ?? 0) / 10_000}x; ${leverageBps / 10_000}x is above its cap`,
    );
  }

  private up(): void {
    if (this.switches.venueDown) refuse(this.venue.id, 'venue_down', `${this.venue.displayName} is down (TEST switch)`);
    this.runScheduledCancels();
  }

  private asOf<T>(value: T): AsOf<T> {
    const at = this.clock();
    return { venueId: this.venue.id, value, asOf: at, reportedAt: at };
  }

  private account(account: UserVenueAccount): AccountState {
    const key = accountKey(account);
    let state = this.accounts.get(key);
    if (!state) {
      state = {
        key,
        owner: account.owner.toLowerCase(),
        balances: new Map(),
        orders: new Map(),
        fills: [],
        valueAtFills: [],
        positions: new Map(),
        withdrawals: new Map(),
        marginChanges: new Map(),
        builderApprovals: new Map(),
        agents: new Map(),
        deposits: new Set(),
        arrivals: [],
        departures: [],
        ownMoves: [],
        leverage: new Map(),
        subAccounts: new Map(),
        transfers: new Map(),
        retiredAgents: new Set(),
        marketMargins: new Map(),
        stakes: new Map(),
        stakeRefs: new Set(),
        deficits: new Map(),
        settlements: [],
        scheduled: { cancelsAt: null, lastFired: null },
        feeTier: null,
        mode: 'unified',
        spot: new Map(),
        actionsToday: 0,
        actionsDay: this.venueDay(),
        modeTest: { unreported: false, refuseSwitch: null },
        hedged: new Set(),
        vaults: new Map(),
        vaultTransfers: [],
        staking: { staked: ZERO, delegations: new Map(), pending: [], arrived: [], rewards: [], rewardRefs: new Set() },
        liquidations: [],
        deleverages: [],
        fundingPayments: [],
      };
      this.accounts.set(key, state);
    }
    return state;
  }

  private balance(state: AccountState, asset: string): { free: Amount; locked: Amount } {
    let b = state.balances.get(asset);
    if (!b) {
      b = { free: ZERO, locked: ZERO };
      state.balances.set(asset, b);
    }
    return b;
  }

  private market(symbol: string): SimMarketConfig {
    const market = this.marketsBySymbol.get(symbol);
    if (!market) refuse(this.venue.id, 'unknown_market', `${symbol} is not listed on ${this.venue.displayName}`);
    return market;
  }

  private checkOrderOnItsFace(state: AccountState, intent: PlaceUserOrderIntent): void {
    const market = this.market(intent.symbol);
    if (state.hedged.has(market.symbol))
      refuse(
        this.venue.id,
        'venue_rejected',
        `${market.symbol} is in hedge mode on this account: an order there names its position side, and this one names none. Switch ${market.symbol} to one-way mode to send it`,
      );
    const own = this.marketState.get(market.symbol)!;
    if (own.status === 'halted') refuse(this.venue.id, 'market_halted', `${market.symbol} is halted on ${this.venue.displayName}`);
    if (own.status === 'cancel_only')
      refuse(this.venue.id, 'market_cancel_only', `${market.symbol} takes cancels only on ${this.venue.displayName}`);
    if (own.status === 'delisted') refuse(this.venue.id, 'market_delisted', `${market.symbol} is delisted on ${this.venue.displayName}`);
    if (this.closedSessions.has(market.symbol))
      refuse(
        this.venue.id,
        'market_closed',
        market.session?.closedRule ?? `${market.symbol} is closed on ${this.venue.displayName}. Orders are not queued while it is closed`,
      );
    if (own.status === 'limit_only' && intent.type === 'market')
      refuse(this.venue.id, 'market_limit_only', `${market.symbol} takes limit orders only on ${this.venue.displayName}`);
    if (market.openingWindowEndsAt && this.clock().getTime() < market.openingWindowEndsAt.getTime() && intent.type === 'market')
      refuse(this.venue.id, 'opening_window', `${market.symbol} takes limit orders only until its opening window ends`);
    if (market.zone === 'higher_risk' && intent.type === 'market')
      refuse(this.venue.id, 'higher_risk_zone', `${market.symbol} is in the higher-risk zone, which takes limit orders only`);
    if (
      market.zone === 'higher_risk' &&
      market.zoneOrderCap != null &&
      compare(mul(intent.amount, intent.price, 'ceil'), market.zoneOrderCap) > 0
    )
      refuse(
        this.venue.id,
        'zone_cap_exceeded',
        `${market.symbol} is in the higher-risk zone: orders are capped at ${formatAmount(market.zoneOrderCap)} ${market.quoteAsset}`,
      );
    if (own.maxOrderQty !== null && compare(intent.amount, own.maxOrderQty) > 0)
      refuse(this.venue.id, 'order_above_venue_max', `size is above the largest order on ${market.symbol}`);
    if (own.maxOrderNotional !== null && compare(mul(intent.amount, intent.price, 'ceil'), own.maxOrderNotional) > 0)
      refuse(this.venue.id, 'order_above_venue_max', `notional is above the largest order on ${market.symbol}`);
    if (!market.orderTypes.includes(intent.type))
      refuse(this.venue.id, 'not_offered', `${intent.type} orders are not offered on ${market.symbol}`);
    if (intent.type === 'limit' && !market.timeInForce.includes(intent.timeInForce)) {
      refuse(this.venue.id, 'not_offered', `time in force ${intent.timeInForce} is not offered on ${market.symbol}`);
    }
    if (intent.type === 'market' && intent.timeInForce !== 'IOC')
      refuse(this.venue.id, 'venue_rejected', 'a market order is sent as IOC at its worst price');
    if (compare(intent.amount, ZERO) <= 0 || compare(intent.price, ZERO) <= 0)
      refuse(this.venue.id, 'venue_rejected', 'size and price must be positive');
    if (intent.amount % market.lotSize !== ZERO)
      refuse(this.venue.id, 'venue_rejected', `size is not a multiple of the lot size on ${market.symbol}`);
    if (intent.price % market.tickSize !== ZERO)
      refuse(this.venue.id, 'venue_rejected', `price is not a multiple of the tick size on ${market.symbol}`);
    this.checkRealVenuePrice(market.symbol, intent.price);
    if (intent.trigger) this.checkTriggerOnItsFace(market, intent);
    else if (intent.parentClientOrderKey) refuse(this.venue.id, 'venue_rejected', 'only a trigger order is attached to an entry order');
    this.checkPublishedRules(state, market, intent);
    if (market.kind === 'perpetual') {
      if (!intent.trigger && intent.reduceOnly && intent.type !== 'market' && intent.timeInForce !== 'IOC') {
        refuse(this.venue.id, 'not_offered', 'a resting reduce-only order is not offered on the TEST simulator: close with IOC or market');
      }
      const setting = state.leverage.get(market.symbol);
      if (!setting) {
        refuse(this.venue.id, 'leverage_not_set', `no leverage is set on ${market.symbol} for this account: set it first`);
      }
      if (!intent.reduceOnly && market.maxLeverageBps !== null && setting.leverageBps > market.maxLeverageBps)
        this.aboveCap(market, setting.leverageBps);
      if (!intent.reduceOnly && market.marginTiers?.length) {
        const held = state.positions.get(market.symbol);
        const same = held && held.side === (intent.side === 'buy' ? 'long' : 'short');
        const notional = mul(add(same ? held.size : ZERO, intent.amount), intent.price, 'ceil');
        const tier = tierOf(market.marginTiers, notional);
        if (setting.leverageBps > tier.maxLeverageBps) {
          const n = market.marginTiers.indexOf(tier) + 1;
          refuse(
            this.venue.id,
            'leverage_above_cap',
            `a position of ${formatAmount(notional)} ${market.quoteAsset} on ${market.symbol} is in tier ${n}, which allows at most ${tier.maxLeverageBps / 10_000}x; ${setting.leverageBps / 10_000}x is above it`,
          );
        }
      }
      const oiCap = this.openInterestCaps.get(market.symbol) ?? null;
      if (!intent.reduceOnly && oiCap !== null) {
        const open = this.openInterestOf(market.symbol);
        if (compare(add(open, intent.amount), oiCap) > 0) {
          const base = market.baseAsset;
          refuse(
            this.venue.id,
            'open_interest_above_cap',
            `${market.listedBy?.kind === 'venue' ? `${this.venue.displayName} caps ${market.symbol}'s` : `${market.symbol}'s deployer caps its`} open interest at ${formatAmount(oiCap)} ${base}; ${formatAmount(open)} ${base} is open, so ${formatAmount(intent.amount)} ${base} more would pass the cap`,
          );
        }
      }
      this.checkOffHours(market, intent, setting.leverageBps);
      if (!intent.reduceOnly && market.oracle && this.staleSince.has(market.symbol)) {
        refuse(
          this.venue.id,
          'feed_stale',
          market.oracle.staleRule ?? `${market.symbol}'s oracle is stale: only reduce-only orders are taken until it updates`,
        );
      }
    } else if (intent.reduceOnly) {
      refuse(this.venue.id, 'not_offered', `${market.symbol} is cash spot: no reduce-only`);
    }
  }

  /** External: Hyperliquid accepts a whole-number price, or a fractional price with at most 5 significant figures. */
  private checkRealVenuePrice(symbol: string, price: Amount, label: '' | ' trigger' = ''): void {
    if (!this.realVenue) return;
    const text = formatAmount(price);
    if (!text.includes('.')) return;
    const sig = text.replace('-', '').replace('.', '').replace(/^0+/, '').length;
    if (sig > REAL_VENUE_MAX_PRICE_SIG_FIGS) {
      refuse(
        this.venue.id,
        'venue_rejected',
        `${symbol}${label}: price ${text} has ${sig} significant figures; the venue takes at most ${REAL_VENUE_MAX_PRICE_SIG_FIGS} (or a whole number)`,
      );
    }
  }

  private checkTriggerOnItsFace(market: SimMarketConfig, intent: PlaceUserOrderIntent): void {
    const trigger = intent.trigger as VenueTrigger;
    if (!(market.triggerSources ?? []).includes(trigger.source))
      refuse(
        this.venue.id,
        'not_offered',
        market.kind === 'perpetual'
          ? `trigger orders judged on the ${trigger.source} price are not offered on ${market.symbol}`
          : `${market.symbol} is cash spot: no trigger orders`,
      );
    if (trigger.role !== 'take_profit' && trigger.role !== 'stop_loss')
      refuse(this.venue.id, 'venue_rejected', 'a trigger order is a take profit or a stop loss');
    if (market.kind !== 'perpetual') {
      if (intent.reduceOnly) refuse(this.venue.id, 'venue_rejected', 'cash spot has no position to reduce');
      if (intent.parentClientOrderKey)
        refuse(this.venue.id, 'not_offered', `${market.symbol} is cash spot: a stop there is placed on its own`);
    } else if (isTriggerEntry(intent)) {
      if (!takesTriggerEntry(this.venue))
        refuse(this.venue.id, 'not_offered', 'a trigger order is reduce-only on this venue: it closes, never opens');
      const problem = triggerEntryProblem(intent);
      if (problem) refuse(this.venue.id, 'not_offered', problem);
    }
    if (compare(trigger.price, ZERO) <= 0) refuse(this.venue.id, 'venue_rejected', 'a trigger price must be above zero');
    if (trigger.price % market.tickSize !== ZERO)
      refuse(this.venue.id, 'venue_rejected', `the trigger price is not a multiple of the tick size on ${market.symbol}`);
    this.checkRealVenuePrice(market.symbol, trigger.price, ' trigger');
    if (intent.type === 'limit' && intent.timeInForce !== 'GTC')
      refuse(this.venue.id, 'not_offered', 'a triggered limit order rests GTC on this venue');
  }

  private applyTogether(prepared: PreparedVenueAction, intent: PlaceUserOrdersIntent): VenueSubmitOutcome {
    const now = this.clock();
    try {
      assertSignerMaySign(prepared.account, prepared.signer, intent);
      this.validate(prepared.account, prepared.signer, intent);
    } catch (error) {
      if (error instanceof VenueRefusalError) {
        return {
          definite: true,
          accepted: false,
          refusal: { venueId: this.venue.id, code: error.refusal.code, detail: error.refusal.detail },
          asOf: now,
        };
      }
      throw error;
    }
    const group = entryWithExitsOf(intent.orders);
    const legs: VenueLegOutcome[] = [];
    for (const order of group ? [group.entry] : intent.orders) {
      const leg = this.apply({ ...prepared, intent: order, venueClientOrderId: venueClientOrderId(this.venue.id, order.clientOrderKey) });
      this.runTriggers();
      if (!leg.definite) throw new Error('a TEST venue order answers definitely');
      legs.push(leg);
    }
    if (group) {
      const [answered] = legs;
      if (answered && !answered.accepted) return answered;
      const entry = this.account(prepared.account).orders.get(venueClientOrderId(this.venue.id, group.entry.clientOrderKey));
      if (!entry) throw new Error('TEST simulator invariant: a taken entry is on the account');
      if (!isLive(entry) && entry.order.filled === ZERO) {
        entry.order = { ...entry.order, status: 'rejected' };
        return {
          definite: true,
          accepted: false,
          refusal: { venueId: this.venue.id, code: 'venue_rejected', detail: 'the order could not match any resting order at once' },
          asOf: now,
        };
      }
      for (const exit of group.exits) legs.push(this.holdExit(entry, exit));
      this.runTriggers();
    }
    return { definite: true, accepted: true, venueRef: null, order: null, legs, asOf: now };
  }

  /** The order an id already stands for, on an exchange that compares ids. */
  private sameId(state: AccountState, cloid: string): OrderState | undefined {
    return this.switches.mergesSameId ? state.orders.get(cloid) : undefined;
  }

  /**
   * External: Hyperliquid doesn't compare client ids. The same id signed afresh is a second order; the newest one answers to the id, and
   * the older one only stands in the list, under its number (seen on its own test network on 24 Dec 2026: orders 67747508926 and
   * 67747510601). Only the same signed bytes are done once. An exchange that gives back the first order hides one that we sent twice.
   */
  private makeNewest(state: AccountState, cloid: string, order: OrderState): void {
    const older = this.switches.mergesSameId ? undefined : state.orders.get(cloid);
    if (older) {
      state.orders.delete(cloid);
      state.orders.set(`${cloid} ${older.order.venueOrderId}`, older);
    }
    state.orders.set(cloid, order);
  }

  /**
   * External: Hyperliquid's `grouping: 'normalTpsl'` ("TP/SL associated with a parent order", and public order histories read on
   * 22 Dec 2026): the exits keep the entry's whole size; an entry that fills at once, whole or in part, has them live with it; behind
   * an entry that rests they wait until it has filled whole, and end with it when it is cancelled.
   */
  private holdExit(entry: OrderState, exit: PlaceUserOrderIntent): VenueLegOutcome {
    const asOf = this.clock();
    const taken = (order: UserVenueOrder): VenueLegOutcome => ({
      definite: true,
      accepted: true,
      venueRef: order.venueOrderId,
      order,
      asOf,
    });
    const cloid = venueClientOrderId(this.venue.id, exit.clientOrderKey);
    const placed = this.sameId(entry.account, cloid);
    if (placed) return taken(placed.order);
    const fee = exit.builderFee ? { builder: exit.builderFee.builder.toLowerCase(), feeBps: exit.builderFee.feeBps } : null;
    const answered = this.placeTrigger(
      entry.account,
      exit,
      cloid,
      fee,
      (code, detail) => ({ definite: true, accepted: false, refusal: { venueId: this.venue.id, code, detail }, asOf }),
      (venueRef, order) => ({ definite: true, accepted: true, venueRef, order, asOf }),
      entry,
    );
    if (!answered.definite) throw new Error('a TEST venue order answers definitely');
    return answered;
  }

  private checkLeverageOnItsFace(symbol: string, leverageBps: number, marginMode: VenueMarginMode): SimMarketConfig {
    const market = this.market(symbol);
    if (market.kind !== 'perpetual') refuse(this.venue.id, 'not_offered', `${symbol} is cash spot: no leverage or margin mode`);
    if (!market.marginModes.includes(marginMode))
      refuse(this.venue.id, 'not_offered', `margin mode ${marginMode} is not offered on ${symbol}`);
    if (!Number.isInteger(leverageBps) || leverageBps % 10_000 !== 0 || leverageBps < 10_000) {
      refuse(this.venue.id, 'not_offered', `leverage ${leverageBps} bps is outside what ${symbol} offers`);
    }
    if (market.maxLeverageBps !== null && leverageBps > market.maxLeverageBps) this.aboveCap(market, leverageBps);
    return market;
  }

  private restingOrder(state: AccountState, symbol: string, cloid: string): OrderState {
    const found = state.orders.get(cloid);
    if (!found || found.order.symbol !== symbol) refuse(this.venue.id, 'unknown_order', `no order ${cloid} on ${symbol}`);
    if (!isLive(found)) refuse(this.venue.id, 'order_final', `the order is already ${found.order.status}`);
    return found;
  }

  private refusalAtSubmit(prepared: PreparedVenueAction): VenueSubmitOutcome | null {
    try {
      assertSignerMaySign(prepared.account, prepared.signer, prepared.intent);
      if (prepared.signer.role === 'agent' && !this.agentLive(this.account(prepared.account), prepared.signer.address))
        refuse(this.venue.id, 'signer_not_authorised', 'the agent key is not approved on this account, or has expired');
      this.validate(prepared.account, prepared.signer, prepared.intent);
      return null;
    } catch (error) {
      if (error instanceof VenueRefusalError)
        return {
          definite: true,
          accepted: false,
          refusal: { venueId: this.venue.id, code: error.refusal.code, detail: error.refusal.detail },
          asOf: this.clock(),
        };
      throw error;
    }
  }

  private recordCancelLag(state: AccountState, order: OrderState, lagCancel: boolean): void {
    if (!lagCancel || !this.switches.cancelVisibleNextPoll || !order.order.venueClientOrderId) return;
    this.cancelLag.set(`${state.key}:${order.order.venueClientOrderId}`, {
      accountKey: state.key,
      before: order.order,
      seq: order.seq,
      openOrdersPolls: 1,
      byIdPolls: 1,
    });
  }

  private cancelOne(
    state: AccountState,
    target: { readonly symbol: string; readonly cloid: string },
    opts: { readonly lagCancel?: boolean; readonly mustBeLive?: boolean } = {},
  ): VenueLegOutcome {
    const { symbol, cloid } = target;
    const { lagCancel = false, mustBeLive = false } = opts;
    const now = this.clock();
    const found = state.orders.get(cloid) ?? [...state.orders.values()].find((o) => o.order.venueOrderId === cloid);
    if (!found || found.order.symbol !== symbol)
      return {
        definite: true,
        accepted: false,
        refusal: { venueId: this.venue.id, code: 'unknown_order', detail: `no order ${cloid} on ${symbol}` },
        asOf: now,
      };
    if (!isLive(found)) {
      if (found.order.status === 'canceled' && !mustBeLive)
        return { definite: true, accepted: true, venueRef: found.order.venueOrderId, order: found.order, asOf: now };
      return {
        definite: true,
        accepted: false,
        refusal: { venueId: this.venue.id, code: 'order_final', detail: `the order is already ${found.order.status}` },
        asOf: now,
      };
    }
    this.recordCancelLag(state, found, lagCancel);
    this.release(found, 'canceled');
    return { definite: true, accepted: true, venueRef: found.order.venueOrderId, order: found.order, asOf: now };
  }

  private applyReplace(prepared: PreparedVenueAction, intent: ReplaceUserOrderIntent): VenueSubmitOutcome {
    const state = this.account(prepared.account);
    const now = this.clock();
    const newId = venueClientOrderId(this.venue.id, intent.order.clientOrderKey);
    const placed = this.sameId(state, newId);
    const original = state.orders.get(intent.venueClientOrderId);
    if (placed && original) {
      const leg: VenueLegOutcome = { definite: true, accepted: true, venueRef: placed.order.venueOrderId, order: placed.order, asOf: now };
      return {
        definite: true,
        accepted: true,
        venueRef: null,
        order: null,
        legs: [this.cancelOne(state, { symbol: intent.symbol, cloid: intent.venueClientOrderId }), leg],
        asOf: now,
      };
    }
    const refusal = this.refusalAtSubmit(prepared);
    if (refusal) return refusal;
    const cancel = this.cancelOne(
      state,
      { symbol: intent.symbol, cloid: intent.venueClientOrderId },
      { mustBeLive: !this.switches.mergesSameId },
    );
    if (!cancel.accepted) return cancel;
    const leg = this.apply({ ...prepared, intent: intent.order, venueClientOrderId: newId });
    this.runTriggers();
    if (!leg.definite) throw new Error('a TEST venue order answers definitely');
    return { definite: true, accepted: true, venueRef: null, order: null, legs: [cancel, leg], asOf: now };
  }

  private venueDay(): string {
    return this.clock().toISOString().slice(0, 10);
  }

  private actionsOf(account: UserVenueAccount): AccountState {
    const state = this.account(account);
    const today = this.venueDay();
    if (state.actionsDay !== today) {
      state.actionsToday = 0;
      state.actionsDay = today;
    }
    return state;
  }

  private applyCancels(prepared: PreparedVenueAction, intent: CancelUserOrdersIntent, lagCancel: boolean): VenueSubmitOutcome {
    const refusal = this.refusalAtSubmit(prepared);
    if (refusal) return refusal;
    const state = this.account(prepared.account);
    const legs = intent.orders.map((o) => this.cancelOne(state, { symbol: o.symbol, cloid: o.venueClientOrderId }, { lagCancel }));
    return { definite: true, accepted: true, venueRef: null, order: null, legs, asOf: this.clock() };
  }

  private apply(prepared: PreparedVenueAction, lagCancel = true): VenueSubmitOutcome {
    const counted = this.actionsOf(prepared.account);
    const limit = this.dailyActionLimit(counted.mode);
    const kind = prepared.intent.kind;
    if ((kind === 'place_order' || kind === 'place_orders' || kind === 'replace_order') && limit !== null && counted.actionsToday > limit)
      return {
        definite: true,
        accepted: false,
        refusal: {
          venueId: this.venue.id,
          code: 'venue_rejected',
          detail: `the account has used its ${limit.toLocaleString('en-US')} actions for today in ${counted.mode} mode; the venue takes no more orders until the day resets (standard mode has no such limit)`,
        },
        asOf: this.clock(),
      };
    if (prepared.intent.kind === 'place_orders') return this.applyTogether(prepared, prepared.intent);
    if (prepared.intent.kind === 'replace_order') return this.applyReplace(prepared, prepared.intent);
    if (prepared.intent.kind === 'cancel_orders') return this.applyCancels(prepared, prepared.intent, lagCancel);
    const state = this.account(prepared.account);
    const intent = prepared.intent;
    const now = this.clock();
    const refused = (code: VenueRefusalCode, detail: string): VenueSubmitOutcome => ({
      definite: true,
      accepted: false,
      refusal: { venueId: this.venue.id, code, detail },
      asOf: now,
    });
    const accepted = (venueRef: string | null, order: UserVenueOrder | null): VenueSubmitOutcome => ({
      definite: true,
      accepted: true,
      venueRef,
      order,
      asOf: now,
    });

    try {
      if (intent.kind === 'place_order') {
        assertSignerMaySign(prepared.account, prepared.signer, intent);
        if (prepared.signer.role === 'agent' && !this.agentLive(state, prepared.signer.address)) {
          return refused('signer_not_authorised', 'the agent key is not approved on this account, or has expired');
        }
        const placed = this.sameId(state, venueClientOrderId(this.venue.id, intent.clientOrderKey));
        if (placed) return accepted(placed.order.venueOrderId, placed.order);
      }
      this.validate(prepared.account, prepared.signer, intent);
    } catch (error) {
      if (error instanceof VenueRefusalError) return refused(error.refusal.code, error.refusal.detail);
      throw error;
    }
    const cloidOf = (key: string) => venueClientOrderId(this.venue.id, key);

    switch (intent.kind) {
      case 'place_order': {
        const cloid = cloidOf(intent.clientOrderKey);
        const existing = this.sameId(state, cloid);
        if (existing) return accepted(existing.order.venueOrderId, existing.order);
        const builderFee = intent.builderFee
          ? { builder: intent.builderFee.builder.toLowerCase(), feeBps: intent.builderFee.feeBps }
          : null;
        if (builderFee) {
          if (compare(builderFee.feeBps, ZERO) < 0) return refused('venue_rejected', 'a builder fee cannot be negative');
          const approved = state.builderApprovals.get(builderFee.builder) ?? ZERO;
          if (this.builderApplies(intent) && compare(approved, builderFee.feeBps) < 0)
            return refused('builder_fee_not_approved', 'the builder fee approval no longer covers this order');
        }
        return this.place(state, intent, cloid, builderFee, refused, accepted);
      }
      case 'schedule_cancel':
        state.scheduled = { ...state.scheduled, cancelsAt: intent.time === null ? null : new Date(intent.time) };
        if (intent.time !== null) {
          for (const listener of this.scheduledCancelListeners) listener();
        }
        return accepted(null, null);
      case 'cancel_order': {
        const cloid = cloidOf(intent.clientOrderKey);
        const existing = state.orders.get(cloid);
        if (!existing) return refused('unknown_order', 'no order with that client id');
        if (existing.order.status !== 'open' && existing.order.status !== 'partially_filled') {
          return existing.order.status === 'canceled'
            ? accepted(existing.order.venueOrderId, existing.order)
            : refused('order_final', `the order is already ${existing.order.status}`);
        }
        this.recordCancelLag(state, existing, lagCancel);
        this.release(existing, 'canceled');
        return accepted(existing.order.venueOrderId, existing.order);
      }
      case 'move_trigger': {
        const resting = this.restingOrder(state, intent.symbol, intent.venueClientOrderId);
        const o = resting.order;
        if (!o.trigger) return refused('not_offered', 'only a waiting stop or take profit moves in place: this order is not one');
        resting.order = { ...o, price: intent.price, trigger: { ...o.trigger, price: intent.triggerPrice } };
        this.runTriggers();
        return accepted(resting.order.venueOrderId, resting.order);
      }
      case 'amend_order': {
        const resting = this.restingOrder(state, intent.symbol, intent.venueClientOrderId);
        const o = resting.order;
        const cut = sub(o.remaining, intent.amount);
        const opening = sub(o.remaining, resting.closing ?? ZERO);
        const cutClosing = sub(cut, min(cut, opening));
        const freed = min(
          o.locked,
          add(
            mul(resting.lockPerUnit, sub(cut, cutClosing), 'floor'),
            mul(resting.closeLockPerUnit ?? resting.lockPerUnit, cutClosing, 'floor'),
          ),
        );
        if (cutClosing !== ZERO) resting.closing = sub(resting.closing ?? ZERO, cutClosing);
        const balance = this.lockBalance(state, resting.marginAccount, o.lockedAsset);
        balance.locked = sub(balance.locked, freed);
        balance.free = add(balance.free, freed);
        resting.order = { ...o, amount: add(o.filled, intent.amount), remaining: intent.amount, locked: sub(o.locked, freed) };
        this.bumpBook(intent.symbol);
        return accepted(resting.order.venueOrderId, resting.order);
      }
      case 'withdraw': {
        const chosen = intent.route;
        const fast = chosen === undefined ? undefined : this.switches.fastWithdrawals?.find((r) => r.chainId === chosen.chainId);
        if (chosen !== undefined && fast === undefined) return refused('not_offered', `network ${chosen.chainId} is closed`);
        const fee =
          fast !== undefined
            ? add(fast.openingFee, fast.sendFee)
            : this.switches.withdrawalFee.known
              ? this.switches.withdrawalFee.value
              : this.switches.unpublishedWithdrawalFee;
        const balance = this.balance(state, intent.asset);
        const needed = add(intent.amount, fee);
        if (compare(add(balance.free, this.crossLoss(state, intent.asset)), needed) < 0)
          return refused('insufficient_balance', `free ${intent.asset} does not cover the withdrawal and its fee`);
        balance.free = sub(balance.free, needed);
        this.withdrawalFeeCharged.set(`${state.key}#${prepared.nonce}`, fee);
        const networkFee: MaybeKnown<Amount> = fast === undefined ? this.switches.networkFee : { known: true, value: fast.networkFee };
        this.networkFeeCharged.set(
          `${state.key}#${prepared.nonce}`,
          networkFee.known ? networkFee.value : this.switches.unpublishedNetworkFee,
        );
        this.withdrawalSubmittedAt.set(`${state.key}#${prepared.nonce}`, this.clock());
        const withdrawal: UserVenueWithdrawal = {
          nonce: prepared.nonce,
          asset: intent.asset,
          amount: intent.amount,
          destination: intent.destination.toLowerCase(),
          status: 'pending',
          fee: fast === undefined ? this.switches.withdrawalFee : { known: true, value: fee },
          networkFee,
          requestedAt: this.clock(),
          ...(fast === undefined
            ? {}
            : {
                leftAt: this.clock(),
                arrivesOn: { chainId: fast.chainId, network: fast.network, token: fast.token, tokenDecimals: fast.tokenDecimals },
                arrivalSeconds: fast.arrivalSeconds,
              }),
        };
        state.withdrawals.set(prepared.nonce, withdrawal);
        return accepted(prepared.nonce, null);
      }
      case 'update_leverage': {
        const position = state.positions.get(intent.symbol);
        const current = state.leverage.get(intent.symbol);
        if (position && position.size !== ZERO && current && current.marginMode !== intent.marginMode) {
          return refused('venue_rejected', 'the margin mode cannot change while a position is open');
        }
        if (position && position.size !== ZERO) {
          const market = this.market(intent.symbol);
          const usdc = this.lockBalance(
            state,
            market.marginAccount?.name ?? null,
            market.marginAccount?.collateralAsset ?? market.quoteAsset,
          );
          const after = this.marginAt(position, intent.leverageBps);
          const difference = sub(after, position.margin);
          if (compare(difference, usdc.free) > 0)
            return refused('insufficient_balance', `free margin does not cover the ${formatAmount(difference)} more this leverage needs`);
          usdc.free = sub(usdc.free, difference);
          usdc.locked = add(usdc.locked, difference);
          position.margin = after;
          position.leverageBps = intent.leverageBps;
        }
        state.leverage.set(intent.symbol, { leverageBps: intent.leverageBps, marginMode: intent.marginMode });
        return accepted(null, null);
      }
      case 'update_isolated_margin': {
        const position = this.openIsolated(state, intent.symbol);
        const market = this.market(intent.symbol);
        const usdc = this.lockBalance(
          state,
          market.marginAccount?.name ?? null,
          market.marginAccount?.collateralAsset ?? market.quoteAsset,
        );
        if (intent.direction === 'add') {
          if (compare(intent.amount, usdc.free) > 0)
            return refused(
              'insufficient_balance',
              `free margin ${formatAmount(usdc.free)} does not cover the ${formatAmount(intent.amount)} to add`,
            );
          usdc.free = sub(usdc.free, intent.amount);
          usdc.locked = add(usdc.locked, intent.amount);
          position.margin = add(position.margin, intent.amount);
        } else {
          usdc.locked = sub(usdc.locked, intent.amount);
          usdc.free = add(usdc.free, intent.amount);
          position.margin = sub(position.margin, intent.amount);
        }
        state.marginChanges.set(prepared.nonce, {
          nonce: prepared.nonce,
          symbol: intent.symbol,
          direction: intent.direction,
          amount: intent.amount,
          appliedAt: this.clock(),
        });
        return accepted(prepared.nonce, null);
      }
      case 'approve_builder_fee':
        this.checkApprovalPlace(state, intent.builder, intent.maxFeeBps);
        if (compare(intent.maxFeeBps, ZERO) === 0) state.builderApprovals.delete(intent.builder.toLowerCase());
        else state.builderApprovals.set(intent.builder.toLowerCase(), intent.maxFeeBps);
        return accepted(null, null);
      case 'approve_agent': {
        const address = intent.agentAddress.toLowerCase();
        const name = intent.agentName.trim();
        for (const existing of [...state.agents.values()]) {
          if (existing.address !== address && existing.name.trim() === name) {
            state.agents.delete(existing.address);
            state.retiredAgents.add(existing.address);
          }
        }
        state.agents.set(address, { address, name: intent.agentName, validUntil: intent.validUntil });
        return accepted(null, null);
      }
      case 'revoke_agent': {
        const address = intent.agentAddress.toLowerCase();
        state.agents.delete(address);
        state.retiredAgents.add(address);
        return accepted(null, null);
      }
      case 'create_sub_account': {
        const id = `0x${createHash('sha256').update(`${this.venue.id}\u0000${state.owner}\u0000${prepared.nonce}`).digest('hex').slice(0, 40)}`;
        state.subAccounts.set(id, { subAccount: id, name: intent.name.trim() });
        this.account({ venueId: this.venue.id, owner: state.owner, subAccount: id });
        return accepted(id, null);
      }
      case 'usd_send': {
        const problem = this.sendProblem(state, intent);
        if (problem) return refused(problem.code, problem.detail);
        const to = this.account({ venueId: this.venue.id, owner: intent.destination.toLowerCase(), subAccount: null });
        const fee = this.isOpen(to) ? ZERO : parseAmount(TEST_VENUE_ACCOUNT_FEE);
        const arrivedAmount = sub(intent.amount, fee);
        const from = this.balance(state, intent.asset);
        from.free = sub(from.free, intent.amount);
        const into = this.balance(to, intent.asset);
        into.free = add(into.free, arrivedAmount);
        to.arrivals.push({
          arrivalId: `send:${state.owner}:${prepared.nonce}`,
          kind: 'transfer_in',
          asset: intent.asset,
          amount: arrivedAmount,
          arrivedAt: this.clock(),
          ...(fee === ZERO ? {} : { accountFee: fee }),
        });
        return accepted(prepared.nonce, null);
      }
      case 'sub_account_transfer': {
        const subState = this.account({ venueId: this.venue.id, owner: state.owner, subAccount: intent.subAccount });
        const into = intent.direction === 'into_sub_account';
        const fromState = into ? state : subState;
        if (compare(fromState.balances.get(intent.asset)?.free ?? ZERO, intent.amount) < 0) {
          return refused(
            'insufficient_balance',
            `free ${intent.asset} on the ${into ? 'main account' : 'sub-account'} does not cover the move (what is locked or held as margin stays)`,
          );
        }
        const from = this.balance(fromState, intent.asset);
        const to = this.balance(into ? subState : state, intent.asset);
        from.free = sub(from.free, intent.amount);
        to.free = add(to.free, intent.amount);
        const moved = { moveId: `own-move:${prepared.nonce}`, with: 'sub_account', asset: intent.asset, amount: intent.amount } as const;
        const movedAt = this.clock();
        state.ownMoves.push({ ...moved, direction: into ? 'out' : 'in', place: intent.subAccount, movedAt });
        subState.ownMoves.push({ ...moved, direction: into ? 'in' : 'out', place: state.owner, movedAt });
        state.transfers.set(prepared.nonce, {
          nonce: prepared.nonce,
          subAccount: intent.subAccount,
          direction: intent.direction,
          asset: intent.asset,
          amount: intent.amount,
          status: 'done',
          settledAt: this.clock(),
        });
        return accepted(prepared.nonce, null);
      }
      case 'spot_perps_transfer': {
        const toSpot = intent.direction === 'perps_to_spot';
        const from = toSpot ? this.balance(state, intent.asset) : this.spotOf(state, intent.asset);
        const to = toSpot ? this.spotOf(state, intent.asset) : this.balance(state, intent.asset);
        from.free = sub(from.free, intent.amount);
        to.free = add(to.free, intent.amount);
        return accepted(prepared.nonce, null);
      }
      case 'staking_transfer': {
        const balance = this.balance(state, intent.asset);
        const staking = state.staking;
        if (intent.direction === 'to_staking') {
          balance.free = sub(balance.free, intent.amount);
          balance.locked = add(balance.locked, intent.amount);
          staking.staked = add(staking.staked, intent.amount);
          return accepted(prepared.nonce, null);
        }
        if (staking.pending.length >= TEST_STAKING.maxPendingWithdrawals)
          return refused(
            'venue_rejected',
            `at most ${TEST_STAKING.maxPendingWithdrawals} staking withdrawals may be pending at once, and ${staking.pending.length} are pending; wait for one to arrive`,
          );
        staking.staked = sub(staking.staked, intent.amount);
        staking.pending.push({
          amount: intent.amount,
          requestedAt: now,
          arrivesAt: new Date(now.getTime() + TEST_STAKING.unstakingQueueSeconds * 1000),
          nonce: prepared.nonce,
        });
        return accepted(prepared.nonce, null);
      }
      case 'staking_delegate': {
        const validator = this.validatorOf(intent.validator);
        const staking = state.staking;
        if (intent.direction === 'delegate') {
          const held = staking.delegations.get(validator.address);
          staking.staked = sub(staking.staked, intent.amount);
          staking.delegations.set(validator.address, {
            amount: add(held?.amount ?? ZERO, intent.amount),
            lockUpEndsAt: new Date(now.getTime() + TEST_STAKING.delegationLockUpSeconds * 1000),
          });
          return accepted(prepared.nonce, null);
        }
        const held = staking.delegations.get(validator.address);
        if (!held) return refused('venue_rejected', `nothing is delegated to ${validator.name}`);
        const left = sub(held.amount, intent.amount);
        if (compare(left, ZERO) === 0) staking.delegations.delete(validator.address);
        else staking.delegations.set(validator.address, { ...held, amount: left });
        staking.staked = add(staking.staked, intent.amount);
        return accepted(prepared.nonce, null);
      }
      case 'vault_transfer': {
        const vault = this.vaultOf(intent.vault);
        const free = this.balance(state, intent.asset);
        const moved = {
          moveId: `own-move:${prepared.nonce}`,
          with: 'vault',
          asset: intent.asset,
          place: vault.address,
          movedAt: now,
        } as const;
        if (intent.direction === 'deposit') {
          free.free = sub(free.free, intent.amount);
          state.ownMoves.push({ ...moved, direction: 'out', amount: intent.amount });
          const held = state.vaults.get(vault.address);
          state.vaults.set(vault.address, {
            equity: add(held?.equity ?? ZERO, intent.amount),
            costBasis: add(held?.costBasis ?? ZERO, intent.amount),
            lockUpEndsAt: new Date(now.getTime() + vault.lockUpSeconds * 1000),
          });
          state.vaultTransfers.push({
            vault: vault.address,
            direction: 'deposit',
            amount: intent.amount,
            creditedAmount: intent.amount,
            leaderShare: null,
            transferredAt: now,
            nonce: prepared.nonce,
          });
          return accepted(prepared.nonce, null);
        }
        const held = state.vaults.get(vault.address);
        if (!held) return refused('venue_rejected', `the account holds nothing in ${vault.name}`);
        const basisOut = div(mul(held.costBasis, intent.amount), held.equity, 'floor');
        const gain = sub(intent.amount, basisOut);
        const leaderShare = compare(gain, ZERO) > 0 ? div(mul(gain, parseAmount(String(vault.profitShareBps))), BPS, 'floor') : ZERO;
        const credited = sub(intent.amount, leaderShare);
        free.free = add(free.free, credited);
        state.ownMoves.push({ ...moved, direction: 'in', amount: credited });
        const equity = sub(held.equity, intent.amount);
        if (compare(equity, ZERO) === 0) state.vaults.delete(vault.address);
        else state.vaults.set(vault.address, { ...held, equity, costBasis: sub(held.costBasis, basisOut) });
        state.vaultTransfers.push({
          vault: vault.address,
          direction: 'withdraw',
          amount: intent.amount,
          creditedAmount: credited,
          leaderShare,
          transferredAt: now,
          nonce: prepared.nonce,
        });
        return accepted(prepared.nonce, null);
      }
      case 'set_account_mode':
        if (state.modeTest.refuseSwitch !== null) return refused('venue_rejected', state.modeTest.refuseSwitch);
        this.changeMode(state, intent.mode);
        return accepted(null, null);
      case 'set_position_mode':
        if (intent.mode === 'hedge') state.hedged.add(intent.symbol);
        else state.hedged.delete(intent.symbol);
        return accepted(null, null);
      case 'move_position': {
        const market = this.market(intent.symbol);
        const subState = this.account({ venueId: this.venue.id, owner: state.owner, subAccount: intent.subAccount });
        const [from, to] = intent.direction === 'into_sub_account' ? [state, subState] : [subState, state];
        const moving = from.positions.get(intent.symbol);
        if (!moving) throw new Error(`move_position: no ${intent.symbol} position to move (validate() checks this first)`);
        const source = this.balance(from, market.quoteAsset);
        const target = this.balance(to, market.quoteAsset);
        source.locked = sub(source.locked, moving.margin);
        target.locked = add(target.locked, moving.margin);
        from.positions.delete(intent.symbol);
        to.positions.set(intent.symbol, moving);
        to.leverage.set(intent.symbol, { leverageBps: moving.leverageBps, marginMode: moving.marginMode });
        return accepted(prepared.nonce, null);
      }
      case 'market_margin_transfer': {
        const rule = this.marginAccountOf(intent.symbol);
        const into = intent.direction === 'into_market';
        const main = this.balance(state, intent.asset);
        const margin = this.marketMarginOf(state, rule.name);
        const from = into ? main : margin;
        if (compare(from.free, intent.amount) < 0) {
          return refused(
            'insufficient_balance',
            `free ${intent.asset} ${into ? 'on the main account' : `in ${rule.name}`} does not cover the move (what is locked or held as margin stays)`,
          );
        }
        const to = into ? margin : main;
        from.free = sub(from.free, intent.amount);
        to.free = add(to.free, intent.amount);
        return accepted(prepared.nonce, null);
      }
    }
  }

  private marketMarginOf(state: AccountState, name: string): { free: Amount; locked: Amount } {
    let b = state.marketMargins.get(name);
    if (!b) {
      b = { free: ZERO, locked: ZERO };
      state.marketMargins.set(name, b);
    }
    return b;
  }

  private lockBalance(state: AccountState, marginAccount: string | null, asset: string): { free: Amount; locked: Amount } {
    if (marginAccount === SPOT_POCKET) return this.spotOf(state, asset);
    return marginAccount === null ? this.balance(state, asset) : this.marketMarginOf(state, marginAccount);
  }

  private spotOf(state: AccountState, asset: string): { free: Amount; locked: Amount } {
    let b = state.spot.get(asset);
    if (!b) {
      b = { free: ZERO, locked: ZERO };
      state.spot.set(asset, b);
    }
    return b;
  }

  private changeMode(state: AccountState, mode: VenueAccountMode): void {
    if (mode === 'standard') {
      for (const [asset, b] of state.balances) {
        if (asset === 'USDC' || b.free === ZERO) continue;
        const spot = this.spotOf(state, asset);
        spot.free = add(spot.free, b.free);
        b.free = ZERO;
      }
    } else if (state.mode === 'standard') {
      for (const [asset, b] of state.spot) {
        const main = this.balance(state, asset);
        main.free = add(main.free, b.free);
        main.locked = add(main.locked, b.locked);
      }
      state.spot.clear();
    }
    state.mode = mode;
  }

  private dailyActionLimit(mode: VenueAccountMode): number | null {
    return mode === 'standard' ? null : DAILY_ACTION_LIMIT;
  }

  private openInterestOf(symbol: string): Amount {
    let open = ZERO;
    for (const state of this.accounts.values()) {
      const p = state.positions.get(symbol);
      if (p && p.side === 'long') open = add(open, p.size);
    }
    return open;
  }

  private longShortOf(symbol: string): UserVenueLongShort {
    let longAccounts = 0;
    let shortAccounts = 0;
    for (const state of this.accounts.values()) {
      const p = state.positions.get(symbol);
      if (!p || p.size === ZERO) continue;
      if (p.side === 'long') longAccounts += 1;
      else shortAccounts += 1;
    }
    return { longAccounts, shortAccounts };
  }

  private place(
    state: AccountState,
    intent: PlaceUserOrderIntent,
    cloid: string,
    builderFee: PreparedVenueAction['builderFee'],
    refused: (code: VenueRefusalCode, detail: string) => VenueSubmitOutcome,
    accepted: (venueRef: string | null, order: UserVenueOrder | null) => VenueSubmitOutcome,
  ): VenueSubmitOutcome {
    if (intent.trigger) return this.placeTrigger(state, intent, cloid, builderFee, refused, accepted);
    const market = this.market(intent.symbol);
    const perp = market.kind === 'perpetual';
    const crossesPrice = (resting: OrderState) =>
      intent.side === 'buy' ? compare(resting.order.price, intent.price) <= 0 : compare(resting.order.price, intent.price) >= 0;
    const contra = () => this.bookOf(market.symbol).filter((o) => o.order.side !== intent.side);

    const setting = perp ? state.leverage.get(market.symbol) : undefined;
    if (perp && !setting) return refused('leverage_not_set', `no leverage is set on ${market.symbol} for this account`);
    const position = perp ? state.positions.get(market.symbol) : undefined;
    const held = position !== undefined && position.size !== ZERO ? position : undefined;
    if (perp && intent.reduceOnly) {
      if (!held || (held.side === 'long') === (intent.side === 'buy'))
        return refused('venue_rejected', 'reduce-only order would open or grow a position');
      if (compare(intent.amount, held.size) > 0) return refused('venue_rejected', 'reduce-only order is larger than the position');
    } else if (perp) {
      const book = this.bookOf(market.symbol);
      const opposite = [...state.orders.values()].some(
        (o) =>
          o.order.symbol === market.symbol &&
          o.order.side !== intent.side &&
          !o.order.reduceOnly &&
          o.order.trigger?.state !== 'waiting' &&
          isLive(o) &&
          !(book.includes(o) && crossesPrice(o)),
      );
      if (opposite) return refused('not_offered', 'opening orders on both sides of one market are not offered on the TEST simulator');
    }

    if (intent.timeInForce === 'ALO' && contra().some((o) => o.account !== state && crossesPrice(o)))
      return refused('venue_rejected', 'post-only order would take liquidity');

    const { lockAsset, lockPerUnit, lockAmount, closeLockPerUnit, closing } = this.orderLock(market, intent, setting, builderFee, state);
    const marginAccount =
      perp && market.marginAccount ? market.marginAccount.name : !perp && state.mode === 'standard' ? SPOT_POCKET : null;
    const balance = this.lockBalance(state, marginAccount, lockAsset);
    const crossLoss = perp && !marginAccount && !intent.reduceOnly ? this.crossLoss(state, lockAsset) : ZERO;
    if (compare(add(balance.free, crossLoss), lockAmount) < 0)
      return refused(
        'insufficient_balance',
        `free ${lockAsset}${marginAccount === SPOT_POCKET ? ' in spot' : marginAccount ? ` in ${marginAccount}` : ''} does not cover ${perp ? 'the margin and fees' : 'what'} this order locks`,
      );
    for (const own of contra().filter((o) => o.account === state && crossesPrice(o))) this.release(own, 'canceled', 'self_trade');
    balance.free = sub(balance.free, lockAmount);
    balance.locked = add(balance.locked, lockAmount);

    this.venueOrderCounter += 1;
    this.seqCounter += 1;
    const order: OrderState = {
      account: state,
      seq: this.seqCounter,
      placedAt: this.clock(),
      builderFee,
      leverageBps: setting?.leverageBps ?? null,
      marginMode: setting?.marginMode ?? null,
      lockPerUnit,
      ...(closing !== ZERO ? { closeLockPerUnit, closing } : {}),
      marginAccount,
      order: {
        venueOrderId: `sim-${this.venueOrderCounter}`,
        venueClientOrderId: cloid,
        symbol: market.symbol,
        side: intent.side,
        type: intent.type,
        timeInForce: intent.timeInForce,
        price: intent.price,
        amount: intent.amount,
        filled: ZERO,
        remaining: intent.amount,
        averagePrice: null,
        status: 'open',
        locked: lockAmount,
        lockedAsset: lockAsset,
        reduceOnly: intent.reduceOnly,
        origin: 'user',
        originRef: null,
        ...(intent.label ? { label: intent.label } : {}),
      },
    };
    this.makeNewest(state, cloid, order);

    const ordered = contra()
      .filter(crossesPrice)
      .sort(
        (a, b) => (intent.side === 'buy' ? compare(a.order.price, b.order.price) : compare(b.order.price, a.order.price)) || a.seq - b.seq,
      );
    for (const maker of ordered) {
      if (order.order.remaining === ZERO || !isLive(order)) break;
      if (!isLive(maker)) continue;
      const qty = min(order.order.remaining, this.fillable(maker));
      if (qty === ZERO) continue;
      this.fill(market, maker, order, qty, maker.order.price);
    }

    if (order.order.remaining !== ZERO && isLive(order)) {
      if (intent.type === 'market' || intent.timeInForce === 'IOC') {
        this.release(order, 'canceled');
      } else {
        this.bookOf(market.symbol).push(order);
        this.bumpBook(market.symbol);
      }
    }
    return accepted(order.order.venueOrderId, order.order);
  }

  private orderLock(
    market: SimMarketConfig,
    intent: LockedBy,
    setting: { leverageBps: number } | undefined,
    builderFee: PreparedVenueAction['builderFee'],
    state: AccountState,
  ): { lockAsset: string; lockPerUnit: Amount; lockAmount: Amount; closeLockPerUnit: Amount; closing: Amount } {
    const maxFeeBps = add(this.chargedFeeBps(market, 'taker', state), builderFee?.feeBps ?? ZERO);
    const feeBuffer = (notional: Amount) => div(mul(notional, maxFeeBps, QUOTE_ROUND), BPS, QUOTE_ROUND);
    let lockAsset: string;
    let lockPerUnit: Amount;
    if (market.kind === 'perpetual') {
      lockAsset = market.marginAccount?.collateralAsset ?? market.quoteAsset;
      lockPerUnit = add(this.marginPerUnit(intent, setting), feeBuffer(intent.price));
      const closing = this.closingPart(state, market, intent);
      if (closing !== ZERO) {
        const closeLockPerUnit = feeBuffer(intent.price);
        const lockAmount = add(mul(lockPerUnit, sub(intent.amount, closing), QUOTE_ROUND), mul(closeLockPerUnit, closing, QUOTE_ROUND));
        return { lockAsset, lockPerUnit, lockAmount, closeLockPerUnit, closing };
      }
    } else if (intent.side === 'buy') {
      lockAsset = market.quoteAsset;
      lockPerUnit = intent.price;
    } else {
      lockAsset = market.baseAsset;
      lockPerUnit = parseAmount('1');
    }
    return {
      lockAsset,
      lockPerUnit,
      lockAmount: mul(lockPerUnit, intent.amount, QUOTE_ROUND),
      closeLockPerUnit: lockPerUnit,
      closing: ZERO,
    };
  }

  private closingPart(state: AccountState, market: SimMarketConfig, intent: LockedBy): Amount {
    if (intent.reduceOnly) return ZERO;
    const held = state.positions.get(market.symbol);
    if (!held || held.size === ZERO || (held.side === 'long') === (intent.side === 'buy')) return ZERO;
    let claimed = ZERO;
    for (const o of state.orders.values())
      if (o.order.symbol === market.symbol && o.order.side === intent.side && isLive(o)) claimed = add(claimed, o.closing ?? ZERO);
    return min(intent.amount, max(ZERO, sub(held.size, claimed)));
  }

  private coverClosing(market: SimMarketConfig, side: OrderState, qty: Amount): boolean {
    const closing = side.closing ?? ZERO;
    if (market.kind !== 'perpetual' || side.order.reduceOnly || closing === ZERO) return true;
    const held = side.account.positions.get(market.symbol);
    const against = held && held.size !== ZERO && (held.side === 'long') !== (side.order.side === 'buy') ? held.size : ZERO;
    const closes = min(qty, closing);
    const excess = sub(closes, min(closes, against));
    if (excess === ZERO) return true;
    const remaining = side.order.remaining;
    const lockAt = (c: Amount) =>
      add(mul(side.lockPerUnit, sub(remaining, c), QUOTE_ROUND), mul(side.closeLockPerUnit ?? side.lockPerUnit, c, QUOTE_ROUND));
    const topUp = max(ZERO, sub(lockAt(sub(closing, excess)), lockAt(closing)));
    const balance = this.lockBalance(side.account, side.marginAccount, side.order.lockedAsset);
    if (compare(balance.free, topUp) < 0) return false;
    balance.free = sub(balance.free, topUp);
    balance.locked = add(balance.locked, topUp);
    side.closing = sub(closing, excess);
    side.order = { ...side.order, locked: add(side.order.locked, topUp) };
    return true;
  }

  private lockOfNext(o: OrderState, qty: Amount, round: 'floor' | typeof QUOTE_ROUND): { lock: Amount; closing: Amount } {
    const closing = min(qty, o.closing ?? ZERO);
    const lock = add(mul(o.lockPerUnit, sub(qty, closing), round), mul(o.closeLockPerUnit ?? o.lockPerUnit, closing, round));
    return { lock, closing };
  }

  private marginPerUnit(intent: LockedBy, setting: { leverageBps: number } | undefined): Amount {
    if (intent.reduceOnly) return ZERO;
    return div(mul(intent.price, BPS), parseAmount(String(setting!.leverageBps)), QUOTE_ROUND);
  }

  private builderApplies(intent: PlaceUserOrderIntent): boolean {
    return !(this.market(intent.symbol).kind === 'spot' && intent.side === 'buy');
  }

  private builderFeeCap(symbol: string): Amount | null {
    const cap = this.market(symbol).builderFeeCapBps;
    return cap?.known ? cap.value : null;
  }

  private feeOn(basis: Amount, feeBps: Amount): Amount {
    return div(mul(basis, feeBps, QUOTE_ROUND), BPS, QUOTE_ROUND);
  }

  private priceBandOf(market: SimMarketConfig): MaybeKnown<UserVenuePriceBand> {
    const own = this.marketState.get(market.symbol);
    if (!own) return { known: false };
    const widthBps = own.dynamicBand?.widthBps ?? own.priceBandBps;
    if (widthBps === null) return { known: false };
    let bid: Amount | null = null;
    let ask: Amount | null = null;
    for (const o of this.bookOf(market.symbol)) {
      if (o.order.side === 'buy' && (bid === null || compare(o.order.price, bid) > 0)) bid = o.order.price;
      if (o.order.side === 'sell' && (ask === null || compare(o.order.price, ask) < 0)) ask = o.order.price;
    }
    const bookMid = bid !== null && ask !== null ? div(add(bid, ask), parseAmount('2'), 'floor') : (bid ?? ask);
    const bandReference = bookMid ?? (market.kind === 'perpetual' ? (this.marks.get(market.symbol) ?? null) : null);
    if (bandReference === null) return { known: false };
    const reach = div(mul(bandReference, widthBps, 'floor'), BPS, 'floor');
    const bandLow = max(ZERO, sub(bandReference, reach));
    const bandHigh = add(bandReference, reach);
    const usualWidthBps = own.priceBandBps ?? widthBps;
    const widened = own.dynamicBand !== null && compare(widthBps, usualWidthBps) > 0;
    const reason = widened && own.dynamicBand ? own.dynamicBand.reason : null;
    return {
      known: true,
      value: { widthBps, usualWidthBps, bandReference, bandLow, bandHigh, widened, reason },
    };
  }

  private checkPublishedRules(state: AccountState, market: SimMarketConfig, intent: PlaceUserOrderIntent): void {
    const own = this.marketState.get(market.symbol)!;
    const quote = market.quoteAsset;
    let bid: Amount | null = null;
    let ask: Amount | null = null;
    for (const o of this.bookOf(market.symbol)) {
      if (o.order.side === 'buy' && (bid === null || compare(o.order.price, bid) > 0)) bid = o.order.price;
      if (o.order.side === 'sell' && (ask === null || compare(o.order.price, ask) < 0)) ask = o.order.price;
    }
    const reference = bid !== null && ask !== null ? div(add(bid, ask), parseAmount('2'), 'floor') : (bid ?? ask);
    const valuedAt = intent.type === 'market' && reference !== null ? reference : intent.price;
    // External: Hyperliquid takes a sale of all the whole steps of a coin at any worth (its test network, 25 Dec 2026).
    const has = [state.balances, state.spot].reduce((n, side) => {
      const b = side.get(market.baseAsset);
      return b ? add(n, add(b.free, b.locked)) : n;
    }, ZERO);
    const sellsAll = market.kind === 'spot' && intent.side === 'sell' && intent.amount >= has - (has % market.lotSize);
    if (own.minOrderNotional !== null && !sellsAll && compare(mul(intent.amount, valuedAt, 'floor'), own.minOrderNotional) < 0) {
      refuse(
        this.venue.id,
        'order_below_venue_min',
        `the order's value is below the smallest order on ${market.symbol}, ${formatAmount(own.minOrderNotional)} ${quote}`,
      );
    }
    const effectiveBandBps = own.dynamicBand?.widthBps ?? own.priceBandBps;
    const bandRef = reference ?? (market.kind === 'perpetual' ? (this.marks.get(market.symbol) ?? null) : null);
    if (effectiveBandBps !== null && intent.type === 'limit' && !intent.trigger && bandRef !== null) {
      const reach = div(mul(bandRef, effectiveBandBps, 'floor'), BPS, 'floor');
      const low = max(ZERO, sub(bandRef, reach));
      const high = add(bandRef, reach);
      if (compare(intent.price, low) < 0 || compare(intent.price, high) > 0) {
        refuse(
          this.venue.id,
          'price_outside_venue_band',
          `${market.symbol} takes limit prices from ${formatAmount(low)} to ${formatAmount(high)} ${quote} right now (within ${formatAmount(effectiveBandBps)} bps of ${formatAmount(bandRef)})`,
        );
      }
    }
    if (own.maxOpenOrders !== null) {
      const open = [...state.orders.values()].filter(isLive).length;
      if (open >= own.maxOpenOrders) {
        refuse(
          this.venue.id,
          'open_orders_above_venue_cap',
          `this account has ${open} open orders and ${this.venue.displayName} allows ${own.maxOpenOrders}`,
        );
      }
    }
  }

  private bookOf(symbol: string): OrderState[] {
    return this.resting.get(symbol) as OrderState[];
  }

  private bumpBook(symbol: string): void {
    this.bookSequence.set(symbol, (this.bookSequence.get(symbol) ?? 1) + 1);
    if (this.heldBookMoves) this.heldBookMoves.add(symbol);
    else for (const listener of this.bookMoveListeners) listener(symbol);
  }

  private readonly bookMoveListeners = new Set<(symbol: string) => void>();
  private heldBookMoves: Set<string> | null = null;

  async holdBookMoves<T>(fn: () => Promise<T>): Promise<T> {
    if (this.heldBookMoves) return fn();
    const held = new Set<string>();
    this.heldBookMoves = held;
    try {
      return await fn();
    } finally {
      this.heldBookMoves = null;
      for (const symbol of held) for (const listener of this.bookMoveListeners) listener(symbol);
    }
  }

  onBookMove(listener: (symbol: string) => void): () => void {
    this.bookMoveListeners.add(listener);
    return () => this.bookMoveListeners.delete(listener);
  }

  private fill(market: SimMarketConfig, maker: OrderState, taker: OrderState, qty: Amount, price: Amount): void {
    for (const side of [maker, taker])
      if (!this.coverClosing(market, side, qty)) {
        this.release(side, 'canceled', 'margin');
        return;
      }
    const now = this.clock();
    for (const [side, role] of [
      [maker, 'maker'],
      [taker, 'taker'],
    ] as const) {
      const feeBps = this.chargedFeeBps(market, role, side.account);
      const feeInBase = market.kind === 'spot' && side.order.side === 'buy';
      const feeBasis = feeInBase ? qty : mul(price, qty, QUOTE_ROUND);
      const venueFeeDue = div(mul(feeBasis, feeBps, QUOTE_ROUND), BPS, QUOTE_ROUND);
      // External: Hyperliquid builder codes do not apply to the buying side of spot trades (builder-codes page).
      const builderApplies = side.builderFee !== null && !feeInBase;
      let builderFee = builderApplies ? div(mul(feeBasis, side.builderFee!.feeBps, QUOTE_ROUND), BPS, QUOTE_ROUND) : ZERO;
      let venueFee = venueFeeDue;
      const was = market.kind === 'perpetual' ? side.account.positions.get(market.symbol) : undefined;
      const positionBefore = !was || was.size === ZERO ? ZERO : was.side === 'long' ? was.size : sub(ZERO, was.size);
      const { realisedPnl, uncharged } = this.settle(market, side, qty, price, add(venueFee, builderFee));
      const builderCut = min(builderFee, uncharged);
      builderFee = sub(builderFee, builderCut);
      venueFee = sub(venueFee, sub(uncharged, builderCut));

      const o = side.order;
      const filled = add(o.filled, qty);
      const remaining = sub(o.amount, filled);
      const averagePrice = o.averagePrice === null ? price : div(add(mul(o.averagePrice, o.filled), mul(price, qty)), filled);
      side.order = { ...o, filled, remaining, averagePrice, status: remaining === ZERO ? 'filled' : 'partially_filled' };
      if (remaining === ZERO) this.release(side, 'filled');
      if (!o.reduceOnly) this.armChildren(side);
      else if (side.parent) this.cancelLinked(side);

      if (builderFee > ZERO) {
        const b = side.builderFee!.builder.toLowerCase();
        const asset = feeInBase ? market.baseAsset : market.quoteAsset;
        const byAsset = this.builderEarned.get(b) ?? new Map<string, Amount>();
        byAsset.set(asset, add(byAsset.get(asset) ?? ZERO, builderFee));
        this.builderEarned.set(b, byAsset);
      }
      this.fillCounter += 1;
      side.account.fills.push({
        fillId: `sim-fill-${this.fillCounter}`,
        venueClientOrderId: o.venueClientOrderId,
        symbol: market.symbol,
        side: o.side,
        price,
        amount: qty,
        role,
        venueFee,
        builderFee,
        feeAsset: feeInBase ? market.baseAsset : market.quoteAsset,
        realisedPnl,
        filledAt: now,
        ...(market.kind === 'perpetual' ? { positionBefore } : {}),
      });
    }
    const prints = this.prints.get(market.symbol) ?? [];
    this.printCounter += 1;
    prints.push({
      tradeId: `sim-print-${this.printCounter}`,
      symbol: market.symbol,
      price,
      amount: qty,
      takerSide: taker.order.side,
      tradedAt: now,
    });
    if (prints.length > PRINTS_KEPT) prints.splice(0, prints.length - PRINTS_KEPT);
    this.prints.set(market.symbol, prints);
    this.bumpBook(market.symbol);
    if (market.kind === 'perpetual' && !market.oracle) {
      this.marks.set(market.symbol, price);
      this.samplePrices(market.symbol);
    }
    for (const state of new Set([maker.account, taker.account]))
      state.valueAtFills.push({ at: now, value: this.perpEquityOf(state).equity });
    this.lastTrades.set(market.symbol, price);
    if (market.kind === 'perpetual') {
      for (const side of [maker, taker]) {
        if (!side.order.reduceOnly) continue;
        const p = side.account.positions.get(market.symbol);
        if (!p || p.size === ZERO) this.cancelProtections(side.account, market.symbol, taker);
      }
    }
  }

  private fillable(o: OrderState): Amount {
    if (!o.order.reduceOnly) return o.order.remaining;
    const p = o.account.positions.get(o.order.symbol);
    if (!p || p.size === ZERO || (p.side === 'long') !== (o.order.side === 'sell')) return ZERO;
    return min(o.order.remaining, p.size);
  }

  private cancelProtections(state: AccountState, symbol: string, except: OrderState): void {
    for (const o of [...state.orders.values()]) {
      if (o === except || o.order.symbol !== symbol || !o.order.reduceOnly || !isLive(o)) continue;
      this.release(o, 'canceled', 'position_closed');
    }
  }

  private cancelLinked(leg: OrderState): void {
    for (const o of [...leg.account.orders.values()]) {
      if (o === leg || o.parent !== leg.parent || !isLive(o) || o.order.trigger?.state !== 'waiting') continue;
      this.release(o, 'canceled', 'linked');
    }
  }

  private armChildren(entry: OrderState): void {
    for (const o of entry.account.orders.values()) {
      if (o.parent !== entry || !isLive(o) || o.order.trigger?.state !== 'waiting') continue;
      if (o.sentWithEntry) {
        if (entry.order.status === 'filled') this.standNow(o);
        continue;
      }
      const amount = min(o.requested ?? o.order.amount, entry.order.filled);
      if (amount !== ZERO) o.order = { ...o.order, amount, remaining: amount };
    }
  }

  private standNow(exit: OrderState): void {
    const { waitsForEntry: _waited, ...live } = exit.order;
    exit.order = live;
  }

  private placeTrigger(
    state: AccountState,
    intent: PlaceUserOrderIntent,
    cloid: string,
    builderFee: PreparedVenueAction['builderFee'],
    refused: (code: VenueRefusalCode, detail: string) => VenueSubmitOutcome,
    accepted: (venueRef: string | null, order: UserVenueOrder | null) => VenueSubmitOutcome,
    entry: OrderState | null = null,
  ): VenueSubmitOutcome {
    const market = this.market(intent.symbol);
    const trigger = intent.trigger as VenueTrigger;
    const spot = market.kind !== 'perpetual';
    const opens = !spot && isTriggerEntry(intent);
    const setting = state.leverage.get(market.symbol);
    if (!spot && !setting) return refused('leverage_not_set', `no leverage is set on ${market.symbol} for this account`);
    let parent: OrderState | null = entry;
    if (!spot && !entry && intent.parentClientOrderKey) {
      if (!this.linksExits(market.symbol)) return refused('not_offered', 'an order attached to an entry is not offered on this market');
      parent = state.orders.get(venueClientOrderId(this.venue.id, intent.parentClientOrderKey)) ?? null;
      if (!parent || parent.order.symbol !== market.symbol || parent.order.reduceOnly)
        return refused('venue_rejected', 'the entry order this protection is attached to is not an opening order on this account');
      if (parent.order.side === intent.side) return refused('venue_rejected', 'a protection closes its entry: it is on the other side');
      if (compare(intent.amount, parent.order.amount) > 0) return refused('venue_rejected', 'a protection is larger than its entry order');
      if (!isLive(parent) && parent.order.filled === ZERO)
        return refused('venue_rejected', 'the entry order ended without a fill: there is nothing to protect');
    } else if (!spot && !entry && !opens) {
      const p = state.positions.get(market.symbol);
      const held = p !== undefined && p.size !== ZERO ? p : undefined;
      if (!held || (held.side === 'long') === (intent.side === 'buy'))
        return refused('venue_rejected', 'reduce-only order would open or grow a position');
      if (compare(intent.amount, held.size) > 0) return refused('venue_rejected', 'reduce-only order is larger than the position');
    }
    const waits = entry !== null && isLive(entry);
    const unfilledEntry = waits || parent?.order.filled === ZERO ? (parent?.order ?? null) : null;
    const now = unfilledEntry ? unfilledEntry.price : this.sourcePrice(market.symbol, trigger.source);
    if (opens && now !== null && firesAtOnce({ side: intent.side, trigger }, now))
      return refused(
        'venue_rejected',
        `the ${trigger.source} price is ${formatAmount(now)}: an entry waiting for ${formatAmount(trigger.price)} on this side would fire at once`,
      );
    if (now !== null && crossed(intent.side, trigger, now)) {
      const want = (trigger.role === 'take_profit') === (intent.side === 'sell') ? 'above' : 'below';
      return refused(
        'venue_rejected',
        `a ${trigger.role === 'take_profit' ? 'take profit' : 'stop loss'} on this side must trigger ${want} the ${unfilledEntry ? "entry's limit" : trigger.source} price ${formatAmount(now)}: this one would fire at once`,
      );
    }
    const { lockAsset, lockPerUnit } = this.orderLock(market, intent, setting, builderFee, state);
    const amount = !entry && parent && parent.order.filled !== ZERO ? min(intent.amount, parent.order.filled) : intent.amount;
    const lockAmount = opens ? ZERO : mul(lockPerUnit, intent.amount, QUOTE_ROUND);
    const marginAccount = market.marginAccount ? market.marginAccount.name : null;
    const balance = this.lockBalance(state, marginAccount, lockAsset);
    if (compare(balance.free, lockAmount) < 0)
      return refused(
        'insufficient_balance',
        spot
          ? `free ${lockAsset} does not cover this stop: the venue locks it when the stop is placed`
          : `free ${lockAsset} does not cover the most this trigger order can pay in fees`,
      );
    balance.free = sub(balance.free, lockAmount);
    balance.locked = add(balance.locked, lockAmount);
    this.venueOrderCounter += 1;
    this.seqCounter += 1;
    const order: OrderState = {
      account: state,
      seq: this.seqCounter,
      placedAt: this.clock(),
      builderFee,
      leverageBps: setting && !spot ? setting.leverageBps : null,
      marginMode: setting && !spot ? setting.marginMode : null,
      lockPerUnit,
      marginAccount,
      parent,
      ...(entry ? { sentWithEntry: true } : {}),
      requested: intent.amount,
      order: {
        venueOrderId: `sim-${this.venueOrderCounter}`,
        venueClientOrderId: cloid,
        symbol: market.symbol,
        side: intent.side,
        type: intent.type,
        timeInForce: intent.timeInForce,
        price: intent.price,
        amount,
        filled: ZERO,
        remaining: amount,
        averagePrice: null,
        status: 'open',
        locked: lockAmount,
        lockedAsset: lockAsset,
        reduceOnly: !spot && !opens,
        trigger: { price: trigger.price, source: trigger.source, role: trigger.role, state: 'waiting', triggeredAt: null, failure: null },
        parentClientOrderId: parent?.order.venueClientOrderId ?? null,
        ...(waits ? { waitsForEntry: true } : {}),
        cancelReason: null,
        origin: opens ? 'user' : trigger.role === 'take_profit' ? 'take_profit' : 'stop',
        originRef: null,
        ...(intent.label ? { label: intent.label } : {}),
      },
    };
    this.makeNewest(state, cloid, order);
    this.triggers.get(market.symbol)!.push(order);
    return accepted(order.order.venueOrderId, order.order);
  }

  private sourcePrice(symbol: string, source: VenueTriggerSource): Amount | null {
    return (source === 'mark' ? this.marks.get(symbol) : this.lastTrades.get(symbol)) ?? null;
  }

  private runTriggers(): void {
    if (this.firing) return;
    this.firing = true;
    try {
      for (let round = 0; round < 100; round += 1) {
        let fired = false;
        for (const [symbol, waiting] of this.triggers) {
          for (const o of [...waiting].sort((a, b) => a.seq - b.seq)) {
            const trigger = o.order.trigger;
            if (!isLive(o) || !trigger || trigger.state !== 'waiting') continue;
            if (o.order.waitsForEntry || (o.parent && o.parent.order.filled === ZERO)) continue;
            const now = this.sourcePrice(symbol, trigger.source);
            if (now === null || !crossed(o.order.side, trigger, now)) continue;
            this.fire(o);
            fired = true;
          }
        }
        if (!fired) return;
      }
      throw new Error('TEST simulator invariant: trigger orders kept firing for 100 rounds');
    } finally {
      this.firing = false;
    }
  }

  private fire(o: OrderState): void {
    const state = o.account;
    const market = this.market(o.order.symbol);
    const waiting = this.triggers.get(market.symbol)!;
    waiting.splice(waiting.indexOf(o), 1);
    let qty = o.order.remaining;
    const enters = market.kind === 'perpetual' && !o.order.reduceOnly;
    if (enters && !this.lockAtTrigger(o, market)) {
      this.release(o, 'canceled', 'margin');
      return;
    }
    if (market.kind === 'perpetual' && !enters) {
      const p = state.positions.get(market.symbol);
      const held = p && p.size !== ZERO && (p.side === 'long') === (o.order.side === 'sell') ? p : undefined;
      if (!held) {
        this.release(o, 'canceled', 'position_closed');
        return;
      }
      qty = min(qty, held.size);
    }
    if (o.parent && !o.sentWithEntry) qty = min(qty, o.parent.order.filled);
    const balance = this.lockBalance(state, o.marginAccount, o.order.lockedAsset);
    const lock = enters ? o.order.locked : mul(o.lockPerUnit, qty, QUOTE_ROUND);
    balance.locked = add(sub(balance.locked, o.order.locked), lock);
    balance.free = sub(add(balance.free, o.order.locked), lock);
    const at = this.clock();
    o.order = {
      ...o.order,
      amount: qty,
      remaining: qty,
      locked: lock,
      trigger: { ...o.order.trigger!, state: 'triggered', triggeredAt: at },
    };
    const sell = o.order.side === 'sell';
    const band = o.order.type === 'limit' ? this.priceBandOf(market) : { known: false as const };
    if (band.known && (compare(o.order.price, band.value.bandLow) < 0 || compare(o.order.price, band.value.bandHigh) > 0)) {
      this.failTrigger(
        o,
        `${market.symbol} takes limit prices from ${formatAmount(band.value.bandLow)} to ${formatAmount(band.value.bandHigh)} ${market.quoteAsset} right now, so the triggered order at ${formatAmount(o.order.price)} ${market.quoteAsset} did not rest`,
      );
      return;
    }
    const ordered = this.bookOf(market.symbol)
      .filter((m) => m.account !== state && m.order.side !== o.order.side)
      .filter((m) => (sell ? compare(m.order.price, o.order.price) >= 0 : compare(m.order.price, o.order.price) <= 0))
      .sort((a, b) => (sell ? compare(b.order.price, a.order.price) : compare(a.order.price, b.order.price)) || a.seq - b.seq);
    for (const maker of ordered) {
      if (o.order.remaining === ZERO || !isLive(o)) break;
      if (!isLive(maker)) continue;
      const qty = min(this.fillable(o), this.fillable(maker));
      if (qty === ZERO) continue;
      this.fill(market, maker, o, qty, maker.order.price);
    }
    if (o.order.remaining === ZERO || !isLive(o)) return;
    if (o.order.type === 'limit') {
      this.bookOf(market.symbol).push(o);
      this.bumpBook(market.symbol);
      return;
    }
    if (o.order.filled === ZERO) {
      this.failTrigger(
        o,
        `no ${sell ? 'buy' : 'sell'} order rests at or ${sell ? 'above' : 'below'} the worst price ${formatAmount(o.order.price)} ${market.quoteAsset}, so the triggered order did not fill`,
      );
      return;
    }
    this.release(o, 'canceled');
  }

  /** External: a waiting entry holds no margin; the venue checks it when the trigger sends the order ("margin checks happen on the opening of a new order"), and ends the order for missing margin. */
  private lockAtTrigger(o: OrderState, market: SimMarketConfig): boolean {
    if (o.leverageBps === null) return false;
    const lock = this.orderLock(market, o.order, { leverageBps: o.leverageBps }, o.builderFee, o.account);
    const balance = this.lockBalance(o.account, o.marginAccount, lock.lockAsset);
    if (compare(balance.free, lock.lockAmount) < 0) return false;
    balance.free = sub(balance.free, lock.lockAmount);
    balance.locked = add(balance.locked, lock.lockAmount);
    o.lockPerUnit = lock.lockPerUnit;
    if (lock.closing !== ZERO) Object.assign(o, { closeLockPerUnit: lock.closeLockPerUnit, closing: lock.closing });
    o.order = { ...o.order, locked: lock.lockAmount };
    return true;
  }

  private failTrigger(o: OrderState, failure: string): void {
    this.release(o, 'rejected');
    const trigger = o.order.trigger;
    if (!trigger) throw new Error('TEST simulator invariant: only a trigger order fails as one');
    o.order = { ...o.order, trigger: { ...trigger, state: 'failed', failure } };
  }

  private settle(
    market: SimMarketConfig,
    side: OrderState,
    qty: Amount,
    price: Amount,
    fees: Amount,
  ): { realisedPnl: Amount | null; uncharged: Amount } {
    const state = side.account;
    const o = side.order;
    const next = this.lockOfNext(side, qty, QUOTE_ROUND);
    if (next.closing !== ZERO) side.closing = sub(side.closing ?? ZERO, next.closing);
    const lockForQty = min(o.locked, next.lock);
    const lockBalance = this.lockBalance(state, side.marginAccount, o.lockedAsset);
    lockBalance.locked = sub(lockBalance.locked, lockForQty);
    side.order = { ...o, locked: sub(o.locked, lockForQty) };

    if (market.kind === 'spot') {
      const pocket = side.marginAccount === SPOT_POCKET ? SPOT_POCKET : null;
      const base = this.lockBalance(state, pocket, market.baseAsset);
      const quote = this.lockBalance(state, pocket, market.quoteAsset);
      const notional = mul(price, qty, QUOTE_ROUND);
      if (o.side === 'buy') {
        quote.free = add(quote.free, sub(lockForQty, notional));
        base.free = add(base.free, sub(qty, fees));
      } else {
        quote.free = add(quote.free, sub(notional, fees));
      }
      return { realisedPnl: null, uncharged: ZERO };
    }

    const usdc = this.lockBalance(state, market.marginAccount?.name ?? null, market.marginAccount?.collateralAsset ?? market.quoteAsset);
    const current = state.positions.get(market.symbol);
    const held = current && current.size !== ZERO ? current : undefined;
    if (!o.reduceOnly && held && (held.side === 'long') !== (o.side === 'buy')) {
      const closeQty = min(qty, held.size);
      const openQty = sub(qty, closeQty);
      const [closeFee = ZERO, openFee = ZERO] = openQty === ZERO ? [fees, ZERO] : proRata(fees, [closeQty, openQty]);
      const closeLock =
        openQty === ZERO ? lockForQty : min(lockForQty, mul(side.closeLockPerUnit ?? side.lockPerUnit, closeQty, QUOTE_ROUND));
      const openLock = sub(lockForQty, closeLock);
      const closed = this.closePart(usdc, held, { price, qty: closeQty, lockForQty: closeLock, fees: closeFee });
      const opened =
        openQty === ZERO
          ? { uncharged: ZERO }
          : this.openPart({ state, market, side, usdc }, { price, qty: openQty, lockForQty: openLock, fees: openFee });
      return { realisedPnl: closed.realisedPnl, uncharged: add(closed.uncharged, opened.uncharged) };
    }
    if (!o.reduceOnly) {
      this.openPart({ state, market, side, usdc }, { price, qty, lockForQty, fees });
      return { realisedPnl: null, uncharged: ZERO };
    }
    const p = current as PositionState;
    return this.closePart(usdc, p, { price, qty: min(qty, p.size), lockForQty, fees });
  }

  private openPart(
    at: { state: AccountState; market: SimMarketConfig; side: OrderState; usdc: { free: Amount; locked: Amount } },
    part: FillPart,
  ): { uncharged: Amount } {
    const { state, market, side, usdc } = at;
    const { price, qty, lockForQty, fees } = part;
    const o = side.order;
    const current = state.positions.get(market.symbol);
    const margin = div(mul(mul(price, qty, QUOTE_ROUND), BPS), parseAmount(String(side.leverageBps)), QUOTE_ROUND);
    const needed = add(margin, fees);
    const extra = compare(needed, lockForQty) > 0 ? min(sub(needed, lockForQty), usdc.free) : ZERO;
    usdc.free = sub(usdc.free, extra);
    const available = add(lockForQty, extra);
    const posted = max(ZERO, min(margin, sub(available, fees)));
    usdc.free = add(usdc.free, sub(available, add(posted, fees)));
    usdc.locked = add(usdc.locked, posted);
    if (!current || current.size === ZERO) {
      state.positions.set(market.symbol, {
        side: o.side === 'buy' ? 'long' : 'short',
        size: qty,
        entryPrice: price,
        margin: posted,
        leverageBps: side.leverageBps as number,
        marginMode: side.marginMode as VenueMarginMode,
      });
    } else {
      if ((current.side === 'long') !== (o.side === 'buy'))
        throw new Error('TEST simulator invariant: an opening fill met an opposite position');
      const size = add(current.size, qty);
      current.entryPrice = div(add(mul(current.entryPrice, current.size), mul(price, qty)), size, QUOTE_ROUND);
      current.size = size;
      current.margin = add(current.margin, posted);
    }
    return { uncharged: ZERO };
  }

  private closePart(usdc: { free: Amount; locked: Amount }, p: PositionState, part: FillPart): { realisedPnl: Amount; uncharged: Amount } {
    const { price, qty: closeQty, lockForQty, fees } = part;
    const pnl = this.pnl(p, price, closeQty);
    const released = closeQty === p.size ? p.margin : div(mul(p.margin, closeQty), p.size, QUOTE_ROUND);
    p.margin = sub(p.margin, released);
    p.size = sub(p.size, closeQty);
    usdc.locked = sub(usdc.locked, released);
    const realised = max(pnl, sub(ZERO, p.marginMode === 'cross' ? add(released, usdc.free) : released));
    const feeFromLock = min(fees, lockForQty);
    const feeLeft = sub(fees, feeFromLock);
    const back = add(released, realised);
    const feeFromBack = min(feeLeft, max(back, ZERO));
    usdc.free = add(usdc.free, add(sub(lockForQty, feeFromLock), sub(back, feeFromBack)));
    return { realisedPnl: realised, uncharged: sub(feeLeft, feeFromBack) };
  }

  private marginAt(p: PositionState, leverageBps: number): Amount {
    return div(mul(mul(p.entryPrice, p.size, QUOTE_ROUND), BPS), parseAmount(String(leverageBps)), QUOTE_ROUND);
  }

  private maintenanceOf(market: SimMarketConfig, p: PositionState): MaybeKnown<Amount> {
    const notional = mul(p.entryPrice, p.size);
    const rate = market.marginTiers?.length ? tierOf(market.marginTiers, notional).maintenanceRate : market.maintenanceMarginRate;
    return rate === undefined ? { known: false } : { known: true, value: mul(notional, rate) };
  }

  private pnl(p: PositionState, price: Amount, qty: Amount): Amount {
    const diff = p.side === 'long' ? sub(price, p.entryPrice) : sub(p.entryPrice, price);
    return mul(diff, qty);
  }

  private liquidationPrice(market: SimMarketConfig, p: PositionState): LiquidationPrice {
    if (p.marginMode === 'cross') return { known: false };
    const notional = mul(p.entryPrice, p.size);
    const rate = market.marginTiers?.length ? tierOf(market.marginTiers, notional).maintenanceRate : market.maintenanceMarginRate;
    if (rate === undefined) return { known: false };
    const maintenance = mul(notional, rate);
    const cushion = div(sub(p.margin, maintenance), p.size, 'floor');
    const price = p.side === 'long' ? sub(p.entryPrice, cushion) : add(p.entryPrice, cushion);
    return price > ZERO ? { known: true, value: price } : { known: false, none: true };
  }

  private liquidationRules(symbol: string): { feeRate: Amount; priceRule: string; feeRule: string } {
    const market = this.market(symbol);
    if (market.kind !== 'perpetual' || !market.liquidation)
      refuse(this.venue.id, 'not_offered', `${this.venue.displayName} runs no liquidation on ${symbol} and publishes no rule for one`);
    return market.liquidation;
  }

  private refuseDuringLiquidation(state: AccountState, intent: VenueIntent): void {
    const symbols =
      intent.kind === 'place_orders'
        ? intent.orders.map((o) => o.symbol)
        : intent.kind === 'place_order' ||
            intent.kind === 'update_leverage' ||
            intent.kind === 'update_isolated_margin' ||
            intent.kind === 'amend_order' ||
            intent.kind === 'replace_order' ||
            intent.kind === 'move_trigger'
          ? [intent.symbol]
          : [];
    for (const symbol of symbols) {
      const live = state.liquidations.find((l) => l.symbol === symbol && l.state === 'in_progress');
      if (live)
        refuse(
          this.venue.id,
          'venue_rejected',
          `${symbol} is being liquidated (${live.liquidationId}): ${this.venue.displayName} takes no order, leverage or margin change on the position until its liquidation is done`,
        );
    }
  }

  private runLiquidations(symbol: string): void {
    const market = this.market(symbol);
    if (market.kind !== 'perpetual' || !market.liquidation) return;
    const mark = this.marks.get(symbol);
    if (mark === undefined) return;
    if (market.marginModes.includes('cross')) this.runCrossLiquidations();
    for (const state of this.accounts.values()) {
      const p = state.positions.get(symbol);
      const live = state.liquidations.find((l) => l.symbol === symbol && l.state === 'in_progress');
      if (live) {
        if (p && p.size !== ZERO)
          live.parts.push(this.liquidatePart(state, market, p, p.size, mark, live.liquidationId, live.parts.length + 1));
        live.state = 'done';
        continue;
      }
      if (!p || p.size === ZERO) continue;
      const liq = this.liquidationPrice(market, p);
      if (!liq.known) continue;
      const reached = p.side === 'long' ? compare(mark, liq.value) <= 0 : compare(mark, liq.value) >= 0;
      if (!reached) continue;
      this.cancelAllOn(state, symbol);
      const halfLots = div(div(p.size, parseAmount('2'), 'floor'), market.lotSize, 'floor');
      const half = mul(halfLots - (halfLots % parseAmount('1')), market.lotSize);
      const whole = half === ZERO || half === p.size;
      const liquidationId = `liq-${++this.liquidationCounter}`;
      const record: AccountState['liquidations'][number] = {
        liquidationId,
        symbol,
        side: p.side,
        state: whole ? 'done' : 'in_progress',
        parts: [],
        startedAt: this.clock(),
      };
      state.liquidations.push(record);
      record.parts.push(this.liquidatePart(state, market, p, whole ? p.size : half, mark, liquidationId, 1));
    }
  }

  private liquidatePart(
    state: AccountState,
    market: SimMarketConfig,
    p: PositionState,
    qty: Amount,
    mark: Amount,
    liquidationId: string,
    n: number,
  ): UserVenueLiquidationPart {
    const rules = market.liquidation!;
    const asset = market.marginAccount?.collateralAsset ?? market.quoteAsset;
    const usdc = this.lockBalance(state, market.marginAccount?.name ?? null, asset);
    const released = qty === p.size ? p.margin : div(mul(p.margin, qty), p.size, QUOTE_ROUND);
    const back = add(released, this.pnl(p, mark, qty));
    const fee = min(mul(mul(mark, qty), rules.feeRate, QUOTE_ROUND), max(back, ZERO));
    this.insurance.balance = add(this.insurance.balance, fee);
    if (compare(back, ZERO) < 0) this.insurance.balance = sub(this.insurance.balance, min(sub(ZERO, back), this.insurance.balance));
    usdc.locked = sub(usdc.locked, released);
    usdc.free = add(usdc.free, max(sub(back, fee), ZERO));
    p.margin = sub(p.margin, released);
    p.size = sub(p.size, qty);
    const at = this.clock();
    const partId = `${liquidationId}-${n}`;
    this.recordLiquidationOrder({ state, market, positionSide: p.side, qty, mark, asset, partId, at });
    this.alert({ kind: 'liquidation', symbol: market.symbol, side: p.side, size: qty, price: mark, alertedAt: at });
    return { partId, size: qty, price: mark, fee, feeAsset: asset, liquidatedAt: at };
  }

  private recordLiquidationOrder(input: {
    state: AccountState;
    market: SimMarketConfig;
    positionSide: 'long' | 'short';
    qty: Amount;
    mark: Amount;
    asset: string;
    partId: string;
    at: Date;
  }): void {
    const { state, market, positionSide, qty, mark, asset, partId, at } = input;
    const cloid = venueClientOrderId(this.venue.id, `liquidation:${partId}`);
    this.venueOrderCounter += 1;
    this.seqCounter += 1;
    state.orders.set(cloid, {
      account: state,
      seq: this.seqCounter,
      placedAt: at,
      builderFee: null,
      leverageBps: null,
      marginMode: null,
      lockPerUnit: ZERO,
      marginAccount: market.marginAccount?.name ?? null,
      order: {
        venueOrderId: `sim-${this.venueOrderCounter}`,
        venueClientOrderId: cloid,
        symbol: market.symbol,
        side: positionSide === 'long' ? 'sell' : 'buy',
        type: 'market',
        timeInForce: 'IOC',
        price: mark,
        amount: qty,
        filled: qty,
        remaining: ZERO,
        averagePrice: mark,
        status: 'filled',
        locked: ZERO,
        lockedAsset: asset,
        reduceOnly: true,
        origin: 'liquidation',
        originRef: partId,
        label: null,
      },
    });
  }

  private cancelAllOn(state: AccountState, symbol: string): void {
    for (const o of [...this.bookOf(symbol), ...(this.triggers.get(symbol) ?? [])])
      if (o.account === state && isLive(o)) this.release(o, 'canceled', 'position_closed');
  }

  private alert(a: VenueLiquidationAlert): void {
    this.alerts.push(a);
    if (this.alerts.length > ALERTS_KEPT) this.alerts.splice(0, this.alerts.length - ALERTS_KEPT);
  }

  private release(
    order: OrderState,
    status: UserVenueOrder['status'],
    cancelReason: NonNullable<UserVenueOrder['cancelReason']> | null = null,
  ): void {
    const o = order.order;
    if (o.locked !== ZERO) {
      const balance = this.lockBalance(order.account, order.marginAccount, o.lockedAsset);
      balance.locked = sub(balance.locked, o.locked);
      balance.free = add(balance.free, o.locked);
    }
    order.order = { ...order.order, locked: ZERO, status, ...(cancelReason ? { cancelReason } : {}) };
    const book = this.bookOf(o.symbol);
    const at = book.indexOf(order);
    if (at >= 0) {
      book.splice(at, 1);
      this.bumpBook(o.symbol);
    }
    const waiting = this.triggers.get(o.symbol) ?? [];
    const w = waiting.indexOf(order);
    if (w >= 0) waiting.splice(w, 1);
    if (status === 'filled' || o.trigger) return;
    for (const exit of order.account.orders.values()) {
      if (exit.parent !== order || !exit.order.waitsForEntry || !isLive(exit)) continue;
      // External: the exits stand "if and only if the parent order fully fills or is partially filled followed by a cancelation for insufficient margin".
      if (cancelReason === 'margin' && o.filled !== ZERO) this.standNow(exit);
      else this.release(exit, 'canceled', 'entry_ended');
    }
  }
}

function tierOf(tiers: readonly UserVenueMarginTier[], notional: Amount): UserVenueMarginTier {
  let at = tiers[0]!;
  for (const t of tiers) if (compare(notional, t.fromNotional) >= 0) at = t;
  return at;
}

function published<T>(value: T | undefined): MaybeKnown<T> {
  return value === undefined ? { known: false } : { known: true, value };
}

export function crossed(side: 'buy' | 'sell', trigger: VenueTrigger, price: Amount): boolean {
  const above = compare(price, trigger.price) >= 0;
  const below = compare(price, trigger.price) <= 0;
  if (trigger.role === 'take_profit') return side === 'sell' ? above : below;
  return side === 'sell' ? below : above;
}

const modeName = (mode: VenuePositionMode): string => (mode === 'hedge' ? 'hedge' : 'one-way');

function isLive(o: OrderState): boolean {
  return o.order.status === 'open' || o.order.status === 'partially_filled';
}
