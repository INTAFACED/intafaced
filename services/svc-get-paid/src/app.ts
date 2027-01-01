import type { FastifyBaseLogger } from 'fastify';
import type { Chat } from '@intafaced/get-paid-contract';
import type { Sql } from './db.js';
import type { PauseReader, StopReader, WalletOwnersReader } from '@intafaced/feature-kit';
import type { Settings } from './env.js';
import type { ChatAdapter } from './chat/types.js';
import type { Head, Network } from './network.js';
import type { Directory, People, WhoOf } from './people.js';
import type { Practice } from './practice.js';
import type { Promises } from './promises.js';
import type { MoneyGate } from './real-money.js';
import type { Trading } from './trading.js';

export interface App {
  readonly spends?: import('@intafaced/personal-pay-contract/spend-door').SpendDoor | null;
  readonly sql: Sql;
  readonly network: Network;
  readonly directory: Directory;
  readonly people: People;
  readonly who: WhoOf;
  /** Asked each time, right before something of theirs goes out. */
  readonly freeze: PauseReader;
  /** Whether payments are stopped for everybody, also for whoever has no account. Asked in the same moment. */
  readonly stop: StopReader;
  /** Whose accounts a wallet belongs to, for whoever pays without having signed in. */
  readonly wallets: WalletOwnersReader;
  readonly settings: Settings['env'];
  readonly log: Pick<FastifyBaseLogger, 'warn' | 'error' | 'info'>;
  /** The chats that a doorman of ours can work in. One whose key or address is blank isn't there. */
  readonly chats: ReadonlyMap<Chat, ChatAdapter>;
  /** What every part of the app has promised out of the wallets it gave people. Null: nobody is asked, and this service counts its own. */
  readonly promises: Promises | null;
  /** Where money is real, two founders have to have opened it. */
  readonly gate: MoneyGate;
  /** What leaders made with the wallets they trade with. Null: nobody reads the exchange here. */
  readonly trading: Trading | null;
  /** Null: the money is real enough not to be given away. */
  readonly practice: Practice | null;
  /** The newest blocks, and when we saw them. */
  head: Head | null;
  sawAt: number;
  /** Null: nothing can be sent, because no key is set. */
  sends: 'on' | 'waiting' | null;
}
/** What a chat said about somebody is asked again after so many seconds. After twice as many nobody is charged on it. */
export const staleSeconds = (app: App): number => (app.practice === null ? 300 : 5);
/** A look at the network that is older than this says nothing about now. */
export const sees = (app: App): boolean =>
  app.head !== null && Date.now() - app.sawAt < Math.max(20_000, app.settings.GET_PAID_POLL_MS * 5);
/** The network's own time, or null when we can't see it. */
export const nowOf = (app: App): bigint | null => (sees(app) ? (app.head?.time ?? null) : null);
