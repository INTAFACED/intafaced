import type { ApiClient } from '../shared/api';
import type { VerificationGap } from '../shared/verification-gap';
import type { Poller } from './poll';

export type Decimal = string;

/** What a reader needs: who asks, through what, and the one that reads for everybody. */
export interface DataEnv {
  poller: Poller;
  api: ApiClient;
  userId: string | null;
  now?: () => number;
}

export interface Refused {
  code: string;
  gap?: VerificationGap;
}

export type Loadable<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T; asOf: number }
  | { status: 'empty' }
  | ({ status: 'refused' } & Refused)
  | { status: 'error'; retry: () => void };

export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

export interface RefusalCopy {
  title: string;
  body: string;
  action?: { label: string; href: string };
  reference?: string;
}
