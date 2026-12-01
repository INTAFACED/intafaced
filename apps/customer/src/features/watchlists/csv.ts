/**
 * A list as a CSV file, and a CSV file read back into a list. Import adds only symbols the listing offers: each row is judged on
 * its own, so one unknown symbol refuses that row and nothing else. Every number stays the decimal string the feed sent.
 */
import { MARKET_SYMBOL_PATTERN } from '@intafaced/contracts/market-symbol';
import type { WatchlistValue } from '@intafaced/contracts/watchlists-preferences';
import type { MarketRow, TickerRow } from '../../data';
import { listedSymbol } from './model';

export const EXPORT_HEADER = ['symbol', 'section', 'last', 'change_pct_24h', 'high_24h', 'low_24h', 'volume_24h'] as const;

/** Largest import file read, in bytes. A bigger file is refused before it is read. */
export const IMPORT_MAX_BYTES = 256 * 1024;
/** Most data rows read from one import. A file with more is refused whole, so nothing is half added. */
export const IMPORT_MAX_ROWS = 1000;
/** Longest refused value echoed back to the person. */
const REFUSED_VALUE_MAX = 64;

function cell(value: string | null | undefined): string {
  const text = value ?? '';
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** A typed text cell that a spreadsheet would read as a formula gets a leading apostrophe. */
function textCell(value: string): string {
  return cell(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);
}

/** The list in section order: one row per symbol. A quote with no value is an empty cell, not a zero. */
export function exportListCsv(list: WatchlistValue, tickers: Readonly<Record<string, TickerRow>> | undefined): string {
  const lines = [EXPORT_HEADER.join(',')];
  for (const section of list.sections)
    for (const symbol of section.symbols) {
      const ticker = tickers?.[symbol];
      lines.push(
        [
          cell(symbol),
          textCell(section.title),
          cell(ticker?.last),
          cell(ticker?.changePct24h),
          cell(ticker?.high24h),
          cell(ticker?.low24h),
          cell(ticker?.baseVolume24h),
        ].join(','),
      );
    }
  return `${lines.join('\n')}\n`;
}

/** The file name a list downloads as: its name, lower case, dashes for anything that is not a letter or digit. */
export function exportFileName(name: string): string {
  const stem = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `watchlist-${stem || 'list'}.csv`;
}

/** One field of a CSV line, with quotes read the way RFC 4180 writes them. */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      out.push(field);
      field = '';
    } else field += char;
  }
  out.push(field);
  return out;
}

export type ImportRefusal = { line: number; value: string; reason: 'unknown symbol' | 'not a symbol' };
export interface ImportResult {
  /** Listing symbols to add, in file order, each once. */
  accepted: string[];
  /** Rows that named a symbol already on the list (or repeated in the file). Not an error. */
  already: number;
  refused: ImportRefusal[];
  /** The file has more data rows than IMPORT_MAX_ROWS; nothing was read from it. */
  tooMany: boolean;
}

/**
 * Reads a CSV of symbols. The first column is the symbol (a header row naming `symbol` is skipped). A row whose symbol the
 * listing does not offer is refused for that row; the other rows still count.
 */
export function readImportCsv(text: string, markets: readonly MarketRow[], onList: ReadonlySet<string>): ImportResult {
  const accepted: string[] = [];
  const seen = new Set<string>();
  const refused: ImportRefusal[] = [];
  let already = 0;
  const lines = text.split(/\r?\n/);
  const dataRows = lines.filter((raw, index) => raw.trim() && !(index === 0 && splitCsvLine(raw)[0]?.trim().toLowerCase() === 'symbol'));
  if (dataRows.length > IMPORT_MAX_ROWS) return { accepted, already, refused, tooMany: true };
  lines.forEach((raw, index) => {
    if (!raw.trim()) return;
    const value = splitCsvLine(raw)[0]?.trim() ?? '';
    if (index === 0 && value.toLowerCase() === 'symbol') return;
    if (!value) return;
    const shown = value.length > REFUSED_VALUE_MAX ? `${value.slice(0, REFUSED_VALUE_MAX)}…` : value;
    if (!MARKET_SYMBOL_PATTERN.test(value)) {
      refused.push({ line: index + 1, value: shown, reason: 'not a symbol' });
      return;
    }
    const market = listedSymbol(markets, value);
    if (!market) {
      refused.push({ line: index + 1, value: shown, reason: 'unknown symbol' });
      return;
    }
    if (onList.has(market.symbol) || seen.has(market.symbol)) {
      already += 1;
      return;
    }
    seen.add(market.symbol);
    accepted.push(market.symbol);
  });
  return { accepted, already, refused, tooMany: false };
}

/** The one line a person reads: "2 added, 1 refused: unknown symbol". Blank counts are left out. */
export function importSummary(result: ImportResult): string {
  const parts = [`${result.accepted.length} added`];
  const unknown = result.refused.filter((row) => row.reason === 'unknown symbol').length;
  const malformed = result.refused.filter((row) => row.reason === 'not a symbol').length;
  if (unknown) parts.push(`${unknown} refused: unknown symbol`);
  if (malformed) parts.push(`${malformed} refused: not a symbol`);
  if (result.already) parts.push(`${result.already} already listed`);
  return parts.join(', ');
}
