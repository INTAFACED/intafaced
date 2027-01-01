import type { IncomingHttpHeaders } from 'node:http';
import { EDGE_PRINCIPAL_HEADER, EDGE_SIGNATURE_HEADER } from '@intafaced/contracts/edge';
import { PROTOCOL_EMBEDDED_WALLET_STATUS } from '@intafaced/contracts/protocol-wallet-procedures';
import { fieldOf, lowerHex, person, Refusal, signedInReader } from '@intafaced/feature-kit';
import { practicePoolPlace } from '@intafaced/savings-pool';
import type { Address } from 'viem';
import type { App } from './app.js';
import { onePersonAtATime, transact, type PersonRow } from './db.js';

/** Whoever is signed in, with what the front door said about them. It lasts a minute, and only for asking which wallet is theirs. */
export interface Who {
  readonly id: string;
  readonly said: Readonly<Record<string, string>>;
}
export type WhoOf = (headers: IncomingHttpHeaders) => Who;

const one = (value: string | string[] | undefined): string => (Array.isArray(value) ? value[0] : value) ?? '';

export function whoReader(trust: Parameters<typeof signedInReader>[0], serviceName: string): WhoOf {
  const signedIn = signedInReader(trust, serviceName);
  return (headers) => {
    const { id } = person(signedIn, 'savings', headers);
    const said = Object.fromEntries(
      [EDGE_PRINCIPAL_HEADER, EDGE_SIGNATURE_HEADER, 'x-intafaced-region'].flatMap((name) => {
        const value = one(headers[name]);
        return value === '' ? [] : [[name, value]];
      }),
    );
    return { id, said };
  };
}

const FRESH_MS = 20_000;
/** The wallet that the app gave whoever is signed in, and the pool their savings are in. */
export class People {
  private readonly asked = new Map<string, number>();
  constructor(private readonly app: Pick<App, 'sql' | 'log' | 'settings' | 'network' | 'borrower'>) {}

  /** In practice everybody has a pool of their own, so what one tries out there touches nobody else. */
  private poolOf(id: string): Address {
    const { settings, network, borrower } = this.app;
    if (settings.pool !== null) return settings.pool;
    if (borrower === null) throw new Error('neither a pool nor practice');
    return lowerHex(practicePoolPlace(network.at.token, borrower, id).address);
  }
  private async walletOf(who: Who): Promise<Address | null> {
    const answer = await fetch(`${this.app.settings.protocolUrl.replace(/\/$/, '')}/trpc/${PROTOCOL_EMBEDDED_WALLET_STATUS.path}`, {
      headers: who.said,
      signal: AbortSignal.timeout(5_000),
    });
    const body: unknown = await answer.json();
    if (!answer.ok) throw new Error(`which wallet is theirs: ${answer.status}`);
    const { wallet } = PROTOCOL_EMBEDDED_WALLET_STATUS.output.parse(fieldOf(fieldOf(body, 'result'), 'data'));
    return wallet === null ? null : lowerHex(wallet.address);
  }

  /** Null: they have no wallet yet. When nobody answers, the one we know stays: it never becomes another one. */
  async find(who: Who): Promise<PersonRow | null> {
    const { sql, log } = this.app;
    const [known] = await sql<PersonRow[]>`SELECT * FROM people WHERE user_id = ${who.id}`;
    if (known && Date.now() - (this.asked.get(who.id) ?? 0) < FRESH_MS) return known;
    let wallet: Address | null;
    try {
      wallet = await this.walletOf(who);
    } catch (err) {
      log.warn({ err }, 'which wallet is theirs could not be asked');
      if (known) return known;
      throw new Refusal('savings.wallet_unavailable', 'We can’t look up your wallet right now. Try again in a moment.');
    }
    if (this.asked.size > 10_000) this.asked.clear();
    this.asked.set(who.id, Date.now());
    if (wallet === null) return known ?? null;
    if (known && known.wallet !== wallet) return this.follow(who.id, wallet);
    const [row] = await sql<PersonRow[]>`
      INSERT INTO people (user_id, wallet, pool) VALUES (${who.id}, ${wallet}, ${this.poolOf(who.id)})
      ON CONFLICT (user_id) DO UPDATE SET seen_at = now() RETURNING *`;
    return row ?? null;
  }
  /**
   * The app gives them another wallet than the one they began with, like a second one that asks for no passkey. It takes the place of the first only while
   * they never signed a plan, so nothing of theirs can be in savings. Later their savings lie at the first, and no other is put in its place unseen.
   */
  private async follow(id: string, wallet: Address): Promise<PersonRow> {
    const row = await transact(this.app.sql, async (tx) => {
      await onePersonAtATime(tx, id);
      const [now] = await tx<PersonRow[]>`
        UPDATE people SET wallet = ${wallet}, over_since = NULL, seen_at = now() WHERE user_id = ${id}
          AND NOT EXISTS (SELECT 1 FROM plans WHERE user_id = ${id} AND signature IS NOT NULL) RETURNING *`;
      return now;
    });
    if (row === undefined) throw new Error('the app says another wallet for somebody than the one their savings are at');
    return row;
  }
  async me(who: Who): Promise<PersonRow> {
    const row = await this.find(who);
    if (row === null) throw new Refusal('savings.no_wallet', 'Make your wallet first.');
    return row;
  }
}
