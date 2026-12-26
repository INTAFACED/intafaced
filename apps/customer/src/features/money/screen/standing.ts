import type { VerificationGap } from '../../../shared/verification-gap';

export const PAR_ASSETS: ReadonlySet<string> = new Set(['USDT', 'USDC', 'USD']);

export interface SourceRow {
  asset: string;
  amount: string;
  key?: string;
}

export type PartRead =
  | { state: 'reading' }
  | { state: 'unread'; verify?: true; gap?: VerificationGap }
  | { state: 'read'; asOf: string; rows: SourceRow[]; missing?: string[]; elsewhere?: string[]; anyMissing?: boolean };
