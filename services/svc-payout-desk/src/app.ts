import type { FrontDoor, PauseReader, StopReader } from '@intafaced/feature-kit';
import type { Amount } from '@intafaced/money-math';
import type { Address } from 'viem';
import type { Chain } from './chain/chain.js';
import type { Lines } from './chain/line.js';
import type { Place } from './chain/network.js';
import type { Sql } from './store/db.js';
import type { AccountOf } from './domain/accounts.js';
import type { CallerLimits } from './domain/callers.js';
import type { Practice } from './practice.js';
import type { People, WhoOf } from './room/people.js';
import type { Promises } from './room/promises.js';

export interface Settings {
  /** Where people reach this service, without a trailing slash. Approval links, receipt links and the sign-in message carry it. */
  readonly publicUrl: string;
  /** How much older than the newest block a payout's block must be, by the blocks' own time, before we say "paid". */
  readonly paidAfterSeconds: number;
  /** How much older than the newest block one must be, by the blocks' own time, before we believe a node that calls it final. */
  readonly finalSeconds: number;
  /** How long an approval stays good after it was asked for. */
  readonly approvalSeconds: number;
  readonly limits: PayoutLimits;
  /** Webhook secrets are made from it, one per endpoint. */
  readonly secret: string;
  /** Test only: `host:port` pairs a webhook may reach although they are private or plain http. */
  readonly webhookTestHosts: readonly string[];
  readonly webhookRetrySeconds: readonly number[];
  readonly relayRetrySeconds: number;
  /** A transaction that is still waiting after this long is sent again with a higher fee. */
  readonly relayBumpSeconds: number;
  readonly relayLimits: RelayLimits;
  /** Where the front door stands. Null: there is none, and nobody is believed about where a request came from. */
  readonly door: FrontDoor;
  readonly callerLimits: CallerLimits;
  /** What people and their wallets are told about the network. */
  readonly place: Place;
  /** Only somebody who is signed in at INTAFACED opens a new desk. */
  readonly accountsOnly: boolean;
  /** INTAFACED's app, where they open it. Null: nobody said where it stands. */
  readonly appUrl: string | null;
  /** Who that is, when the request came through their front door. */
  readonly accountOf: AccountOf;
}

/** For every firm. The owner sets it; there is no default. */
export interface PayoutLimits {
  readonly people: number;
  readonly perPerson: Amount;
  readonly perPayout: Amount;
  /** From this much on two people have to approve. Null: each firm decides that for itself. */
  readonly twoApproversFrom: Amount | null;
}

/** What we are ready to pay for gas. The owner sets it; there is no default. Amounts are in wei. */
export interface RelayLimits {
  readonly maxGas: bigint;
  readonly perDay: bigint;
  readonly perFirmPerDay: bigint;
}

export interface Log {
  info(data: object, message: string): void;
  warn(data: object, message: string): void;
}

/** What the desk needs as a room of the app, where the account opens it and the wallet of the app pays. */
export interface Room {
  readonly who: WhoOf;
  readonly people: People;
  /** Where every payment from the same wallet is promised. */
  readonly promises: Promises;
  /** Whether somebody's account is frozen, and when that ended. */
  readonly freeze: PauseReader;
  /** Whether payments are stopped for everybody. */
  readonly stop: StopReader;
}

export interface App {
  readonly sql: Sql;
  readonly chain: Chain;
  /** Which blocks belong to the chain, as of our last round. */
  readonly lines: Lines;
  readonly settings: Settings;
  /** Null: this is a network that others run, and nobody is given anything. */
  readonly practice: Practice | null;
  /** Null: it stands at an address of its own, where a wallet signs in. */
  readonly room: Room | null;
  readonly log: Log;
  /** The newest block the scanner has looked at. */
  head: bigint;
  /** Our copy of the chain goes up to the newest block. Nothing is sent while it does not. */
  synced: boolean;
  /** When that was last so, in milliseconds. 0: not since this server started. */
  syncedAt: number;
  /** Why the last round could not be used. Null when it could. */
  why: string | null;
  /** When we last said in the log why a round could not be used, in milliseconds. */
  saidAt: number;
  /** Why everything stands still until a person has looked: a block that was final is gone. */
  stopped: string | null;
  /** Newest blocks in a row that did not come after our final one. */
  strayHeads: number;
  /** When the first of them came, in milliseconds. */
  strayedSince: number;
  relayer: 'on' | 'off' | 'out_of_gas' | 'limit_reached' | 'account_shared';
  /** The relayer's account has sent more than our own list has: another program uses it. Nothing new is sent while that is so. */
  relayerShared: boolean;
  /** Since this server started another program has used a number that we had given to a transaction of ours. */
  numberTaken: boolean;
  readonly relayerAddress: Address | undefined;
}
