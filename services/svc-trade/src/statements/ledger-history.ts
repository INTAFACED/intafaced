import { createLedgerTransport, formatAmount, parseAmount } from '@intafaced/ledger-client';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

export interface LedgerLine {
  readonly entryId: string;
  readonly txId: string;
  readonly module: string;
  readonly reason: string;
  readonly direction: 'debit' | 'credit';
  readonly amount: string;
  readonly postedAt: Date;
  readonly assetId: string;
  readonly orderId: string | null;
}

export interface LedgerPage {
  readonly entries: readonly LedgerLine[];
  readonly nextCursor: string | null;
}

export interface LedgerPageRequest {
  readonly userId: string;
  readonly assetId?: string;
  readonly limit: number;
  readonly cursor?: string;
}

export interface LedgerPages {
  page(request: LedgerPageRequest): Promise<LedgerPage>;
}

export const LEDGER_PAGE_MAX = 200;

const HISTORY_BUDGET = { timeoutMs: 8_000, retries: 1, deadlineMs: 12_000 } as const;

type WireLine = {
  txId: string;
  module: string;
  reason: string;
  direction: 'debit' | 'credit';
  amount: string;
  postedAt: string;
  assetId: string;
  entryId?: string;
  orderId?: string | null;
};

export function createLedgerPages(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): LedgerPages {
  const call = createLedgerTransport({
    baseUrl,
    sign: serviceCallSigner({ service: 'svc-trade', audience: 'svc-ledger', legacySecret: internalSecret, s2s }),
    fetch: (input, init) => globalThis.fetch(input, init),
    ...HISTORY_BUDGET,
  });
  return {
    async page(request) {
      const body = {
        ownerType: 'user',
        ownerId: request.userId,
        kind: 'available',
        ...(request.assetId === undefined ? {} : { assetId: request.assetId }),
        limit: request.limit,
        ...(request.cursor === undefined ? {} : { cursor: request.cursor }),
      };
      const answer = await call<{ entries: WireLine[]; nextCursor: string | null }>('/trpc/historyPage', body);
      return { entries: answer.entries.map(readLine), nextCursor: answer.nextCursor };
    },
  };
}

function readLine(e: WireLine): LedgerLine {
  if (typeof e.entryId !== 'string' || !/^\d{1,19}$/.test(e.entryId)) throw new Error('svc-ledger history line has no entry id');
  if (e.direction !== 'debit' && e.direction !== 'credit') throw new Error('svc-ledger history line has no direction');
  const postedAt = new Date(e.postedAt);
  if (Number.isNaN(postedAt.getTime())) throw new Error('svc-ledger history line has no posting time');
  return {
    entryId: e.entryId,
    txId: e.txId,
    module: e.module,
    reason: e.reason,
    direction: e.direction,
    amount: formatAmount(parseAmount(e.amount)),
    postedAt,
    assetId: e.assetId,
    orderId: typeof e.orderId === 'string' && e.orderId !== '' ? e.orderId : null,
  };
}

export function presentLedgerLine(l: LedgerLine) {
  return {
    id: l.entryId,
    referenceId: l.txId,
    timestamp: l.postedAt.getTime(),
    datetime: l.postedAt.toISOString(),
    currency: l.assetId,
    direction: l.direction === 'debit' ? ('in' as const) : ('out' as const),
    amount: l.amount,
    type: l.reason,
    module: l.module,
    orderId: l.orderId,
  };
}

export class LedgerRangeTooLargeError extends Error {
  constructor(
    readonly max: number,
    readonly why: 'lines' | 'depth' = 'lines',
  ) {
    super(
      why === 'lines'
        ? `more than ${max} ledger lines in this range; ask for a shorter range`
        : `more than ${max} ledger pages to read back to this range; ask for a more recent range`,
    );
    this.name = 'LedgerRangeTooLargeError';
  }
}

const LEDGER_WALK_PAGES_MAX = 200;

export async function ledgerLinesInRange(
  pages: LedgerPages,
  userId: string,
  range: { from: Date; to: Date },
  max: number,
  maxPages: number = LEDGER_WALK_PAGES_MAX,
): Promise<LedgerLine[]> {
  const inRange: LedgerLine[] = [];
  let cursor: string | undefined;
  for (let read = 0; ; read += 1) {
    if (read >= maxPages) throw new LedgerRangeTooLargeError(maxPages, 'depth');
    const page = await pages.page({ userId, limit: LEDGER_PAGE_MAX, ...(cursor === undefined ? {} : { cursor }) });
    for (const line of page.entries) {
      if (line.postedAt < range.from || line.postedAt >= range.to) continue;
      inRange.push(line);
      if (inRange.length > max) throw new LedgerRangeTooLargeError(max);
    }
    const pastStart = page.entries.length > 0 && page.entries.every((line) => line.postedAt < range.from);
    if (pastStart || page.nextCursor === null) break;
    cursor = page.nextCursor;
  }
  return inRange.sort((a, b) => compareEntryIds(a.entryId, b.entryId));
}

function compareEntryIds(a: string, b: string): number {
  const x = BigInt(a);
  const y = BigInt(b);
  return x < y ? -1 : x > y ? 1 : 0;
}
