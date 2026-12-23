import type { DepthHub } from '../depth/hub.js';
import { lookUpMarket, type MarketDirectory } from './sources.js';

export interface ResolvedMarket {
  readonly id: string;
  readonly symbol: string | null;
}

export interface MarketResolver {
  resolve(input: string): Promise<ResolvedMarket | null>;
}

export class HubMarketResolver implements MarketResolver {
  readonly #hub: Pick<DepthHub, 'ensureKnownMarket'>;
  readonly #directory: MarketDirectory;

  constructor(hub: Pick<DepthHub, 'ensureKnownMarket'>, directory: MarketDirectory) {
    this.#hub = hub;
    this.#directory = directory;
  }

  async resolve(input: string): Promise<ResolvedMarket | null> {
    if (!input.includes('/')) {
      if (await this.#hub.ensureKnownMarket(input)) {
        return { id: input, symbol: await lookUpMarket(this.#directory, () => this.#directory.symbolFor(input)) };
      }
    }
    const id = await lookUpMarket(this.#directory, () => this.#directory.idForSymbol(input));
    if (id === null) return null;
    if (!(await this.#hub.ensureKnownMarket(id))) return null;
    return { id, symbol: input };
  }
}
