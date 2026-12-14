import type { DepthHub } from '../depth/hub.js';
import type { MarketDirectory } from './sources.js';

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
        await this.#directory.refresh();
        return { id: input, symbol: this.#directory.symbolFor(input) };
      }
    }
    await this.#directory.refresh();
    const id = this.#directory.idForSymbol(input);
    if (id === null) return null;
    if (!(await this.#hub.ensureKnownMarket(id))) return null;
    return { id, symbol: input };
  }
}
