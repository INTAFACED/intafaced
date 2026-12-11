import { decodeEventLog, keccak256, stringToHex, type Hex, type Log } from 'viem';
import { formatAmount } from '@intafaced/ledger-client/money';
import { BOOK_SIDES, TAKER_SIDES, venueAbi, VENUE_TOPICS } from './abi.js';
import { ChainDataError, type ChainEvent } from '../source.js';

export type RawLog = Log<bigint, number, false>;

/**
 * External: `numeric(38,18)` holds 38 significant digits, 18 of them fractional — so 20
 * integer digits, and a magnitude strictly below 10^38 once scaled.
 *
 * A `uint256` reaches ~1.16 × 10^77. Anything above this bound cannot be stored,
 * and the failure without this check is ugly: the insert raises a numeric
 * overflow deep inside `applyBlock`, the block's transaction rolls back, and the
 * ingest loop retries the same block forever with a Postgres error nobody reads
 * as "the chain published a number too big for the read model". Refusing here
 * names the field and the value.
 *
 * It is checked in the decoder rather than in the port because it is a property
 * of THIS adapter's source: a uint256 is the only thing in the system that can
 * produce a value this large. `MemoryChainSource` writes decimal strings a human
 * typed.
 */
const MAX_STORABLE_SCALED = 10n ** 38n;

function amountString(value: bigint, what: string): string {
  const magnitude = value < 0n ? -value : value;
  if (magnitude >= MAX_STORABLE_SCALED) {
    throw new ChainDataError(
      `${what} is ${value}, which exceeds what numeric(38,18) can hold (|value| < 10^38 scaled). ` +
        `Refusing to project a number that would be stored wrong or not at all.`,
      'indexer.amount_out_of_range',
    );
  }
  return formatAmount(value);
}

const P0_TEST_USDC_MARKET_ID = keccak256(stringToHex('TEST/USDC'));

function marketFromBytes32(value: Hex, what = 'market'): string {
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) {
    throw new ChainDataError(`${what} must be a 32-byte hex word, got "${value}"`, 'indexer.bad_market');
  }
  const canonical = value.toLowerCase() as Hex;
  const bytes = Buffer.from(canonical.slice(2), 'hex');
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end -= 1;
  if (end === 0) {
    throw new ChainDataError(`${what} is all zero bytes — a fill with no market is not projectable`, 'indexer.bad_market');
  }
  const symbol = bytes.subarray(0, end).toString('latin1');
  if (/^[\x20-\x7e]+$/.test(symbol)) return symbol;
  if (canonical === P0_TEST_USDC_MARKET_ID.toLowerCase()) return 'TEST/USDC';
  return canonical;
}

function sideOf(raw: number, what: string): (typeof BOOK_SIDES)[number] {
  const side = BOOK_SIDES[raw];
  if (!side) throw new ChainDataError(`${what} must be 0 (bid) or 1 (ask), got ${raw}`, 'indexer.bad_side');
  return side;
}

function takerSideOf(raw: number, what: string): (typeof TAKER_SIDES)[number] {
  const side = TAKER_SIDES[raw];
  if (!side) throw new ChainDataError(`${what} must be 0 (buy) or 1 (sell), got ${raw}`, 'indexer.bad_side');
  return side;
}

function addressOf(value: string): string {
  return value.toLowerCase();
}

function decodeVenueLog(log: RawLog): ChainEvent | null {
  const topic0 = log.topics[0];
  if (!topic0) return null;
  const eventName = VENUE_TOPICS.get(topic0);
  if (!eventName) return null;

  if (log.logIndex === null || log.logIndex === undefined) {
    throw new ChainDataError(
      `a ${eventName} log arrived with no logIndex, so it has no stable identity — refusing to project it`,
      'indexer.bad_log_index',
    );
  }
  const logIndex = log.logIndex;

  let decoded: ReturnType<typeof decodeEventLog>;
  try {
    decoded = decodeEventLog({ abi: venueAbi, data: log.data, topics: log.topics });
  } catch (err) {
    throw new ChainDataError(
      `a log with the ${eventName} topic did not decode against this service's ABI ` +
        `(${(err as Error).message}). The venue contract and src/chain/evm/abi.ts disagree.`,
      'indexer.bad_event',
    );
  }

  switch (decoded.eventName) {
    case 'BookLevel': {
      const args = decoded.args as { market: Hex; side: number; price: bigint; quantity: bigint };
      if (args.price <= 0n) {
        throw new ChainDataError(`book level price must be positive, got ${args.price}`, 'indexer.bad_amount');
      }
      return {
        kind: 'book_level',
        logIndex,
        market: marketFromBytes32(args.market, 'book level market'),
        side: sideOf(args.side, 'book level side'),
        price: amountString(args.price, 'book level price'),
        quantity: amountString(args.quantity, 'book level quantity'),
      };
    }
    case 'Fill': {
      const args = decoded.args as {
        market: Hex;
        maker: string;
        taker: string;
        price: bigint;
        quantity: bigint;
        takerSide: number;
      };
      if (args.price <= 0n) {
        throw new ChainDataError(`fill price must be positive, got ${args.price}`, 'indexer.bad_amount');
      }
      if (args.quantity <= 0n) {
        throw new ChainDataError(`fill quantity must be positive, got ${args.quantity}`, 'indexer.bad_amount');
      }
      return {
        kind: 'fill',
        logIndex,
        market: marketFromBytes32(args.market, 'fill market'),
        price: amountString(args.price, 'fill price'),
        quantity: amountString(args.quantity, 'fill quantity'),
        takerSide: takerSideOf(args.takerSide, 'fill takerSide'),
        maker: addressOf(args.maker),
        taker: addressOf(args.taker),
      };
    }
    case 'Position': {
      const args = decoded.args as { market: Hex; account: string; size: bigint; entryPrice: bigint };
      return {
        kind: 'position',
        logIndex,
        market: marketFromBytes32(args.market, 'position market'),
        account: addressOf(args.account),
        // Signed on purpose: negative is short. It mirrors a number in a
        // contract; it is not a balance this service holds (§0.6).
        size: amountString(args.size, 'position size'),
        entryPrice: amountString(args.entryPrice, 'position entry price'),
      };
    }
    default:
      return null;
  }
}

export function decodeVenueLogs(logs: readonly RawLog[]): ChainEvent[] {
  return [...logs]
    .sort((a, b) => (a.logIndex ?? 0) - (b.logIndex ?? 0))
    .map(decodeVenueLog)
    .filter((event): event is ChainEvent => event !== null);
}
