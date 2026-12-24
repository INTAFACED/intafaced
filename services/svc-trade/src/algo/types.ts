import type { Amount } from '@intafaced/ledger-client';

export type AlgoMarkQuality = 'mid' | 'last' | 'index';

export interface AlgoQuotedMark {
  readonly marketId: string;
  readonly price: Amount;
  readonly asOf: Date;
  readonly quality: AlgoMarkQuality;
}
