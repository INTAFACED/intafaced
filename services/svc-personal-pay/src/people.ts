import type { IncomingHttpHeaders } from 'node:http';
import { EDGE_PRINCIPAL_HEADER, EDGE_SIGNATURE_HEADER } from '@intafaced/contracts/edge';
import { IDENTITY_ME, IDENTITY_USERS_RESOLVE_HANDLE } from '@intafaced/contracts/identity-handles';
import { PROTOCOL_EMBEDDED_WALLET_STATUS, PROTOCOL_VENUE_WALLET_STATUS } from '@intafaced/contracts/protocol-wallet-procedures';
import { fieldOf, lowerHex, person, Refusal, signedInReader } from '@intafaced/feature-kit';
import type { Lookup, Person } from '@intafaced/personal-pay-contract';
import type { Address } from 'viem';
import type { z } from 'zod';
import type { App } from './app.js';
import type { Db } from './db.js';
import { hashOf } from './ids.js';

/** Whoever is signed in, with what the front door said about them. It lasts a minute, and only for asking who people are. */
export interface Who {
  readonly id: string;
  readonly said: Readonly<Record<string, string>>;
}
export type WhoOf = (headers: IncomingHttpHeaders) => Who;

const REGION_HEADER = 'x-intafaced-region';
const one = (value: string | string[] | undefined): string => (Array.isArray(value) ? value[0] : value) ?? '';

export function whoReader(trust: Parameters<typeof signedInReader>[0], serviceName: string): WhoOf {
  const signedIn = signedInReader(trust, serviceName);
  return (headers) => {
    const { id } = person(signedIn, 'personal_pay', headers);
    const said = Object.fromEntries(
      [EDGE_PRINCIPAL_HEADER, EDGE_SIGNATURE_HEADER, REGION_HEADER].flatMap((name) => {
        const value = one(headers[name]);
        return value === '' ? [] : [[name, value]];
      }),
    );
    return { id, said };
  };
}

/** Asked and refused, with the code the other service gave. */
class Refused extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** Who people are, asked in the name of whoever is signed in: they learn here exactly what they could ask for themselves, and no more often. */
export class Directory {
  constructor(private readonly at: { readonly identityUrl: string; readonly protocolUrl: string }) {}

  private async ask<T>(
    base: string,
    record: { readonly path: string; readonly output: z.ZodType<T> },
    { who, input }: { who: Who; input?: unknown },
  ): Promise<T> {
    const query = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
    const answer = await fetch(`${base.replace(/\/$/, '')}/trpc/${record.path}${query}`, {
      headers: who.said,
      signal: AbortSignal.timeout(5_000),
    });
    const body: unknown = await answer.json();
    if (!answer.ok) throw new Refused(String(fieldOf(fieldOf(fieldOf(body, 'error'), 'data'), 'code') ?? answer.status));
    return record.output.parse(fieldOf(fieldOf(body, 'result'), 'data'));
  }
  async me(who: Who): Promise<{ handle: string; wallet: Address | null }> {
    const [me, status] = await Promise.all([
      this.ask(this.at.identityUrl, IDENTITY_ME, { who }),
      this.ask(this.at.protocolUrl, PROTOCOL_EMBEDDED_WALLET_STATUS, { who }),
    ]);
    return { handle: me.handle, wallet: status.wallet === null ? null : lowerHex(status.wallet.address) };
  }
  /** The wallets of their own that they connected for trading, and whose connection stands now. */
  async connected(who: Who): Promise<readonly Address[]> {
    const { connections } = await this.ask(this.at.protocolUrl, PROTOCOL_VENUE_WALLET_STATUS, { who });
    return connections.filter((one) => one.status === 'live').map((one) => lowerHex(one.address));
  }
  resolve(who: Who, handle: string) {
    return this.ask(this.at.identityUrl, IDENTITY_USERS_RESOLVE_HANDLE, { who, input: { handle } });
  }
}

export interface Row {
  readonly user_id: string;
  readonly handle: string;
  readonly wallet: Address | null;
}
const FRESH_MS = 20_000;
/** A name is one person's. Whoever we knew under it before has another one now, which we learn when they are here again. */
const onlyOne = (db: Db, { user_id, handle }: Row) =>
  db`UPDATE people SET handle = NULL WHERE lower(handle) = ${handle.toLowerCase()} AND user_id <> ${user_id}`;
/** What we know of whoever is signed in, and asked again now and then. When nobody answers, what we knew stays: who they are is certain already. */
export class People {
  private readonly at = new Map<string, number>();
  constructor(private readonly app: Pick<App, 'sql' | 'directory' | 'log'>) {}

  async me(who: Who): Promise<Row> {
    const { app, at } = this;
    const [found] = await app.sql<(Omit<Row, 'handle'> & { handle: string | null })[]>`
      SELECT user_id, handle, wallet FROM people WHERE user_id = ${who.id}`;
    const known = found && found.handle !== null ? { ...found, handle: found.handle } : undefined;
    if (known?.wallet && Date.now() - (at.get(who.id) ?? 0) < FRESH_MS) return known;
    try {
      const { handle, wallet } = await app.directory.me(who);
      const [row] = await app.sql<Row[]>`
        INSERT INTO people (user_id, handle, wallet) VALUES (${who.id}, ${handle}, ${wallet})
        ON CONFLICT (user_id) DO UPDATE SET handle = excluded.handle, wallet = coalesce(excluded.wallet, people.wallet), seen_at = now()
        RETURNING user_id, handle, wallet`;
      if (at.size > 10_000) at.clear();
      at.set(who.id, Date.now());
      if (row) {
        await onlyOne(app.sql, row);
        return row;
      }
    } catch (err) {
      app.log.warn({ err }, 'who somebody is could not be asked');
    }
    if (known) return known;
    throw new Refusal('personal_pay.names_unavailable', 'We can’t look people up right now. Try again in a moment.');
  }
}

export interface Found {
  readonly row: Row;
  readonly lookup: Extract<Lookup, { found: true }>;
  /** They have asked this very person under this name, after everything that made it another one's. */
  readonly asked: boolean;
}
/** They paid somebody else under a name that this person has. `others`: which names, and whom. */
export function otherPerson(person: string | null, others: readonly (readonly [string, string])[]): Change | null {
  const [first] = others;
  return first === undefined ? null : { what: 'other_person', typed: first[0], sawChange: hashOf(['other_person', person, others]) };
}
type Change = NonNullable<Found['lookup']['changed']>;
export const nameChanged = (change: Change, now: string | null) =>
  new Refusal(
    'personal_pay.name_changed',
    change.what === 'renamed'
      ? `They are called ${now ?? 'something else'} now. Look at the name first.`
      : 'This name belongs to somebody else than the last time. Look at it first.',
  );
const bareName = (typed: string): string => typed.trim().replace(/^@/, '');

/**
 * Who a typed name is, as svc-identity tells whoever asks. A name that nobody has any more is looked for among the people the asker has paid under
 * it, so that a new name doesn't lose them somebody they know. Anybody else learns nothing.
 */
export async function lookUp(app: App, who: Who, typed: string): Promise<Found | null> {
  const name = bareName(typed);
  const [before] = await app.sql<{ person: string; handle: string | null }[]>`
    SELECT k.person, p.handle FROM known_names k JOIN people p ON p.user_id = k.person WHERE k.payer = ${who.id} AND k.name = ${name.toLowerCase()}`;
  let hit = await resolve(app, who, name);
  const newName = hit || !before?.handle || before.handle.toLowerCase() === name.toLowerCase() ? null : before.handle;
  if (before && newName !== null) {
    const now = await resolve(app, who, newName);
    hit = now?.userId === before.person ? now : null;
  }
  if (!hit) return null;
  const { userId, handle, self } = hit;
  const [row] = await app.sql<Row[]>`
    UPDATE people SET handle = ${handle} WHERE user_id = ${userId} RETURNING user_id, handle, wallet`;
  await onlyOne(app.sql, { user_id: userId, handle, wallet: null });
  const [paid] = await app.sql`SELECT 1 FROM known_names WHERE payer = ${who.id} AND person = ${userId} LIMIT 1`;
  const { others, asked } = await othersUnder(app.sql, who.id, { name: handle.toLowerCase(), person: userId });
  const renamed: Change | null =
    newName === null ? null : { what: 'renamed', typed: name, sawChange: hashOf(['renamed', userId, name.toLowerCase(), handle]) };
  const them: Person = { handle, handleThen: null, me: self };
  return {
    row: row ?? { user_id: userId, handle, wallet: null },
    asked,
    lookup: {
      found: true,
      person: them,
      canBePaid: row?.wallet != null && !self,
      paidBefore: paid !== undefined,
      changed: otherPerson(userId, others) ?? renamed,
    },
  };
}
/**
 * Whom else they know under this name. First whoever they paid under it. Then everybody they asked, or who asked or paid them, until they themselves
 * went to the one who has it now: that one writing to them first changes nothing.
 */
async function othersUnder(
  sql: Db,
  me: string,
  { name, person }: { name: string; person: string },
): Promise<{ others: [string, string][]; asked: boolean }> {
  const [paid] = await sql<{ person: string; paid_at: Date }[]>`
    SELECT person, paid_at FROM known_names WHERE payer = ${me} AND name = ${name}`;
  const [mine] = await sql<{ at: Date | null }[]>`
    SELECT max(created_at) AS at FROM payments WHERE creator = ${me} AND from_user = ${person} AND lower(from_handle) = ${name}`;
  const askedAt = mine?.at ?? null;
  if (paid && paid.person !== person) return { others: [[name, paid.person]], asked: askedAt !== null && askedAt > paid.paid_at };
  const since = new Date(Math.max(askedAt?.getTime() ?? 0, paid?.paid_at.getTime() ?? 0));
  const met = await sql<{ person: string }[]>`
    SELECT DISTINCT person FROM (
      SELECT to_user AS person, created_at FROM payments
        WHERE from_user = ${me} AND lower(to_handle) = ${name} AND (kind IN ('ask', 'share') OR is_signed)
      UNION ALL SELECT from_user, created_at FROM payments
        WHERE to_user = ${me} AND lower(from_handle) = ${name} AND (kind IN ('ask', 'share') OR seen = 'paid' OR outcome = 'paid')
    ) met WHERE person <> ${person} AND created_at > ${since} ORDER BY person`;
  return { others: met.map((one) => [name, one.person]), asked: false };
}
async function resolve(app: App, who: Who, handle: string): Promise<{ userId: string; handle: string; self: boolean } | null> {
  try {
    const answer = await app.directory.resolve(who, handle);
    return answer.found ? { ...answer, userId: answer.userId.toLowerCase() } : null;
  } catch (err) {
    if (err instanceof Refused && err.code === 'TOO_MANY_REQUESTS')
      throw new Refusal('personal_pay.lookups_used_up', 'That was a lot of names. Try again in a minute.');
    app.log.warn({ err }, 'a name could not be looked up');
    throw new Refusal('personal_pay.names_unavailable', 'We can’t look people up right now. Try again in a moment.');
  }
}

/** Somebody who can be paid, or the reason why not. `saw`: what the person was shown about a name that means something else now. */
export async function payee(
  app: App,
  who: Who,
  { typed, saw }: { typed: string; saw?: string | undefined },
): Promise<Row & { wallet: Address }> {
  const { row, changed } = await somebody(app, who, typed);
  if (changed !== null && changed.sawChange !== saw) throw nameChanged(changed, row.handle);
  return row;
}
/** Somebody who can be asked, or the reason why not. The one they know under a new name is still the same. Somebody else is never written to unseen. */
export async function askee(
  app: App,
  who: Who,
  { typed, saw }: { typed: string; saw?: string | undefined },
): Promise<Row & { wallet: Address }> {
  const { row, changed, asked } = await somebody(app, who, typed);
  if (changed?.what === 'other_person' && !asked && changed.sawChange !== saw) throw nameChanged(changed, row.handle);
  return row;
}
export const nobody = (): Refusal => new Refusal('personal_pay.nobody', 'Nobody here has this name.');
export async function somebody(app: App, who: Who, typed: string) {
  const found = await lookUp(app, who, typed);
  if (!found) throw nobody();
  const { row, lookup, asked } = found;
  if (lookup.person.me) throw new Refusal('personal_pay.yourself', 'This is you.');
  if (row.wallet === null)
    throw new Refusal('personal_pay.they_have_no_wallet', 'They haven’t opened their wallet here yet. Send them a link instead.');
  return { row: { ...row, wallet: row.wallet }, changed: lookup.changed, asked };
}
export const notYours = () =>
  new Refusal('personal_pay.not_your_wallet', 'This wallet isn’t connected to your account here. Nothing was sent.');
/** `from`: a wallet they brought. They have to have shown that it is theirs, and it still takes its own signature to pay. Left out: the one we made. */
export async function payerOf(app: App, who: Who, from: string | undefined): Promise<Row & { wallet: Address }> {
  if (from === undefined) return walletOf(app, who);
  const [me, wallet] = [await app.people.me(who), lowerHex(from)];
  if (wallet === me.wallet) return { ...me, wallet };
  const theirs = await app.directory.connected(who).catch((err: unknown) => {
    app.log.warn({ err }, 'which wallets somebody connected could not be asked');
    throw new Refusal(
      'personal_pay.names_unavailable',
      'We can’t look up your wallets right now. Nothing was sent. Try again in a moment.',
    );
  });
  if (!theirs.includes(wallet)) throw notYours();
  return { ...me, wallet };
}
export async function walletOf(app: App, who: Who): Promise<Row & { wallet: Address }> {
  const me = await app.people.me(who);
  if (me.wallet === null) throw new Refusal('personal_pay.no_wallet', 'Make your wallet first.');
  return { ...me, wallet: me.wallet };
}
/** From now on this payer knows this person under the name they typed. */
export const remember = (tx: Db, payer: string, { name, person }: { name: string; person: string }) => tx`
  INSERT INTO known_names (payer, name, person) VALUES (${payer}, ${bareName(name).toLowerCase()}, ${person})
  ON CONFLICT (payer, name) DO UPDATE SET person = excluded.person, paid_at = now()`;
