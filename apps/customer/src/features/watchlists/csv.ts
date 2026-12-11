import { MARKET_SYMBOL_PATTERN } from '@intafaced/contracts/market-symbol';
import type { WatchlistValue } from '@intafaced/contracts/watchlists-preferences';
import type { MarketRow, TickerRow } from '../../data';
import { listedSymbol } from './model';

const EXPORT_HEADER = ['symbol', 'section', 'last', 'change_pct_24h', 'high_24h', 'low_24h', 'volume_24h'] as const;

export const IMPORT_MAX_BYTES = 256 * 1024;
export const IMPORT_MAX_ROWS = 1000;
const REFUSED_VALUE_MAX = 64;

function cell(value: string | null | undefined): string {
  const text = value ?? '';
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function textCell(value: string): string {
  return cell(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);
}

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

export function exportFileName(name: string): string {
  const stem = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `watchlist-${stem || 'list'}.csv`;
}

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

type ImportRefusal = { line: number; value: string; reason: 'unknown symbol' | 'not a symbol' };
export interface ImportResult {
  accepted: string[];
  already: number;
  refused: ImportRefusal[];
  tooMany: boolean;
}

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

export function importSummary(result: ImportResult): string {
  const parts = [`${result.accepted.length} added`];
  const unknown = result.refused.filter((row) => row.reason === 'unknown symbol').length;
  const malformed = result.refused.filter((row) => row.reason === 'not a symbol').length;
  if (unknown) parts.push(`${unknown} refused: unknown symbol`);
  if (malformed) parts.push(`${malformed} refused: not a symbol`);
  if (result.already) parts.push(`${result.already} already listed`);
  return parts.join(', ');
}
