/**
 * Test-only: the position service over stored rows and their fill sums, with no database.
 *
 * The position read answers `rows`; the fill-sum read answers `fills` (one row per position, as the GROUP BY returns
 * it); every other query fails the test. Marks come from a mark book the test feeds; the ladder is the caller's. The
 * read paths (`listOpen`, `listClosed`, `get`, `riskStopFigures`, `marginSummary`) run as the service runs them.
 *
 * Imported by tests only.
 */
import { PositionService, type PositionRow, type PositionServiceDeps } from '../position-service.js';
import { memoryMarkBook } from '../mark-source.js';
import { DOOR_MARKET_ID, DOOR_NOW } from './doors.js';

export interface FillSums {
  position_id: string;
  realized: string | null;
  closed: string | null;
  opened: string | null;
  fees: string;
}

export function positionsWithFills(
  rows: readonly PositionRow[],
  fills: readonly FillSums[],
  deps: { ladder?: PositionServiceDeps['ladder']; Service?: typeof PositionService } = {},
) {
  const marks = memoryMarkBook();
  const queries: string[] = [];
  const sql = Object.assign(
    (strings: TemplateStringsArray | readonly string[]) => {
      if (!Array.isArray(strings) || !('raw' in strings)) return strings; // sql(ids): an IN list fragment
      const text = (strings as TemplateStringsArray).join('?');
      queries.push(text);
      if (/FROM trade\.positions p/.test(text)) return Promise.resolve(rows.map((r) => ({ ...r })));
      if (/FROM trade\.futures_order_fills/.test(text)) return Promise.resolve(fills.map((f) => ({ ...f })));
      if (/FROM trade\.position_close_intents/.test(text)) return Promise.resolve([]);
      return Promise.reject(new Error(`positionsWithFills: unexpected query ${text.slice(0, 120)}`));
    },
    { begin: () => Promise.reject(new Error('positionsWithFills: no transactions')) },
  );
  const Service = deps.Service ?? PositionService;
  const service = new Service(sql as never, {} as never, {
    marks: marks.source(),
    profitSource: null,
    now: () => DOOR_NOW,
    ...(deps.ladder ? { ladder: deps.ladder } : {}),
  });
  const feed = (price: string) => marks.set({ marketId: DOOR_MARKET_ID, price, quality: 'mid', asOfMs: DOOR_NOW.getTime() });
  return { service, marks, feed, queries };
}
