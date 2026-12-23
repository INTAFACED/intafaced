import type { DepthSnapshot } from '@intafaced/market-data';

export interface DepthSource {
  markets(): Promise<readonly string[]>;

  snapshot(marketId: string, limit: number): Promise<DepthSnapshot>;
}

export class DepthSourceError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = 'DepthSourceError';
  }
}

export class DepthNoBookError extends DepthSourceError {
  constructor(readonly marketId: string) {
    super(`${marketId}: the market holds no book`, 404);
    this.name = 'DepthNoBookError';
  }
}
