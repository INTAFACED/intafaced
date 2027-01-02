import type { IncomingHttpHeaders } from 'node:http';
import { EDGE_PRINCIPAL_HEADER, EDGE_SIGNATURE_HEADER } from '@intafaced/contracts/edge';
import { IDENTITY_ME } from '@intafaced/contracts/identity-handles';
import { PROTOCOL_EMBEDDED_WALLET_STATUS } from '@intafaced/contracts/protocol-wallet-procedures';
import { fieldOf, lowerHex, person, Refusal, signedInReader, type Pause } from '@intafaced/feature-kit';
import { BUYER_KEY_HEADER, buyerKeySchema } from '@intafaced/get-paid-contract';
import type { Address } from 'viem';
import type { z } from 'zod';
import type { App } from './app.js';
import { keyHash } from './ids.js';

/** Whoever is signed in, with what the front door said about them. It lasts a minute, and only for asking who they are. */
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
    const { id } = person(signedIn, 'get_paid', headers);
    const said = Object.fromEntries(
      [EDGE_PRINCIPAL_HEADER, EDGE_SIGNATURE_HEADER, REGION_HEADER].flatMap((name) => {
        const value = one(headers[name]);
        return value === '' ? [] : [[name, value]];
      }),
    );
    return { id, said };
  };
}

/** Asked in the name of whoever is signed in, so nobody learns here what they couldn't ask for themselves. */
export class Directory {
  constructor(private readonly at: { readonly identityUrl: string; readonly protocolUrl: string }) {}
  private async ask<T>(base: string, record: { readonly path: string; readonly output: z.ZodType<T> }, who: Who): Promise<T> {
    const answer = await fetch(`${base.replace(/\/$/, '')}/trpc/${record.path}`, { headers: who.said, signal: AbortSignal.timeout(5_000) });
    const body: unknown = await answer.json();
    if (!answer.ok) throw new Error(`who somebody is was refused with ${answer.status}`);
    return record.output.parse(fieldOf(fieldOf(body, 'result'), 'data'));
  }
  async me(who: Who): Promise<{ handle: string; wallet: Address | null }> {
    const [me, status] = await Promise.all([
      this.ask(this.at.identityUrl, IDENTITY_ME, who),
      this.ask(this.at.protocolUrl, PROTOCOL_EMBEDDED_WALLET_STATUS, who),
    ]);
    return { handle: me.handle, wallet: status.wallet === null ? null : lowerHex(status.wallet.address) };
  }
}

export interface Row {
  readonly user_id: string;
  readonly handle: string | null;
  readonly wallet: Address | null;
  /** A wallet of their own that they chose to be paid into (`paid-into.ts`). Null: into `wallet`. */
  readonly paid_into: Address | null;
}
const FRESH_MS = 20_000;
/** What we know of whoever is signed in, asked again now and then. When nobody answers, what we knew stays: who they are is certain already. */
export class People {
  private readonly at = new Map<string, number>();
  constructor(private readonly app: Pick<App, 'sql' | 'directory' | 'log'>) {}
  /** Somebody made up, whom nobody has to be asked about. */
  async stand({ user_id, handle, wallet }: Omit<Row, 'paid_into'>): Promise<void> {
    await this.app
      .sql`INSERT INTO people (user_id, handle, wallet) VALUES (${user_id}, ${handle}, ${wallet}) ON CONFLICT (user_id) DO NOTHING`;
    this.at.set(user_id, Infinity);
  }
  /** `now`: nothing but what is true at this moment will do. */
  async me(who: Who, now = false): Promise<Row> {
    const { app, at } = this;
    const [known] = await app.sql<Row[]>`SELECT user_id, handle, wallet, paid_into FROM people WHERE user_id = ${who.id}`;
    // Somebody made up is never asked about.
    if (known?.wallet && (at.get(who.id) === Infinity || !now) && Date.now() - (at.get(who.id) ?? 0) < FRESH_MS) return known;
    try {
      const { handle, wallet } = await app.directory.me(who);
      const [row] = await app.sql<Row[]>`
        INSERT INTO people (user_id, handle, wallet) VALUES (${who.id}, ${handle}, ${wallet})
        ON CONFLICT (user_id) DO UPDATE SET handle = excluded.handle, wallet = coalesce(excluded.wallet, people.wallet), seen_at = now()
        RETURNING user_id, handle, wallet, paid_into`;
      if (at.size > 10_000) at.clear();
      at.set(who.id, Date.now());
      // A wallet that they had before is good enough to show, and never to be paid into.
      if (row) return now ? { ...row, wallet } : row;
    } catch (err) {
      app.log.warn({ err }, 'who somebody is could not be asked');
    }
    if (known && !now) return known;
    throw new Refusal('get_paid.names_unavailable', 'We can’t look you up right now. Try again in a moment.');
  }
}
export async function walletOf(app: App, who: Who, now = false): Promise<Row & { wallet: Address }> {
  const me = await app.people.me(who, now);
  if (me.wallet === null) throw new Refusal('get_paid.no_wallet', 'Make your wallet first.');
  return { ...me, wallet: me.wallet };
}

/** Whose a purchase is. `of` is stored with it, and nothing else opens it. */
export interface Buyer {
  readonly of: string;
  readonly userId: string | null;
}
export const buyerOf = (who: Who): Buyer => ({ of: `user:${who.id}`, userId: who.id });
export function strangerOf(headers: IncomingHttpHeaders): Buyer {
  const key = buyerKeySchema.safeParse(one(headers[BUYER_KEY_HEADER]));
  if (!key.success) throw new Refusal('get_paid.key_missing', 'This purchase opens only in the browser it was made in.');
  return { of: keyHash(key.data), userId: null };
}

const unseen = () =>
  new Refusal(
    'get_paid.account_unseen',
    'We can’t check your account right now. Try again in a moment. However often you press, it goes out only once.',
  );
/** The accounts that this wallet belongs to, of whoever pays without having signed in. None: whoever holds it has none here. */
export const ownersOf = ({ wallets }: Pick<App, 'wallets'>, wallet: Address): Promise<readonly string[]> =>
  wallets.ownersOf(wallet).catch(() => {
    throw unseen();
  });
/**
 * With real money everybody sends it themselves, out of a wallet of their own, and nobody has to have an account or leave the page for it. Also where that
 * wallet is connected to an account here: no other part of the app pays from it, so no other part has to be asked. One that the app made does, and nobody
 * counts that with real money yet. Who is asked about a freeze comes back.
 */
export async function paysItself({ wallets }: Pick<App, 'wallets'>, wallet: Address): Promise<readonly string[]> {
  const { owners, made } = await wallets.whose(wallet).catch(() => {
    throw unseen();
  });
  if (made) throw madeWallet();
  return owners;
}
export const madeWallet = () =>
  new Refusal(
    'get_paid.made_wallet',
    'The wallet that INTAFACED made for you can’t pay a link with real money yet. Open this link where you have a wallet of your own, such as MetaMask, and pay from that one. Nothing was sent.',
  );
/**
 * What the wallet of an account pays for stands in that account, however it was signed: its owner sees it there, can stop it, and it counts among
 * everything else that leaves the wallet.
 */
export async function inTheirAccount({ sql, promises }: Pick<App, 'sql' | 'promises'>, wallet: Address, [owner]: readonly string[]) {
  if (owner === undefined) return;
  const theirs = await sql<{ id: string }[]>`
    UPDATE members m SET user_id = ${owner} WHERE m.wallet = ${wallet} AND m.user_id IS NULL
      AND EXISTS (SELECT 1 FROM payments p WHERE p.member_id = m.id AND p.kind = 'pay' AND p.signature IS NOT NULL) RETURNING id`;
  if (theirs.length === 0) return;
  await sql`
    UPDATE payments SET by_user = ${owner} WHERE member_id IN ${sql(theirs.map((m) => m.id))} AND kind = 'pay' AND by_user IS NULL
      AND signature IS NOT NULL AND outcome IS NULL`;
  promises?.tellSoon();
}
/** Payments are stopped for everybody, or nobody can say that they aren't. Whatever is signed waits, and goes or runs out. */
export async function notStopped({ stop }: Pick<App, 'stop'>): Promise<void> {
  if (await stop.stopped()) throw new Refusal('get_paid.stopped', 'Payments are paused for everybody right now. Nothing was sent.');
}
/** Whoever froze everything of theirs signs nothing new away, so nothing of it goes by itself once they have thawed it. */
export async function notFrozen({ freeze, stop }: Pick<App, 'freeze' | 'stop'>, accounts: readonly string[]): Promise<void> {
  const pauses = await Promise.all(accounts.map((id) => freeze.paused(id))).catch(() => {
    throw unseen();
  });
  if (pauses.some(({ now }) => now)) throw new Refusal('get_paid.frozen', 'Your account is frozen, so nothing was sent.');
  await notStopped({ stop });
}
/** What fell due in a freeze, or before one ended, never goes by itself afterwards: whoever got in may have signed it. */
export const isOverdue = ({ now, changedAt }: Pause, due: Date): boolean => now || (changedAt !== null && changedAt >= due);
