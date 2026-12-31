import type { Room } from '@intafaced/money-contract';
import type { FastifyBaseLogger } from 'fastify';
import type { Sql } from './db.js';
import type { Head, Network } from './network.js';

export interface App {
  readonly sql: Sql;
  readonly network: Network;
  /** Those who take their promises here. */
  readonly rooms: readonly Room[];
  readonly log: Pick<FastifyBaseLogger, 'warn' | 'error' | 'info'>;
  /** The newest block of our last whole round, and when that was. */
  head: Head | null;
  sawAt: number;
}
