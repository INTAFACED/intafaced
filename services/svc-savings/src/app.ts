import type { PauseReader } from '@intafaced/feature-kit';
import type { MoneyDoor } from '@intafaced/money-contract';
import type { FastifyBaseLogger } from 'fastify';
import type { Address } from 'viem';
import type { Sql } from './db.js';
import type { Settings } from './env.js';
import type { Network } from './network.js';
import type { People, WhoOf } from './people.js';

export interface App {
  readonly sql: Sql;
  readonly network: Network;
  readonly people: People;
  readonly who: WhoOf;
  /** Where every payment from the same wallet is promised. */
  readonly money: MoneyDoor;
  /** Whether somebody's account is frozen, and when that ended. */
  readonly freeze: PauseReader;
  readonly settings: Settings;
  readonly runner: Address;
  /** Who borrows from the practice pools. Null: the pool is somebody else's. */
  readonly borrower: Address | null;
  readonly log: Pick<FastifyBaseLogger, 'warn' | 'error' | 'info'>;
  /** When our last whole round began, by our own clock. */
  sawAt: number;
  /** svc-money has heard since we began what we had promised. */
  carried: boolean;
  /** A round at once instead of at its time. */
  hurry: () => void;
}
/** A look at the network that is older than this says nothing about now. */
export const sees = (app: App): boolean => Date.now() - app.sawAt < Math.max(20_000, app.settings.env.SAVINGS_POLL_MS * 5);
