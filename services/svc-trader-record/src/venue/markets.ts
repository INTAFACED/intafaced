import { VenueError } from '../errors.js';
import { ONE, parseAmount } from '../money.js';
import type { Reader } from './client.js';
import { readDexs, readPerpMetas, readSpotMeta } from './rows.js';

/** How the venue counts a trade towards the volume it publishes. */
export interface VolumeRule {
  readonly part: 'full' | 'double' | 'tenth';
  /** Unix milliseconds from which we know this to be the rule. Null: we don't. */
  readonly since: number | null;
}

export type Market =
  /** `token`: the coin that profit, fees and funding are paid in. `dex` is empty for the venue's own markets. */
  | { readonly kind: 'perp'; readonly dex: string; readonly token: string }
  | { readonly kind: 'spot'; readonly base: string; readonly token: string }
  /** A yes/no market: bought and sold like a coin, held as a balance under `base`. */
  | { readonly kind: 'outcome'; readonly base: string; readonly token: string };

/**
 * What is missing in the three answers a list of markets is made of, or null. They come from servers that need not agree, and from a bad
 * moment one of them can be empty. Everything we say about a trade goes by this list, so half of one is worse than none.
 */
function gapIn(
  meta: ReturnType<typeof readSpotMeta>,
  dexs: ReturnType<typeof readDexs>,
  metas: ReturnType<typeof readPerpMetas>,
): string | null {
  const coins = new Set(meta.tokens.map((t) => t.index));
  if (meta.tokens.find((t) => t.index === 0)?.name !== 'USDC') return 'no USDC among the coins';
  if (dexs[0] !== null) return "the venue's own perps are not among the perp venues";
  if (metas.length !== dexs.length) return `${dexs.length} perp venues, and the markets of ${metas.length}`;
  if (metas.some((perps) => perps.universe.length === 0)) return 'a perp venue without a market';
  if (meta.universe.length === 0) return 'no pairs of coins';
  if (metas.some((perps) => !coins.has(perps.collateralToken))) return 'a perp venue is paid in a coin that is not listed';
  if (meta.universe.some((pair) => pair.tokens.some((token) => !coins.has(token)))) return 'a pair has a coin that is not listed';
  return null;
}

interface Lists {
  readonly spot: ReadonlyMap<string, { base: string; quote: string }>;
  readonly dexToken: ReadonlyMap<string, string>;
  readonly rules: ReadonlyMap<string, VolumeRule>;
  readonly digits: ReadonlyMap<string, number>;
  readonly coinDigits: ReadonlyMap<string, number>;
  /** The number a market has in a signed order. */
  readonly assets: ReadonlyMap<number, string>;
  readonly dexs: readonly string[];
}

/** Which market is what: the venue's own perps, those of other deployers, spot pairs and outcomes. */
export class Markets {
  private constructor(private readonly its: Lists) {}
  /** All perp venues but the main one. */
  get dexs(): readonly string[] {
    return this.its.dexs;
  }

  static async read(venue: Reader): Promise<Markets> {
    const meta = readSpotMeta(await venue.info({ type: 'spotMeta' }));
    const dexs = readDexs(await venue.info({ type: 'perpDexs' }));
    const metas = readPerpMetas(await venue.info({ type: 'allPerpMetas' }));
    const gap = gapIn(meta, dexs, metas);
    if (gap !== null) throw new VenueError(`the list of markets is not whole: ${gap}`);
    /** External: a price has at most six decimals less those of the size on perps, eight on coins. */
    const digits = new Map<string, number>(metas.flatMap((perps) => perps.universe.map((m) => [m.name, 6 - m.szDecimals] as const)));
    const sizes = new Map(meta.tokens.map((t) => [t.index, t.szDecimals]));
    const names = new Map(meta.tokens.map((t) => [t.index, t.name]));
    const spot = new Map<string, { base: string; quote: string }>();
    for (const pair of meta.universe) {
      const legs = {
        base: names.get(pair.tokens[0]) ?? `token ${pair.tokens[0]}`,
        quote: names.get(pair.tokens[1]) ?? `token ${pair.tokens[1]}`,
      };
      const size = sizes.get(pair.tokens[0]);
      if (size !== undefined) for (const name of [pair.name, `@${pair.index}`]) digits.set(name, 8 - size);
      spot.set(pair.name, legs);
      spot.set(`@${pair.index}`, legs);
    }
    const dexToken = new Map<string, string>();
    metas.forEach((perps, i) => dexToken.set(dexs[i]?.name ?? '', names.get(perps.collateralToken) ?? `token ${perps.collateralToken}`));
    // The change time comes without a zone, in UTC. 1970 or nothing: it was never changed.
    const rules = new Map(
      metas.flatMap((perps) =>
        perps.universe.map((m): readonly [string, VolumeRule] => {
          const since = m.lastFeeScaleChangeTime === undefined ? 0 : Date.parse(`${m.lastFeeScaleChangeTime.slice(0, 19)}Z`);
          const isUsual = parseAmount(m.deployerFeeScale ?? '1') === ONE && !Number.isNaN(since);
          return [m.name, { part: m.growthMode === 'enabled' ? 'tenth' : 'full', since: isUsual ? since : null }];
        }),
      ),
    );
    return new Markets({
      spot,
      dexToken,
      rules,
      digits,
      coinDigits: new Map(meta.tokens.map((t) => [t.name, t.weiDecimals])),
      // External: the venue's own perps from 0, pairs of coins from 10,000, and each other perp venue its own 10,000 from 110,000.
      assets: new Map([
        ...metas.flatMap((perps, dex) => perps.universe.map((perp, i) => [dex === 0 ? i : 100_000 + dex * 10_000 + i, perp.name] as const)),
        ...meta.universe.map((pair) => [10_000 + pair.index, pair.name] as const),
      ]),
      dexs: dexs.flatMap((dex) => (dex === null ? [] : [dex.name])),
    });
  }

  /** Whether this list has it. One that is some minutes old, or from a server that is behind, does not have the newest. */
  has(coin: string): boolean {
    return coin.startsWith('#') || this.its.digits.has(coin);
  }
  /** Whether this list knows the coin by its name. */
  knowsCoin(token: string): boolean {
    return token.startsWith('+') || this.its.coinDigits.has(token);
  }
  /** How many markets it has. */
  get size(): number {
    return this.its.digits.size;
  }

  /** `feeToken` helps out for a perp venue that no longer exists. */
  of(coin: string, feeToken?: string): Market {
    if (coin.startsWith('#')) return { kind: 'outcome', base: `+${coin.slice(1)}`, token: 'USDC' };
    const pair = this.its.spot.get(coin);
    if (pair !== undefined) return { kind: 'spot', base: pair.base, token: pair.quote };
    const dex = coin.includes(':') ? coin.slice(0, coin.indexOf(':')) : '';
    return { kind: 'perp', dex, token: this.its.dexToken.get(dex) ?? feeToken ?? 'USDC' };
  }

  /**
   * External: the daily volume decides a trader's fee, so the venue weighs it. Perps on its own markets count in full, coins bought
   * with USDC double, and markets of other deployers in full, or a tenth in "growth mode". All of it was exact to the cent on real accounts.
   * Pairs of two dollar coins, yes/no markets and markets whose deployer takes another share follow rules we don't know.
   */
  volumeRule(coin: string): VolumeRule {
    const market = this.of(coin);
    if (market.kind === 'spot') return { part: 'double', since: market.token === 'USDC' && !/USD/.test(market.base) ? 0 : null };
    if (market.kind === 'perp' && market.dex === '') return { part: 'full', since: 0 };
    return this.its.rules.get(coin) ?? { part: 'full', since: null };
  }

  /** The last digit a price of this market can have. The venue rounds the entry price of a position to it. */
  priceUnit(coin: string): bigint | null {
    const digits = this.its.digits.get(coin);
    return digits === undefined ? null : 10n ** BigInt(18 - Math.max(0, digits));
  }

  /** The market behind the number in a signed order. */
  assetName(asset: number): string | null {
    return this.its.assets.get(asset) ?? null;
  }

  /** The smallest part of a coin that the chain counts. */
  coinUnit(token: string): bigint | null {
    const digits = this.its.coinDigits.get(token);
    return digits === undefined || digits > 18 ? null : 10n ** BigInt(18 - digits);
  }

  tokenOfDex(dex: string): string {
    return this.its.dexToken.get(dex) ?? 'USDC';
  }

  /** How people write it: HYPE/USDC and not @107. */
  label(coin: string): string {
    const pair = this.its.spot.get(coin);
    return pair === undefined ? coin : `${pair.base}/${pair.quote}`;
  }

  /** The markets that lead from a coin to dollars: its pair with USDC, or one with a coin that has such a pair. Null: there is no way. */
  route(token: string): readonly string[] | null {
    if (token === 'USDC') return [];
    // Shares in yes/no markets are held as +123 and priced as #123.
    if (token.startsWith('+')) return [`#${token.slice(1)}`];
    const pairs = [...this.its.spot].filter(([, pair]) => pair.base === token);
    const direct = pairs.find(([, pair]) => pair.quote === 'USDC');
    if (direct !== undefined) return [direct[0]];
    for (const [coin, { quote }] of pairs) {
      const next = [...this.its.spot].find(([, pair]) => pair.base === quote && pair.quote === 'USDC');
      if (next !== undefined) return [coin, next[0]];
    }
    return null;
  }
}
