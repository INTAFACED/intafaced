import { VenueUnavailableError } from '@intafaced/venue-contracts';

export type PlaceFailureClass = 'pre_send' | 'rejected' | 'ambiguous';

const BINANCE_REJECTED = new Set([-1013, -2010]);

const BYBIT_REJECTED = new Set([170130, 170131, 170132, 170133, 170134, 170135, 170136, 170137, 170140]);

const BINANCE_UNKNOWN_SYMBOL = new Set([-1121]);
const BYBIT_UNKNOWN_SYMBOL = new Set([170121]);

function isLocalPreSend(error: VenueUnavailableError): boolean {
  return (
    error.reason === 'malformed' ||
    error.reason === 'not_ready' ||
    error.reason === 'rate_limited' ||
    error.reason === 'no_depth' ||
    /not payout-grade/i.test(error.message) ||
    /unknown symbol/i.test(error.message)
  );
}

function rejectionOf(error: VenueUnavailableError): 'rejected' | 'unknown_symbol' | null {
  const binance = /(?:^|\s)code (-?\d+)\b/.exec(error.message);
  if (binance) {
    const code = Number(binance[1]);
    if (BINANCE_REJECTED.has(code)) return 'rejected';
    if (BINANCE_UNKNOWN_SYMBOL.has(code)) return 'unknown_symbol';
  }
  const bybit = /retCode (\d+)\b/.exec(error.message);
  if (bybit) {
    const code = Number(bybit[1]);
    if (BYBIT_REJECTED.has(code)) return 'rejected';
    if (BYBIT_UNKNOWN_SYMBOL.has(code)) return 'unknown_symbol';
  }
  return null;
}

export function classifyPlaceFailure(error: unknown): PlaceFailureClass {
  if (!(error instanceof VenueUnavailableError)) return 'ambiguous';
  if (error.sent !== false) {
    if (error.sent === true && rejectionOf(error) === 'rejected') return 'rejected';
    return 'ambiguous';
  }
  if (isLocalPreSend(error)) return 'pre_send';
  const rejection = rejectionOf(error);
  if (rejection === 'rejected') return 'rejected';
  if (rejection === 'unknown_symbol') return 'pre_send';
  return 'ambiguous';
}
