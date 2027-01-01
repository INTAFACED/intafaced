import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueCircleRoute } from '@intafaced/venue-contracts';
import { PERP_COLLATERAL_ASSET, parseJson } from './core.js';
import type { HlNetwork } from './network.js';
import { arr, int, messageOf, obj } from './wire-json.js';

/** External: Circle's own number for Hyperliquid's chain. */
const HYPER_EVM_DOMAIN = 19;
const FAST = 1_000;
const DECIMALS = 6;
const FRESH_MS = 60_000;
/**
 * External: an account pays 1 USDC once with the first thing it sends out, and with less than that in it nothing can be taken out again
 * (developers.circle.com/cctp/concepts/cctp-on-hypercore, "Account activation fee"). So less than that is never let in.
 */
const STAYS_MOVABLE = parseAmount('1');
/** External: a fast transfer is attested after some seconds; Circle names no time for the whole way, and the test network took under a minute. */
const ARRIVAL_SECONDS = 60;

export type ReadPage = (
  url: string,
  init: { readonly signal: AbortSignal },
) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
}>;

/** What Circle keeps of a fast transfer from Arbitrum that goes on into the account. Throws when it asks for something this doesn't know. */
export function feeOf(text: string): Amount {
  const fast = arr(parseJson(text), "Circle's fees")
    .map((row) => obj(row, 'a fee'))
    .find((row) => row.finalityThreshold === FAST);
  if (!fast) throw new Error("Circle's fees name no fast transfer");
  if (fast.minimumFee !== 0) throw new Error('Circle asks for a share of the amount, which this route does not show');
  const units = int(obj(fast.forwardFee, 'forwardFee').high, 'forward fee');
  if (units <= 0) throw new Error(`a forward fee of ${units} is not one`);
  return BigInt(units) * 10n ** BigInt(18 - DECIMALS);
}

/** The way in over Circle, with its price read anew each minute. */
export function circleRoutes(
  { circle: { deposit } }: HlNetwork,
  deps: { readonly fetch: ReadPage; readonly clock?: () => Date; readonly warn?: (message: string) => void },
): () => Promise<UserVenueCircleRoute | null> {
  const now = () => (deps.clock ?? (() => new Date()))().getTime();
  const warn = deps.warn ?? ((message: string) => void process.stderr.write(`${message}\n`));
  let kept: { readonly atMs: number; readonly route: Promise<UserVenueCircleRoute | null> } | null = null;
  const read = async (): Promise<UserVenueCircleRoute | null> => {
    try {
      const answer = await deps.fetch(deposit.feesUrl, { signal: AbortSignal.timeout(5_000) });
      if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
      const fee = feeOf(await answer.text());
      return {
        chainId: deposit.chainId,
        network: deposit.network,
        token: deposit.token,
        tokenDecimals: DECIMALS,
        address: deposit.extension,
        asset: PERP_COLLATERAL_ASSET,
        minimum: formatAmount(fee + STAYS_MOVABLE),
        confirmations: null,
        warning: null,
        credits: 'sender',
        arrivalSeconds: ARRIVAL_SECONDS,
        circle: {
          fee: formatAmount(fee),
          domain: HYPER_EVM_DOMAIN,
          forwarder: deposit.forwarder,
          tokenName: 'USD Coin',
          tokenVersion: '2',
        },
      };
    } catch (error) {
      warn(`deposit over Circle: not offered now: ${messageOf(error)}`);
      return null;
    }
  };
  return async () => {
    if (kept === null || now() - kept.atMs >= FRESH_MS) kept = { atMs: now(), route: read() };
    return await kept.route;
  };
}
