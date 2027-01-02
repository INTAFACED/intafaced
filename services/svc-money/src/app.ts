import type { FreezeReader, PauseReader } from '@intafaced/feature-kit';
import type { Room } from '@intafaced/money-contract';
import type { Most } from '@intafaced/money-contract/rules';
import type { FastifyBaseLogger } from 'fastify';
import type { Sql } from './db.js';
import type { Head, Network } from './network.js';

export interface App {
  readonly sql: Sql;
  readonly network: Network;
  /** Those who take their promises here. */
  readonly rooms: readonly Room[];
  /** What we let go for anybody in 24 hours. */
  readonly most: Most;
  /** Whether somebody has frozen everything of theirs. Identity alone knows. */
  readonly freeze: FreezeReader & PauseReader;
  readonly log: Pick<FastifyBaseLogger, 'warn' | 'error' | 'info'>;
  /** The newest block of our last whole round, and when that was. */
  head: Head | null;
  sawAt: number;
}
