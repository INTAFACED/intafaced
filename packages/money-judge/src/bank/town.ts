import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isRecord } from '@intafaced/contracts/guards';
import { freePort } from '@intafaced/feature-test-kit';
import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import { Station } from '../power.js';
import { identity, ledger, network, TOKEN, type Identity, type PretendLedger, type PretendNetwork } from './around.js';
import { asPerson } from './signer.testkit.js';
import { Exchange } from './exchange.js';
import type { Somebody } from './people.js';
import { StandIn } from './stand-in.js';
import { Wallets, type WalletsOptions } from './wallets.js';
import { asBank, asService, asShop, at, door, keys, parsed, yes, type Door, type Keys, type Said } from './wires.js';

export interface TownOptions {
  /** A checkout with the bank already built: the one that is judged, with its own issuer and its own loop. */
  readonly root: string;
  readonly program: string;
  readonly database: string;
  /** Where nats-server listens. */
  readonly nats: string;
  readonly name: string;
  /** Of this day alone. */
  readonly folder: string;
  /** Also with their wallets: svc-money, built, and an empty database of its own. */
  readonly money?: WalletsOptions | undefined;
}
const NOTICE = z.object({
  id: z.string(),
  is: z.enum(['ask', 'advice', 'cleared', 'released', 'refund', 'dispute', 'won', 'lost']),
  card: z.string(),
  minor: z.string(),
  ask: z.string().nullish(),
  approved: z.boolean().optional(),
  last: z.boolean().optional(),
  shop: z.object({ name: z.string() }).optional(),
});
export type Notice = Readonly<z.infer<typeof NOTICE>>;
/** As a shop sends it: with its currency, and where it is. */
export type ShopNotice = Notice & {
  readonly currency: 'USD';
  readonly shop?: { readonly name: string; readonly category: string; readonly country: string; readonly online: boolean };
};
/** What happens to one notice between the issuer and the bank. */
export type Post = 'goes' | 'is lost' | 'its answer is lost' | 'comes twice';
export interface Listens {
  readonly people: readonly Somebody[];
  /** How this notice travels. */
  post(notice: Notice): Post;
  /** The bank is asked now. The answer comes to `said`: null where nobody knows what it did. */
  sent(notice: Notice): (said: Said | null) => void;
  /** Whether the answer to something that the bank asks the issuer gets back to it. */
  isHeard(): boolean;
  /** The same of what the bank asks about somebody's day. */
  isDayHeard(): boolean;
}
/** What an app sends, and whether it only looks something up. */
export type Asks = Readonly<Record<string, unknown>> & { readonly reads?: boolean };
export interface Answer {
  readonly status: number;
  /** What it says when it says yes. */
  readonly data: unknown;
  readonly code: string | null;
}

const DELIVERY = z.object({ to: z.string(), asset: z.literal('USDC'), amount: z.string(), key: z.string() });
/** The beta's own tool that brings somebody's dollars home. */
interface HomeTool {
  bringHome(of: {
    file: string;
    user: string;
    wallet: string;
    free: bigint;
    ask: (route: string, body: Readonly<Record<string, string>>) => Promise<{ status: number; json: unknown }>;
    paid: (move: { id: string; wallet: string; amount: string; tx: string }) => Promise<void>;
  }): Promise<{ id: string; amount: string } | null>;
}
interface KeptLoop {
  remember(state: string, wallet: string, of: { user: string; usd: bigint; spending: bigint }): void;
  keepFilled(of: {
    state: string;
    bank: string | null;
    partner: () => Promise<(route: string, body: unknown) => Promise<{ status: number; json: unknown }>>;
    log: (line: string) => void;
    pause: (ms: number) => Promise<void>;
  }): Promise<void>;
}
const HTTP_MS = 20_000;

/** The real bank and the real test issuer with everything they ask around them. Each of the two is a process that can go at any moment. */
export class BankTown {
  readonly bank: Station;
  /** The book of the partner is written down by the bank itself. Older banks forget it and get it back from the beta's loop. */
  readonly lasts: boolean;
  /** What the bank's own start has not been given back yet. */
  whole = 0;
  readonly issuer: StandIn;
  /** Null: this bank knows no transfers to other banks, and no single limit for the day. */
  readonly rail: StandIn | null;
  private kept: KeptLoop | null = null;
  private mover: HomeTool | null = null;
  readonly said: string[] = [];

  private constructor(
    private readonly options: TownOptions,
    private readonly doors: {
      readonly keys: Keys;
      readonly identity: Identity;
      readonly post: Door;
      readonly issuer: Door;
      readonly rail: Door;
      readonly rest: readonly Door[];
      readonly chain: PretendNetwork;
      readonly books: PretendLedger;
      readonly exchange: Exchange;
      /** Null: Spending is all that these people have. */
      readonly wallets: Wallets | null;
      /** What the bank is told from the day on which dollars lie in people's own wallets. */
      readonly home: Readonly<Record<string, string>>;
    },
    ports: { readonly hasRail: boolean; readonly bank: number; readonly env: Readonly<Record<string, string>> },
  ) {
    this.lasts = readdirSync(join(options.root, 'crates/svc-bank/migrations')).some((name) => name.endsWith('_partner_moves.sql'));
    const here = (name: string): string => join(options.folder, name);
    const stands = (name: string, env: Readonly<Record<string, string>>): StandIn =>
      new StandIn({ name, script: join(options.root, `packages/pretend-rails/src/${name}.mjs`), env, said: this.said });
    this.issuer = stands('issuer', {
      RAIL_ISSUER: 'stand-in',
      RAIL_ISSUER_URL: 'http://127.0.0.1:0',
      RAIL_ISSUER_SECRET_FILE: here('issuer.secret'),
      TEST_CARD_BANK_URL: doors.post.url,
      TEST_ISSUER_FILE: here('issuer.sqlite'),
    });
    this.rail = !ports.hasRail
      ? null
      : stands('bank', {
          RAIL_BANK: 'stand-in',
          RAIL_BANK_URL: 'http://127.0.0.1:0',
          RAIL_BANK_SECRET_FILE: here('rail.secret'),
          TEST_BANK_FILE: here('rail.sqlite'),
        });
    this.bank = new Station({
      name: 'svc-bank',
      folder: options.root,
      command: [options.program],
      database: options.database,
      ready: '/health',
      url: `http://127.0.0.1:${ports.bank}`,
      env: ports.env,
    });
  }

  static async open(options: TownOptions, listens: Listens): Promise<BankTown> {
    const secrets = keys();
    const has = (name: string): boolean => readdirSync(join(options.root, 'crates/svc-bank/migrations')).some((one) => one.endsWith(name));
    const [bankPort, hasRail] = [await freePort(), has('_bank_bill_receipts.sql')];
    const [who, books, chain] = await Promise.all([identity(listens.people, options.money?.front), ledger(listens), network(listens)]);
    const { exchange, door: trade } = await Exchange.open(listens.people, chain, listens);
    const secret = join(options.folder, 'issuer.secret');
    writeFileSync(secret, secrets.issuer, { mode: 0o600 });
    writeFileSync(join(options.folder, 'rail.secret'), secrets.rail, { mode: 0o600 });
    writeFileSync(
      join(options.folder, 'test-chain.json'),
      JSON.stringify({ rpcUrl: chain.url, tokens: { USD: { address: TOKEN, decimals: 6 } } }),
    );
    let town: BankTown | null = null;
    // Between the issuer and the bank, in both directions: whatever they tell each other can be lost, late or come twice.
    const post = await door(async ({ path, body, request }) => {
      const notice = NOTICE.parse(parsed(body));
      const how = listens.post(notice);
      const bank = town?.bank;
      if (how === 'is lost' || !bank?.on) return null;
      const send = async (): Promise<Said | null> => {
        const told = listens.sent(notice);
        const said = await reach(`${bank.url}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'issuer-signature': String(request.headers['issuer-signature']) },
          body,
        });
        told(said);
        return said;
      };
      const all = await Promise.all(how === 'comes twice' ? [send(), send()] : [send()]);
      return how === 'its answer is lost' ? null : (all[0] ?? null);
    });
    const toIssuer = await door(async ({ path, body, request }) => {
      const said = await reach(`${town?.issuer.url}${path}`, {
        method: request.method ?? 'POST',
        headers: { 'content-type': 'application/json', 'issuer-signature': String(request.headers['issuer-signature']) },
        ...(request.method === 'GET' ? {} : { body }),
      });
      return listens.isHeard() ? said : null;
    });
    const toRail = await door(async ({ path, body, request }) => {
      const said = await reach(`${town?.rail?.url}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'bank-signature': String(request.headers['bank-signature']) },
        body,
      });
      if (said?.status !== 200) town?.said.push(`the other bank says ${said === null ? 'nothing' : said.status} at ${town.rail?.url}`);
      return listens.isHeard() ? said : null;
    });
    const wallets =
      options.money === undefined ? null : await Wallets.open(options.money, { keys: secrets, identity: who.url, files: options.folder });
    const signed = (request: IncomingMessage): Record<string, string> =>
      Object.fromEntries(
        Object.entries(request.headers)
          .filter(([name]) => name.startsWith('x-') || name === 'content-type')
          .map(([name, value]) => [name, String(value)]),
      );
    const toMoney = await door(async ({ path, body, request }) => {
      const said = (await wallets?.passes(path, { headers: signed(request), body })) ?? null;
      return listens.isDayHeard() ? said : null;
    });
    const toPay = await door(async ({ path, body, request }) => {
      const said = (await wallets?.passesSpend(path, { headers: signed(request), body })) ?? null;
      return listens.isHeard() ? said : null;
    });
    // Out of Spending to somebody's own wallet.
    const toHome = await door(async ({ body }) => {
      const hash = (await wallets?.delivers(DELIVERY.parse(parsed(body)))) ?? null;
      if (hash === null) return { status: 409, text: JSON.stringify({ error: 'payin.key_conflict' }) };
      return listens.isHeard() ? yes({ hash }) : null;
    });
    const values = parsed(readFileSync(join(options.root, 'tooling/profiles/test-owner-values/bank.json'), 'utf8'));
    const value = (name: string): Record<string, string> => ({ [name]: String(at(values, 'values', name, 'value') ?? '') });
    const env = {
      APP_ENV: 'test',
      NODE_ENV: 'test',
      SERVICE_NAME: 'svc-bank',
      HTTP_HOST: '127.0.0.1',
      LOG_LEVEL: 'error',
      OTEL_ENABLED: 'false',
      DATABASE_SSL: 'false',
      DATABASE_POOL_MAX: '4',
      TRANSFER_BATCH_SIZE: '1',
      NATS_URL: options.nats,
      NATS_STREAM_PREFIX: options.name,
      EDGE_PRINCIPAL_SECRET: secrets.edge,
      INTERNAL_SERVICE_SECRET: secrets.inside,
      INTERNAL_SERVICE_BODY_BIND: 'accept-both',
      LEDGER_URL: books.url,
      IDENTITY_URL: who.url,
      TRADE_URL: trade.url,
      BANK_ACCOUNT_CURRENCIES: 'USDT,USDC,BTC,ETH',
      BANK_SPACE_LIMIT: '5',
      BANK_SPACE_UNLOCK_WAIT_HOURS: '24',
      BANK_SHARED_POT_INVITE_MINUTES: '2',
      BANK_SHARED_POT_PEOPLE_CAP: '2',
      BANK_CARD_ISSUER: 'card-sim',
      BANK_TEST_PARTNER: 'test',
      BANK_WEEKLY_PAYDAY: 'on',
      BANK_MONTHLY_BILLS: 'on',
      BANK_TEST_PAY_IN_RPC_URL: chain.url,
      BANK_TEST_PAY_IN_CHAIN_ID: '84532',
      BANK_TEST_PAY_IN_TOKEN: TOKEN,
      ...value('BANK_CARD_SIM_PARTNER_JSON'),
      ...value('BANK_CARD_PROGRAMME_JSON'),
      ...value('BANK_CARD_CASHBACK_RATES_JSON'),
      ...value('BANK_CARD_SPEND_ASSETS'),
      RAIL_ISSUER: 'stand-in',
      RAIL_ISSUER_URL: toIssuer.url,
      RAIL_ISSUER_SECRET_FILE: secret,
      ...(wallets === null ? {} : { BANK_MONEY_URL: toMoney.url }),
      ...(wallets === null || wallets.pay === null ? {} : { BANK_WALLET_URL: toPay.url }),
      BANK_SHOP_RATE_SOURCE: 'fixed:18522',
      BANK_SHOP_RATE_OLD_SECONDS: '60',
      BANK_SHOP_RATE_APART_BP: '50',
      BANK_SHOP_RATE_JUMP_BP: '200',
      ...(!hasRail ? {} : { RAIL_BANK: 'stand-in', RAIL_BANK_URL: toRail.url, RAIL_BANK_SECRET_FILE: join(options.folder, 'rail.secret') }),
    };
    // As the beta sets them: `tooling/scripts/local-stack-services/bank.mjs`.
    const home = {
      BANK_PAYDAY_TO: 'wallet',
      BANK_DOLLARS_IN: 'wallet',
      BANK_ONRAMP_RATES: 'ramp-sim',
      ...value('BANK_ONRAMP_SIM_JSON'),
      BANK_ONRAMP_PARTNER: 'payin-sim',
      ...value('BANK_PAYIN_SIM_JSON'),
      BANK_PAYIN_SIM_PAGE_URL: `http://127.0.0.1:${bankPort}`,
      BANK_PAYIN_SIM_RETURN_URL: `http://127.0.0.1:${bankPort}/back`,
      BANK_PAYIN_SIM_DELIVER_URL: `${toHome.url}/payin-deliver`,
      BANK_DESTINATION_SANCTIONS: '*:0x000000000000000000000000000000000000dead',
    };
    const rest = [trade, toMoney, toPay, toHome];
    town = new BankTown(
      options,
      { keys: secrets, identity: who, post, issuer: toIssuer, rail: toRail, rest, books, chain, exchange, wallets, home },
      { hasRail, bank: bankPort, env },
    );
    return town;
  }
  get identity(): Identity {
    return this.doors.identity;
  }

  get chain(): PretendNetwork {
    return this.doors.chain;
  }
  /** Where our own part of what people pay is booked. */
  get books(): PretendLedger {
    return this.doors.books;
  }
  get exchange(): Exchange {
    return this.doors.exchange;
  }
  get wallets(): Wallets | null {
    return this.doors.wallets;
  }

  // ---- the issuer, and the bank on the other side of a transfer
  get issues(): boolean {
    return this.issuer.on;
  }
  /** What a shop tells the issuer. Null: no answer. */
  shop(notice: ShopNotice): Promise<Said | null> {
    if (!this.issuer.on) return Promise.resolve(null);
    const body = JSON.stringify(notice);
    return reach(`${this.issuer.url}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...asShop(this.doors.keys, body) },
      body,
    });
  }

  /** What the bank on the other side has in its own book: every transfer it was ever given. Null: no answer. */
  async statement(): Promise<readonly Readonly<Record<string, unknown>>[] | null> {
    if (this.rail === null || !this.rail.on) return null;
    const body = JSON.stringify({ op: 'statement' });
    const said = await reach(`${this.rail.url}/bank`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...asBank(this.doors.keys, body) },
      body,
    });
    const rows = said?.status === 200 ? at(parsed(String(at(parsed(said.text), 'body'))), 'transfers') : null;
    return Array.isArray(rows) ? rows.filter(isRecord) : null;
  }

  // ---- the bank
  /** What somebody's app asks. Null: no answer. */
  async app(user: string, path: string, { reads = false, ...input }: Asks): Promise<Answer | null> {
    if (!this.bank.on) return null;
    const said = await reach(
      `${this.bank.url}/trpc/${path}${reads ? `?input=${encodeURIComponent(JSON.stringify(input))}` : ''}`,
      reads
        ? { method: 'GET', headers: asPerson(this.doors.keys, user) }
        : {
            method: 'POST',
            headers: { ...asPerson(this.doors.keys, user), 'content-type': 'application/json' },
            body: JSON.stringify(input),
          },
    );
    if (said === null) return null;
    const json = parsed(said.text);
    const code = at(json, 'error', 'data', 'cause', 'code') ?? at(json, 'error', 'data', 'code') ?? at(json, 'error', 'message');
    return { status: said.status, data: at(json, 'result', 'data'), code: typeof code === 'string' ? code : null };
  }
  /** What lies at the partner, as the partner tells it. Null: no answer. */
  async partner(path: '/accounts' | '/moves', owner: string): Promise<readonly Readonly<Record<string, unknown>>[] | null> {
    if (!this.bank.on) return null;
    const body = JSON.stringify({ account: { venueId: 'test-partner-bank', owner, subAccount: null } });
    const said = await reach(`${this.bank.url}/test-partner${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...asService(this.doors.keys, 'svc-ops', body) },
      body,
    });
    const rows = said?.status === 200 ? at(parsed(said.text), 'value') : null;
    return Array.isArray(rows) ? rows.filter(isRecord) : null;
  }
  private readonly tool = async (route: string, what: unknown): Promise<{ status: number; json: unknown }> => {
    const body = JSON.stringify(what);
    const said = await reach(`${this.bank.url}/test-partner${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...asService(this.doors.keys, 'svc-ops', body) },
      body,
    });
    if (said === null) throw new Error('the bank gave no answer');
    return { status: said.status, json: parsed(said.text) };
  };
  private async loop(): Promise<KeptLoop> {
    // What is imported at run time has no type: this one is written down where the beta uses it.
    const loop: KeptLoop = this.kept ?? (await import(pathToFileURL(join(this.options.root, 'tooling/beta/active-account-kept.mjs')).href));
    this.kept = loop;
    return loop;
  }
  /** From its next start on dollars lie in people's own wallets. */
  livesAtHome(): void {
    this.bank.sets(this.doors.home);
  }
  /**
   * What lies free in somebody's Spending goes to their own wallet, by the beta's own tool. `asks`: how its question to the bank travels. Throws where
   * nobody answered, and then it is asked again under the same name.
   */
  async bringsHome(
    who: Somebody,
    free: bigint,
    asks: (
      body: Readonly<Record<string, string>>,
      ask: () => Promise<{ status: number; json: unknown }>,
    ) => Promise<{ status: number; json: unknown }>,
  ): Promise<void> {
    const mover: HomeTool = this.mover ?? (await import(pathToFileURL(join(this.options.root, 'tooling/beta/beta-home.mjs')).href));
    this.mover = mover;
    await mover.bringHome({
      file: join(this.options.folder, 'home.json'),
      user: who.id,
      wallet: who.wallet,
      free: free * 10_000n,
      ask: (route, body) => asks(body, () => this.tool(route, body)),
      paid: ({ id, wallet, tx }) => {
        const made = this.wallets?.deliveries.get(`bank.transfer.own-move:${id}:1`);
        if (made === undefined || made.tx !== tx || made.to !== wallet)
          throw new Error(`the move ${id} isn’t on the network as the bank says`);
        return Promise.resolve();
      },
    });
  }
  /** One of the bank's own rounds, now. Null: no answer. */
  job(path: string, what: unknown): Promise<Said | null> {
    const body = JSON.stringify(what);
    const headers = { 'content-type': 'application/json', ...asService(this.doors.keys, 'svc-ops', body) };
    return this.bank.on ? reach(`${this.bank.url}${path}`, { method: 'POST', headers, body }) : Promise.resolve(null);
  }
  /** Somebody whose account the beta's own loop looks after. */
  async remembers(user: string, wallet: string, spending: bigint): Promise<void> {
    (await this.loop()).remember(this.options.folder, wallet, { user, usd: 0n, spending });
  }
  /** The beta's own loop looks once: it writes down what everybody has, and gives a bank that has just started what lay there. */
  async keeps(): Promise<string | null> {
    if (!this.bank.on) return 'the bank is off';
    const start = this.bank.starts;
    try {
      await (
        await this.loop()
      ).keepFilled({
        state: this.options.folder,
        bank: `start ${start}`,
        partner: async () => this.tool,
        log: (line) => void this.said.push(`loop: ${line}`),
        pause: (ms) => new Promise((done) => setTimeout(done, Math.min(ms, 600))),
      });
      const kept = parsed(readFileSync(join(this.options.folder, 'active-account-kept.json'), 'utf8'));
      const isBack = isRecord(kept) && Object.values(kept).every((one) => at(one, 'bank') === `start ${start}`);
      if (isBack && this.bank.on && this.bank.starts === start) this.whole = start;
      return isBack ? null : 'not everybody has got back what lay there';
    } catch (err) {
      this.said.push(`loop: ${String(err)}`);
      return err instanceof Error ? err.message : String(err);
    }
  }
  /** What people have is there since this start. */
  get isWhole(): boolean {
    return this.bank.on && this.whole === this.bank.starts;
  }

  async close(): Promise<void> {
    this.issuer.kill();
    this.rail?.kill();
    await this.bank.stop();
    await this.wallets?.close();
    const { identity: who, post, issuer, rail, chain, books, rest } = this.doors;
    await Promise.all([who, post, issuer, rail, chain, books, ...rest].map((one) => one.close()));
  }
}
/** Null: nobody answered in time, or the line broke. */
async function reach(url: string, init: RequestInit): Promise<Said | null> {
  try {
    const said = await fetch(url, { ...init, signal: AbortSignal.timeout(HTTP_MS) });
    return { status: said.status, text: await said.text() };
  } catch {
    return null;
  }
}
/** Everything that has to lie in that checkout. */
export const isBuilt = (root: string, program: string): boolean =>
  existsSync(program) && existsSync(join(root, 'packages/pretend-rails/src/issuer.mjs'));
