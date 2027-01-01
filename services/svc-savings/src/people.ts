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
    const at = known && wallet !== null && known.wallet !== wallet ? await this.goWith(known, wallet) : known;
    if (this.asked.size > 10_000) this.asked.clear();
    this.asked.set(who.id, Date.now());
    if (wallet === null) return at ?? null;
    const [row] = await sql<PersonRow[]>`
      INSERT INTO people (user_id, wallet, pool) VALUES (${who.id}, ${wallet}, ${this.poolOf(who.id)})
      ON CONFLICT (user_id) DO UPDATE SET seen_at = now() RETURNING *`;
    return row ?? null;
  }
  /**
   * The app gave them another wallet since. As long as they never signed anything here, nothing of theirs lies at the one before it, so savings go with them.
   * Words they haven't signed were for the wallet before, and go. Once they signed, their money may lie there, and another wallet never takes its place.
   */
  private goWith(known: PersonRow, wallet: Address): Promise<PersonRow> {
    return transact(this.app.sql, async (tx) => {
      await onePersonAtATime(tx, known.user_id);
      const [signed] = await tx`SELECT 1 FROM plans WHERE user_id = ${known.user_id} AND signature IS NOT NULL LIMIT 1`;
      if (signed !== undefined)
        throw new Refusal(
          'savings.wallet_unavailable',
          'Your savings are with the wallet you had before, so they can’t be shown or used with this one. They are still yours.',
        );
      const [now] = await tx<PersonRow[]>`
        UPDATE people SET wallet = ${wallet}, over_since = NULL WHERE user_id = ${known.user_id} AND wallet IN (${known.wallet}, ${wallet}) RETURNING *`;
      // Two asked at once, and the other one heard of a wallet after this one.
      if (now === undefined)
        throw new Refusal('savings.wallet_unavailable', 'We can’t look up your wallet right now. Try again in a moment.');
      await tx`DELETE FROM plans WHERE user_id = ${known.user_id} AND wallet <> ${wallet}`;
      return now;
    });
  }
  async me(who: Who): Promise<PersonRow> {
    const row = await this.find(who);
    if (row === null) throw new Refusal('savings.no_wallet', 'Make your wallet first.');
    return row;
  }
}
