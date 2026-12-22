import { INDEXER_POSITIONS } from '@intafaced/contracts/indexer-procedures';
import { trpcRecordReply, trpcRecordRequest } from '@intafaced/contracts/procedure-trpc';
import { z } from 'zod';
import { formatAmount, parseAmount, type Balance, type OwnerType } from '@intafaced/ledger-client';

export const PORTFOLIO_INDEXER_UNWIRED = 'indexer.portfolio_positions_unwired' as const;

export const INDEXER_ABSENT = {
  status: 'absent',
  reason: PORTFOLIO_INDEXER_UNWIRED,
} as const;

export type IndexerAbsent = typeof INDEXER_ABSENT;

export const CHAIN_ACCOUNT_RE = /^0x[0-9a-fA-F]{40}$/;

function isDecimalString(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    parseAmount(value);
    return true;
  } catch {
    return false;
  }
}

export const indexerAbsentSchema = z.object({
  status: z.literal('absent'),
  reason: z.literal(PORTFOLIO_INDEXER_UNWIRED),
});

export const indexerPositionSchema = z.object({
  market: z.string().min(1).max(64),
  size: z.string().refine(isDecimalString),
  entryPrice: z.string().refine(isDecimalString),
});

export const indexerPresentSchema = z.object({
  status: z.literal('present'),
  positions: z.array(indexerPositionSchema),
});

export const indexerHalfSchema = z.union([indexerAbsentSchema, indexerPresentSchema]);

export const custodialHoldingSchema = z.object({
  accountId: z.string(),
  assetId: z.string(),
  kind: z.string(),
  purpose: z.string(),
  amount: z.string().refine(isDecimalString),
});

export const portfolioViewSchema = z.object({
  ownerType: z.enum(['user', 'subaccount', 'module', 'house', 'treasury']),
  ownerId: z.string(),
  custodial: z.array(custodialHoldingSchema),
  indexer: indexerHalfSchema,
});

export type CustodialHolding = z.infer<typeof custodialHoldingSchema>;
export type IndexerPosition = z.infer<typeof indexerPositionSchema>;
export type IndexerPresent = z.infer<typeof indexerPresentSchema>;
export type IndexerHalf = z.infer<typeof indexerHalfSchema>;
export type PortfolioView = z.infer<typeof portfolioViewSchema>;

export interface PortfolioViewInput {
  readonly ownerType: OwnerType;
  readonly ownerId: string;
  readonly balances: readonly Balance[];
  readonly indexer?: IndexerHalf;
}

export function portfolioViewFromLedgerBalances(input: PortfolioViewInput): PortfolioView {
  const supplied = input.indexer === undefined ? undefined : indexerHalfSchema.safeParse(input.indexer);
  return {
    ownerType: input.ownerType,
    ownerId: input.ownerId,
    custodial: input.balances.map((b) => ({
      accountId: b.accountId,
      assetId: b.account.assetId,
      kind: b.account.kind,
      purpose: b.account.purpose ?? '',
      amount: formatAmount(b.amount),
    })),
    indexer: supplied === undefined || !supplied.success ? INDEXER_ABSENT : supplied.data,
  };
}

export interface ResolveIndexerHalfInput {
  readonly url?: string | undefined;
  readonly chainAccount?: string | undefined;
  readonly fetch?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
}

export function indexerUrlOf(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    return trimmed.replace(/\/+$/, '');
  } catch {
    return undefined;
  }
}

function positionsFromWire(raw: unknown): IndexerPosition[] | null {
  if (!Array.isArray(raw)) return null;
  const out: IndexerPosition[] = [];
  for (const row of raw) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) return null;
    const rec = row as Record<string, unknown>;
    if (typeof rec.market !== 'string' || rec.market.length === 0 || rec.market.length > 64) return null;
    if (!isDecimalString(rec.size) || !isDecimalString(rec.entryPrice)) return null;
    out.push({ market: rec.market, size: rec.size, entryPrice: rec.entryPrice });
  }
  return out;
}

export async function resolveIndexerHalf(input: ResolveIndexerHalfInput): Promise<IndexerHalf> {
  const url = indexerUrlOf(input.url);
  const account = input.chainAccount;
  if (!url || account === undefined || !CHAIN_ACCOUNT_RE.test(account)) return INDEXER_ABSENT;

  const doFetch = input.fetch ?? globalThis.fetch;
  const timeoutMs = input.timeoutMs ?? 3_000;
  const target = trpcRecordRequest(INDEXER_POSITIONS, url, { account }).url;

  try {
    const response = await doFetch(target, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/json' },
    });
    if (!response.ok) return INDEXER_ABSENT;
    const reply = trpcRecordReply(INDEXER_POSITIONS, await response.json());
    if (reply === null) return INDEXER_ABSENT;
    const positions = positionsFromWire(reply);
    if (positions === null) return INDEXER_ABSENT;
    return { status: 'present', positions };
  } catch {
    return INDEXER_ABSENT;
  }
}

export type ComposePortfolioViewInput = PortfolioViewInput & ResolveIndexerHalfInput;

export async function composePortfolioView(input: ComposePortfolioViewInput): Promise<PortfolioView> {
  const indexer = input.indexer ?? (await resolveIndexerHalf(input));
  return portfolioViewFromLedgerBalances({
    ownerType: input.ownerType,
    ownerId: input.ownerId,
    balances: input.balances,
    indexer,
  });
}
