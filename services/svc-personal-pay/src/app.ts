import type { FastifyBaseLogger } from 'fastify';
import type { PauseReader, StopReader, WalletStandsReader } from '@intafaced/feature-kit';
import type { Sql } from './db.js';
import type { Settings } from './env.js';
import type { Head, Network } from './network.js';
import type { Directory, People, WhoOf } from './people.js';
import type { Promises } from './promises.js';
import type { Savings } from './savings.js';

export interface App {
  readonly sql: Sql;
  readonly network: Network;
  readonly directory: Directory;
  readonly people: People;
  readonly who: WhoOf;
  /** Null: no other part of the app pays from these wallets, so nobody else is asked. */
  readonly promises: Promises | null;
  /** Null: no part of a payment comes out of savings. */
  readonly savings: Savings | null;
  /** Whether a person froze their account. Asked right before anything of theirs goes out. */
  readonly freeze: PauseReader;
  /** Whether a wallet that somebody brought is still theirs, connected and allowed. Asked in the same moment, for whatever leaves one. */
  readonly wallets: WalletStandsReader;
  /** Whether payments are stopped for everybody. Asked in the same moment, for whatever pays somebody. */
  readonly stop: StopReader;
  readonly settings: Settings['env'];
  readonly log: Pick<FastifyBaseLogger, 'warn' | 'error' | 'info'>;
  /** The newest blocks, and when we saw them. */
  head: Head | null;
  sawAt: number;
  /** Null: nothing can be sent, because no key is set. */
  sends: 'on' | 'waiting' | null;
  links: boolean;
  /** Whether our contract for payments to a partner is there. */
  spends: boolean;
  cards: boolean;
  /** Whether our contract that brings a part out of savings is there. */
  together: boolean;
  moreCards: boolean;
  /** Something is to be sent or looked at now, and not only in the next round. */
  wake: () => void;
  /** Waits until the next round has looked, and never longer than this. */
  nextRound: (mostMs: number) => Promise<void>;
}
/** A look at the network that is older than this says nothing about now. */
export const sees = (app: App): boolean =>
  app.head !== null && Date.now() - app.sawAt < Math.max(20_000, app.settings.PERSONAL_PAY_POLL_MS * 5);
