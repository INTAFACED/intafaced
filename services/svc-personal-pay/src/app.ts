import type { FastifyBaseLogger } from 'fastify';
import type { Sql } from './db.js';
import type { Settings } from './env.js';
import type { Head, Network } from './network.js';
import type { Directory, People, WhoOf } from './people.js';

export interface App {
  readonly sql: Sql;
  readonly network: Network;
  readonly directory: Directory;
  readonly people: People;
  readonly who: WhoOf;
  readonly settings: Settings['env'];
  readonly log: Pick<FastifyBaseLogger, 'warn' | 'error' | 'info'>;
  /** The newest blocks, and when we saw them. */
  head: Head | null;
  sawAt: number;
  /** Null: nothing can be sent, because no key is set. */
  sends: 'on' | 'waiting' | null;
  links: boolean;
}
/** A look at the network that is older than this says nothing about now. */
export const sees = (app: App): boolean =>
  app.head !== null && Date.now() - app.sawAt < Math.max(20_000, app.settings.PERSONAL_PAY_POLL_MS * 5);
