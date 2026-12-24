const rec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string';
const DECIMAL = /^-?\d+(\.\d+)?$/;
const dec = (v: unknown): v is string => str(v) && DECIMAL.test(v);
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function listOf<T>(raw: unknown, item: (v: unknown) => T | null): T[] | null {
  if (!Array.isArray(raw)) return null;
  const out = raw.map(item);
  return out.every((x): x is T => x !== null) ? out : null;
}

export interface SnapshotRun {
  readonly instant: string;
  readonly scheduleVersion: string;
  readonly accounts: number;
  readonly aboveRegular: number;
  readonly countedVolume: string;
  readonly completedAt: string;
}

export const parseSnapshotRuns = (raw: unknown): SnapshotRun[] | null =>
  listOf(raw, (v) =>
    rec(v) &&
    str(v.instant) &&
    str(v.scheduleVersion) &&
    count(v.accounts) &&
    count(v.aboveRegular) &&
    dec(v.countedVolume) &&
    str(v.completedAt)
      ? {
          instant: v.instant,
          scheduleVersion: v.scheduleVersion,
          accounts: v.accounts,
          aboveRegular: v.aboveRegular,
          countedVolume: v.countedVolume,
          completedAt: v.completedAt,
        }
      : null,
  );

export type VenueFigure = { readonly known: true; readonly amount: string; readonly asset: string } | { readonly known: false };

export interface VenueSellQuote {
  readonly quoteId: string;
  readonly userId: string;
  readonly venueId: string;
  readonly test: boolean;
  readonly owner: string;
  readonly symbol: string;
  readonly baseAsset: string;
  readonly quoteAsset: string;
  readonly amount: string;
  readonly fill: { readonly known: true; readonly amount: string; readonly averagePrice: string | null } | { readonly known: false };
  readonly venueFee: VenueFigure;
  readonly builderFee: VenueFigure;
  readonly asOf: string;
  readonly createdAt: string;
}

const figureOf = (v: unknown): VenueFigure | null =>
  rec(v) && v.known === false
    ? { known: false }
    : rec(v) && v.known === true && dec(v.amount) && str(v.asset)
      ? { known: true, amount: v.amount, asset: v.asset }
      : null;

const fillOf = (v: unknown): VenueSellQuote['fill'] | null =>
  rec(v) && v.known === false
    ? { known: false }
    : rec(v) && v.known === true && dec(v.amount) && (v.averagePrice === null || dec(v.averagePrice))
      ? { known: true, amount: v.amount, averagePrice: v.averagePrice }
      : null;

export const parseVenueSellQuotes = (raw: unknown): VenueSellQuote[] | null =>
  listOf(raw, (v) => {
    if (!(
      rec(v) &&
      str(v.quoteId) &&
      str(v.userId) &&
      str(v.venueId) &&
      typeof v.test === 'boolean' &&
      str(v.owner) &&
      str(v.symbol) &&
      str(v.baseAsset) &&
      str(v.quoteAsset) &&
      dec(v.amount) &&
      str(v.asOf) &&
      str(v.createdAt)
    ))
      return null;
    const fill = fillOf(v.fill);
    const venueFee = figureOf(v.venueFee);
    const builderFee = figureOf(v.builderFee);
    if (!fill || !venueFee || !builderFee) return null;
    return {
      quoteId: v.quoteId,
      userId: v.userId,
      venueId: v.venueId,
      test: v.test,
      owner: v.owner,
      symbol: v.symbol,
      baseAsset: v.baseAsset,
      quoteAsset: v.quoteAsset,
      amount: v.amount,
      fill,
      venueFee,
      builderFee,
      asOf: v.asOf,
      createdAt: v.createdAt,
    };
  });

export interface OnrampQuote {
  readonly quoteId: string;
  readonly userId: string;
  readonly assetId: string;
  readonly amount: string;
  readonly method: string;
  readonly payAmount: string;
  readonly fee: string;
  readonly rate: string;
  readonly payCurrency: string;
  readonly simulated: boolean;
  readonly createdAt: string;
}

export const parseOnrampQuotes = (raw: unknown): OnrampQuote[] | null =>
  listOf(raw, (v) =>
    rec(v) &&
    str(v.quoteId) &&
    str(v.userId) &&
    str(v.assetId) &&
    dec(v.amount) &&
    str(v.method) &&
    dec(v.payAmount) &&
    dec(v.fee) &&
    dec(v.rate) &&
    str(v.payCurrency) &&
    typeof v.simulated === 'boolean' &&
    str(v.createdAt)
      ? {
          quoteId: v.quoteId,
          userId: v.userId,
          assetId: v.assetId,
          amount: v.amount,
          method: v.method,
          payAmount: v.payAmount,
          fee: v.fee,
          rate: v.rate,
          payCurrency: v.payCurrency,
          simulated: v.simulated,
          createdAt: v.createdAt,
        }
      : null,
  );

interface OnrampFeeNotKnown {
  readonly requestId: string;
  readonly userId: string;
  readonly assetId: string;
  readonly amount: string;
  readonly method: string;
  readonly country: string;
  readonly createdAt: string;
}

export interface OnrampFeesNotKnown {
  readonly testPartner: string | null;
  readonly rows: OnrampFeeNotKnown[];
}

export const parseOnrampFeesNotKnown = (raw: unknown): OnrampFeesNotKnown | null => {
  if (!rec(raw) || !(raw.testPartner === null || str(raw.testPartner))) return null;
  const rows = listOf(raw.rows, (v) =>
    rec(v) &&
    str(v.requestId) &&
    str(v.userId) &&
    str(v.assetId) &&
    dec(v.amount) &&
    str(v.method) &&
    str(v.country) &&
    v.refusalCode === 'bank.onramp_fee_not_known' &&
    str(v.createdAt)
      ? {
          requestId: v.requestId,
          userId: v.userId,
          assetId: v.assetId,
          amount: v.amount,
          method: v.method,
          country: v.country,
          createdAt: v.createdAt,
        }
      : null,
  );
  return rows ? { testPartner: raw.testPartner, rows } : null;
};

export interface FeeNotice {
  readonly id: string;
  readonly kind: string;
  readonly status: string;
  readonly version: number;
  readonly startsAt: string | null;
}

export function parseFeeNotice(raw: unknown): FeeNotice | null {
  if (!rec(raw) || !str(raw.id) || !str(raw.kind) || !str(raw.status) || typeof raw.version !== 'number') return null;
  const startsAt = raw.startsAt === null || raw.startsAt === undefined ? null : str(raw.startsAt) ? raw.startsAt : undefined;
  if (startsAt === undefined) return null;
  return { id: raw.id, kind: raw.kind, status: raw.status, version: raw.version, startsAt };
}

export interface NoticeProposal {
  readonly actionType: string;
  readonly targetService: string;
  readonly targetId: string;
  readonly expectedVersion: string;
  readonly payloadHash: string;
}

export function parseNoticeProposal(raw: unknown): NoticeProposal | null {
  if (!rec(raw) || !str(raw.actionType) || !str(raw.targetService) || !str(raw.targetId) || !str(raw.payloadHash)) return null;
  const expectedVersion = str(raw.expectedVersion)
    ? raw.expectedVersion
    : typeof raw.expectedVersion === 'number'
      ? String(raw.expectedVersion)
      : null;
  if (expectedVersion === null) return null;
  return {
    actionType: raw.actionType,
    targetService: raw.targetService,
    targetId: raw.targetId,
    expectedVersion,
    payloadHash: raw.payloadHash,
  };
}
