import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, request, type Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { ProcedureRecord } from '@intafaced/contracts/procedure';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { lowerHex } from '@intafaced/feature-kit';
import {
  freePort,
  pretendFrontDoor,
  type PretendFrontDoor,
  startPostgres,
  until as untilThen,
  type LocalPostgres,
  type Patience,
} from '@intafaced/feature-test-kit';
import { toAmount as amountOf, toUnits } from '@intafaced/money-contract';
import * as call from '@intafaced/savings-contract';
import type { Fill, Overview, SignPart, ToSign } from '@intafaced/savings-contract';
import { PRACTICE_POOL_ABI } from '@intafaced/savings-pool';
import postgres from 'postgres';
import { encodeFunctionData, parseAbi, toHex, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { z } from 'zod';
import { transact, type MoveRow, type PersonRow } from '../../src/db.js';
import { readSettings } from '../../src/env.js';
import { fill } from '../../src/fills.js';
import { pictureOf } from '../../src/holding.js';
import { level, write } from '../../src/moves.js';
import type { StopPoint } from '../../src/sender.js';
import { build, type Running } from '../../src/server.js';
import { overviewOf } from '../../src/views.js';
import { startChain, USD, type Chain } from './chain.js';
import { PretendIdentity } from './identity.js';
import { Money } from './money.js';

const HERE = fileURLToPath(new URL('../..', import.meta.url));
export const usd = (dollars: number): bigint => BigInt(Math.round(dollars * 100)) * 10_000n;
/** From the text of an answer to whole millionths, below zero too. */
export const units = (amount: string): bigint => (amount.startsWith('-') ? -toUnits(amount.slice(1)) : toUnits(amount));
/** It ends a test that waits for something that never comes. */
export const until = <T>(what: string, read: () => T | Promise<T>, how: Patience & { readonly good: (value: T) => boolean }): Promise<T> =>
  untilThen<T>(what, read, { seconds: 45, ...how });

export interface Human {
  readonly key: string;
  readonly id: string;
  readonly wallet: PrivateKeyAccount;
}
const PAY = parseAbi([
  'function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)',
]);
/** One payment: its number at the dollars, and until when it can be fetched. */
export interface Order {
  readonly nonce: Hex;
  readonly diesAt: bigint;
}
export const SHOP: Address = `0x${'5e'.repeat(20)}`;

/** As the beta gives a room its database: one schema, few connections, and no right to anything else. */
async function itsOwn(url: string, services: number): Promise<string> {
  const sql = postgres(url, { max: 1, onnotice: () => undefined });
  await sql.unsafe(`CREATE ROLE svc_savings LOGIN PASSWORD 'test' CONNECTION LIMIT ${5 * services}`);
  await sql`CREATE SCHEMA savings AUTHORIZATION svc_savings`;
  await sql.end();
  return Object.assign(new URL(url), { username: 'svc_savings', password: 'test' }).href;
}

/** A real Postgres, a real chain, the real service and the real svc-money, and a stand-in for the one who knows whose wallet is whose. */
export class World {
  readonly humans = new Map<string, Human & { hasWallet: boolean }>();
  running: Running | null = null;
  private count = 0;
  private readonly lines: Server[] = [];
  private constructor(
    readonly chain: Chain,
    private readonly postgres: LocalPostgres,
    private readonly wallets: Server,
    readonly money: Money,
    readonly identity: PretendIdentity,
    readonly door: PretendFrontDoor,
    readonly env: Record<string, string>,
  ) {}

  /** `services`: how many of ours run at once. The beta's limit is for one. Two that share it are refused now and then, and then see nothing. */
  static async create(more: Record<string, string> = {}, services = 1): Promise<World> {
    const [chain, server, port, walletsPort] = await Promise.all([startChain(), startPostgres('savings'), freePort(), freePort()]);
    const [database, moneyDatabase] = [await itsOwn(await server.database('savings_test'), services), await server.database('money_test')];
    const done = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
      cwd: HERE,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: database },
    });
    if (done.status !== 0) throw new Error(`the tables could not be made:\n${done.stdout}${done.stderr}`);
    const door = pretendFrontDoor();
    const money = await Money.on(moneyDatabase, { url: chain.url, token: USD }, door);
    const identity = await new PretendIdentity(money.secret).start();
    const wallets = createServer();
    const world = new World(chain, server, wallets, money, identity, door, {
      APP_ENV: 'test',
      NODE_ENV: 'test',
      LOG_LEVEL: process.env.SAVINGS_TEST_LOG ?? 'fatal',
      HTTP_PORT: String(port),
      DATABASE_URL: database,
      DATABASE_POOL_MAX: '3',
      SAVINGS_RPC_URL: chain.url,
      SAVINGS_TOKEN: USD,
      SAVINGS_PRACTICE: 'on',
      SAVINGS_POLL_MS: '40',
      SAVINGS_RETRY_SECONDS: '1',
      SAVINGS_SETTLE_SECONDS: '1',
      PROTOCOL_URL: `http://127.0.0.1:${walletsPort}`,
      ...money.settings,
      ...identity.settings,
      ...door.settings,
      ...more,
    });
    world.answerForWallets();
    await new Promise<void>((ready) => wallets.listen(walletsPort, '127.0.0.1', ready));
    return world;
  }
  /** svc-protocol, as far as this service asks it. */
  private answerForWallets(): void {
    const { settings } = this.door;
    const read = createEdgeContext({
      edgePublicKey: settings.EDGE_PRINCIPAL_PUBLIC_KEY,
      principalLimits: {
        maxLifetimeSeconds: Number(settings.EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS),
        clockSkewSeconds: Number(settings.EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS),
      },
      serviceName: 'svc-test',
    });
    this.wallets.on('request', (req, res) => {
      const me = this.humans.get(read({ headers: req.headers }).principal?.userId ?? '');
      const say = (status: number, body: unknown) =>
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (me === undefined) return void say(401, { error: { data: { code: 'UNAUTHORIZED' } } });
      return void say(200, {
        result: { data: { ...WALLET_STATUS, wallet: me.hasWallet ? { ...WALLET, address: me.wallet.address } : null } },
      });
    });
  }

  get url(): string {
    return `http://127.0.0.1:${this.env.HTTP_PORT}`;
  }
  private async serve(port: string): Promise<Running> {
    const old = { ...process.env };
    Object.assign(process.env, this.env, { HTTP_PORT: port });
    const running = await build(readSettings());
    process.env = old;
    await running.server.listen({ host: '127.0.0.1', port: Number(port) });
    running.watch.start();
    await this.ready(`http://127.0.0.1:${port}`);
    return running;
  }
  ready = (url = this.url) =>
    until(
      'the service to be ready',
      () =>
        fetch(`${url}/ready`, { signal: AbortSignal.timeout(5_000) }).then(
          (r) => r.status,
          () => 0,
        ),
      { good: (status) => status === 200, seconds: 90 },
    );
  async start(): Promise<void> {
    this.running = await this.serve(this.env.HTTP_PORT ?? '');
  }
  /** It ends in good order, and everything else stays. */
  async pause(): Promise<void> {
    await this.running?.close();
    this.running = null;
  }
  /** The same service in a process of its own, which a power cut ends the first time it gets to this point. `gone` says when. */
  async untilPowerCut(point: StopPoint): Promise<{ gone: Promise<unknown>; end: () => void }> {
    const child = spawn(process.execPath, ['--import', 'tsx', 'test/support/killed-at.ts', point], {
      cwd: HERE,
      env: { ...process.env, ...this.env },
      stdio: 'ignore',
    });
    const gone = new Promise((ready) => child.once('exit', (_code, signal) => ready(signal)));
    process.once('exit', () => child.kill('SIGKILL'));
    // It may be gone before anybody could ask it.
    await Promise.race([this.ready(), gone]);
    return { gone, end: () => void child.kill('SIGKILL') };
  }
  async another(): Promise<{ running: Running; url: string }> {
    const port = String(await freePort());
    return { running: await this.serve(port), url: `http://127.0.0.1:${port}` };
  }
  async stop(): Promise<void> {
    await this.running?.close();
    for (const server of [this.wallets, ...this.lines]) {
      server.close();
      server.closeAllConnections();
    }
    this.identity.stop();
    await this.money.kill();
    this.chain.stop();
    await this.postgres.stop();
  }

  async person({ dollars = 0, wallet = true } = {}): Promise<Human> {
    const key = `person-${++this.count}`;
    const human = { key, id: this.door.account(key), wallet: privateKeyToAccount(generatePrivateKey()) };
    this.humans.set(human.id, { ...human, hasWallet: wallet });
    if (dollars > 0) await this.chain.mint(human.wallet.address, usd(dollars));
    return human;
  }

  /** One call as this person, straight to the service, in the front door's name. */
  async ask(
    who: Human | null,
    record: ProcedureRecord,
    { at = {}, body, by = this.url }: { at?: Record<string, string>; body?: unknown; by?: string } = {},
  ) {
    if (record.transport !== 'http') throw new Error('not an http call');
    const path = record.path.replace(/:(\w+)/g, (_, name: string) => at[name] ?? '');
    const answer = await fetch(`${by}${path}`, {
      method: record.method,
      signal: AbortSignal.timeout(60_000),
      headers: {
        ...(who === null ? {} : this.door.says(who.key)),
        ...(record.method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      ...(record.method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
    });
    const json: unknown = await answer.json();
    return { status: answer.status, json };
  }
  async ok<T>(
    who: Human,
    record: ProcedureRecord & { readonly output: z.ZodType<T> },
    more: { at?: Record<string, string>; body?: unknown; by?: string } = {},
  ): Promise<T> {
    const { status, json } = await this.ask(who, record, more);
    if (status !== 200) throw new Error(`${record.name} answered ${status}: ${JSON.stringify(json)}`);
    return record.output.parse(json);
  }
  /** The name of the no. */
  async no(who: Human | null, record: ProcedureRecord, more: Parameters<World['ask']>[2] = {}): Promise<string> {
    const { status, json } = await this.ask(who, record, more);
    const code = typeof json === 'object' && json !== null && 'code' in json ? String(json.code) : JSON.stringify(json);
    return `${status} ${code}`;
  }
  /** Asks as `ask` does, by a line that is cut once the service has answered: whoever asked never hears it. */
  async losingAnswers(): Promise<string> {
    const line = createServer((req, res) => {
      const on = request(`${this.url}${req.url}`, { method: req.method, headers: req.headers }, (answer) => {
        answer.resume().once('end', () => res.destroy());
      });
      // The service may be away in that moment. Then nobody answers either.
      on.once('error', () => res.destroy());
      req.pipe(on);
    });
    this.lines.push(line);
    const port = await freePort();
    await new Promise<void>((ready) => line.listen(port, '127.0.0.1', ready));
    return `http://127.0.0.1:${port}`;
  }

  // ---------------------------------------------------------------- what people do

  see = (who: Human): Promise<Overview> => this.ok(who, call.SAVINGS_READ);
  has = (who: Human): Promise<bigint> => this.chain.has(who.wallet.address);
  async signed(who: Human, all: readonly ToSign[]): Promise<{ part: SignPart; signature: Hex }[]> {
    return Promise.all(
      all.map(async ({ part, typedData }) => {
        const { EIP712Domain: _, ...types } = typedData.types;
        const { domain, primaryType, message } = typedData;
        const at = { ...domain, verifyingContract: lowerHex(domain.verifyingContract) };
        return { part, signature: await who.wallet.signTypedData({ domain: at, types, primaryType, message }) };
      }),
    );
  }
  /** As it is for whoever switched it on before our newest contract: their plan and their permits are for this one. Null: our first one. */
  async onAnOlder(who: Human, savings: Address | null, how: { keep: string }): Promise<void> {
    if (this.running === null) throw new Error('nothing runs');
    const { sql } = this.running.app;
    await this.look(who, 'the network to be seen', (seen) => seen.asOf !== null && seen.savings !== null);
    const body = { id: randomUUID(), ...how };
    await this.ok(who, call.SAVINGS_WORDS, { body });
    await sql`UPDATE plans SET savings = ${savings} WHERE id = ${body.id}`;
    const { toSign } = await this.ok(who, call.SAVINGS_WORDS, { body });
    const by = new Map((await this.signed(who, toSign)).map((one) => [one.part, one.signature]));
    await sql`UPDATE plans SET signature = ${by.get('plan') ?? ''}, signed_at = now(), for_dollars = ${by.get('dollars') ?? ''}, for_shares = ${by.get('shares') ?? ''}
      WHERE id = ${body.id}`;
    await this.look(who, 'savings to be on', (seen) => seen.state === 'on');
  }
  /** Reads what there is to sign, signs it with the wallet, and waits until it is on. */
  async switchOn(who: Human, how: { keep: string; most?: string }): Promise<void> {
    await this.look(who, 'the network to be seen', (seen) => seen.asOf !== null && seen.savings !== null);
    const { id, toSign } = await this.ok(who, call.SAVINGS_WORDS, { body: { id: randomUUID(), ...how } });
    await this.ok(who, call.SAVINGS_SIGN, { at: { id }, body: { signatures: await this.signed(who, toSign) } });
    await this.look(who, 'savings to be on', (seen) => seen.state === 'on');
  }
  look = (who: Human, what: string, good: (seen: Overview) => boolean, seconds = 45): Promise<Overview> =>
    until(what, () => this.see(who), { good, seconds });
  /** Until something is in savings and nothing is on its way. */
  settled = (who: Human, worth: (inside: bigint) => boolean = (inside) => inside > 0n): Promise<Overview> =>
    this.look(
      who,
      'it to settle',
      (seen) => seen.savings !== null && worth(units(seen.savings.worth)) && !seen.moves.some((m) => m.state === 'sending'),
    );
  /** Somebody whose savings are on, with everything above `keep` in them. */
  async saver(dollars: number, keep = '200'): Promise<Human> {
    const who = await this.person({ dollars });
    await this.switchOn(who, { keep });
    await this.settled(who);
    return who;
  }
  /** How often our contract moved their money, on the network itself. */
  async runs(who: Human, way: 'in' | 'out'): Promise<number> {
    if (this.running === null) throw new Error('nothing runs');
    const { network } = this.running.app;
    const logs = await network.happened([], { fromBlock: 0n, toBlock: (await network.head()).newest.number });
    return logs.filter((one) => one.kind === 'run' && one.way === way && one.wallet === lowerHex(who.wallet.address)).length;
  }
  /** Asks for money to pay with in the moment between the decision that some goes into savings and the promise that it does. */
  async fillAsItGoesIn(who: Human, { into, need }: { into: bigint; need: string }): Promise<Fill> {
    if (this.running === null) throw new Error('nothing runs');
    const { app } = this.running;
    const [row] = await app.sql<PersonRow[]>`SELECT * FROM people WHERE user_id = ${who.id}`;
    const picture = row && (await pictureOf(app, row));
    if (!picture) throw new Error('nobody is there');
    const id = randomUUID();
    await write(app, app.sql, { picture, move: { way: 'in', because: 'level', units: into } });
    await fill(app, { id: who.id, said: {} }, { id, need });
    return this.fill(who, need, { id });
  }
  /** A move into savings that the network's clock overtakes before it is sent, so the network refuses it. */
  async goesInTooLate(who: Human, into: bigint): Promise<void> {
    if (this.running === null) throw new Error('nothing runs');
    const { app } = this.running;
    // Right after something else went in, what the wallet has free is still being counted, and the wait can begin once more.
    let since: number | null = null;
    const isSteady = async (): Promise<boolean> => {
      const [before, now] = [since, (await this.own(who)).over_since?.getTime() ?? null];
      since = now;
      return now !== null && now === before;
    };
    await until('their wait to go on', isSteady, { good: (is) => is, everyMs: 400 });
    const picture = await pictureOf(app, await this.own(who));
    if (picture === null) throw new Error('nobody is there');
    // At once: nobody may see it with the time that it would have had.
    await transact(app.sql, async (tx) => {
      const id = await write(app, tx, { picture, move: { way: 'in', because: 'level', units: into } });
      await tx`UPDATE moves SET before = ${picture.head.newest.time} WHERE id = ${id}`;
    });
    await this.chain.wait(20n);
  }
  /** What somebody reads when a move into savings is given up after their moves were read and before the rest is. Our own rounds stand still from here on. */
  async seenAsItEnds(who: Human, into: bigint): Promise<Overview> {
    if (this.running === null) throw new Error('nothing runs');
    const { app, watch } = this.running;
    await watch.stop();
    app.sawAt = Date.now();
    // The last round can have looked before their new money came, and ended the wait. The next one would begin it again.
    await app.sql`UPDATE people SET over_since = now() WHERE user_id = ${who.id} AND over_since IS NULL`;
    const [row] = await app.sql<PersonRow[]>`SELECT * FROM people WHERE user_id = ${who.id}`;
    const picture = row && (await pictureOf(app, row));
    if (!picture) throw new Error('nobody is there');
    const id = await write(app, app.sql, { picture, move: { way: 'in', because: 'level', units: into } });
    let list: Promise<unknown> | undefined;
    const sql = new Proxy(app.sql, {
      apply(target, self, args: Parameters<typeof app.sql>) {
        const ask = (): unknown => Reflect.apply(target, self, args);
        if (!String(args[0]).includes('SELECT m.*')) return ask();
        if (list === undefined) return (list = Promise.resolve(ask()));
        return list.then(() => app.sql`UPDATE moves SET over = 'ran_out' WHERE id = ${id}`).then(ask);
      },
    });
    return overviewOf({ ...app, sql }, row);
  }
  /** Our own rounds stand still while `work` goes on, and each one happens when it is asked for. */
  async roundsByHand(work: (round: () => Promise<void>) => Promise<void>): Promise<void> {
    if (this.running === null) throw new Error('nothing runs');
    const { watch } = this.running;
    await watch.stop();
    try {
      await work(() => watch.look());
    } finally {
      await this.pause();
      await this.start();
    }
  }
  /** As if so many seconds had passed since everything that this person did and that was done for them. */
  async waited(who: Human, seconds: number): Promise<void> {
    if (this.running === null) throw new Error('nothing runs');
    const { sql } = this.running.app;
    await sql`UPDATE moves SET created_at = created_at - make_interval(secs => ${seconds}) WHERE user_id = ${who.id}`;
    await sql`UPDATE people SET over_since = over_since - make_interval(secs => ${seconds}), held_at = held_at - make_interval(secs => ${seconds}) WHERE user_id = ${who.id}`;
  }
  /** What is on its way for this person and in no block goes out once more only after so many seconds. */
  async sendsAgainIn(who: Human, seconds: number): Promise<void> {
    if (this.running === null) throw new Error('nothing runs');
    const { sql } = this.running.app;
    await sql`UPDATE moves SET sent_at = now() + make_interval(secs => ${seconds}) WHERE user_id = ${who.id} AND over IS NULL AND sent_tx IS NOT NULL`;
  }
  /** Nothing of this person's goes into savings by itself for the next hour, as if something had held it until then. */
  async putsNothingAway(who: Human): Promise<void> {
    if (this.running === null) throw new Error('nothing runs');
    const { sql } = this.running.app;
    await sql`UPDATE people SET held_at = now() + interval '1 hour' WHERE user_id = ${who.id}`;
  }
  /** Off, and signed, and everything is back. */
  async switchOff(who: Human): Promise<Overview> {
    const { toSign } = await this.ok(who, call.SAVINGS_OFF);
    await this.ok(who, call.SAVINGS_OFF_SIGN, { body: { signature: (await this.signed(who, toSign))[0]?.signature } });
    return this.look(who, 'it to be off', (seen) => seen.state === 'off' && !seen.canSignStop);
  }
  /** Looks after this person's level as often as it takes to begin a wait and to end it. */
  async levels(who: Human): Promise<void> {
    if (this.running === null) throw new Error('nothing runs');
    const { app } = this.running;
    for (let i = 0; i < 4; i++) {
      const [row] = await app.sql<PersonRow[]>`SELECT * FROM people WHERE user_id = ${who.id}`;
      if (row === undefined) throw new Error('nobody is there');
      await level(app, row);
    }
  }
  /** Whatever could move by itself has moved after this. */
  async rounds(who: Human): Promise<void> {
    await this.levels(who);
    await this.look(who, 'nothing to be on its way', (seen) => !seen.moves.some((move) => move.state === 'sending'));
  }
  /** Their wallet is emptied down to nothing, by a payment. */
  async empties(who: Human): Promise<void> {
    if (!(await this.pay(who, amountOf(await this.has(who))))) throw new Error('the payment was refused');
  }
  /** What stands in our own table about their moves, the oldest first. */
  async moves(who: Human): Promise<Pick<MoveRow, 'way' | 'over' | 'sent_tx' | 'gave_up'>[]> {
    if (this.running === null) throw new Error('nothing runs');
    const rows = await this.running.app.sql<
      MoveRow[]
    >`SELECT way, over, sent_tx, gave_up FROM moves WHERE user_id = ${who.id} ORDER BY created_at`;
    return rows.map(({ way, over, sent_tx, gave_up }) => ({ way, over, sent_tx, gave_up }));
  }
  /** What our own table says of them. */
  async own(who: Human): Promise<PersonRow> {
    if (this.running === null) throw new Error('nothing runs');
    const [row] = await this.running.app.sql<PersonRow[]>`SELECT * FROM people WHERE user_id = ${who.id}`;
    if (row === undefined) throw new Error('nobody is there');
    return row;
  }
  /** When we last heard that their account is frozen, or nobody could say. */
  held = async (who: Human): Promise<Date | null> => (await this.own(who)).held_at;
  /** Whether they have said yes to a plan. */
  async hasSigned(who: Human): Promise<boolean> {
    if (this.running === null) throw new Error('nothing runs');
    return (await this.running.app.sql`SELECT 1 FROM plans WHERE user_id = ${who.id} AND signature IS NOT NULL`).length > 0;
  }
  /** Until the last thing we decided about their money is like this. */
  lastMove = (who: Human, what: string, good: (move: Awaited<ReturnType<World['moves']>>[number]) => boolean): Promise<unknown> =>
    until(what, async () => (await this.moves(who)).at(-1), { good: (move) => move !== undefined && good(move) });
  /**
   * The borrower of the practice pools lets them all be until `work` is over. `keeps`: he takes all but this much out of theirs. He is asked before a test
   * holds up a call, because what he asks the network can go out together with that one, and he has his turn until he is answered.
   */
  async withPool(who: Human, work: (keeps: (dollars: number) => Promise<void>) => Promise<void>): Promise<void> {
    if (this.running === null) throw new Error('nothing runs');
    const { app } = this.running;
    const { borrowerKey } = app.settings;
    const row = await this.own(who);
    if (borrowerKey === null) throw new Error('nobody borrows there');
    await app.sql.begin(async (tx) => {
      // Whoever looks after the practice pools asks for the turn first.
      await tx`SELECT pg_advisory_xact_lock(hashtextextended('savings:practice', 0))`;
      const pool = { address: row.pool, abi: PRACTICE_POOL_ABI } as const;
      await work(async (dollars) => {
        const cash = await this.chain.read.readContract({ ...pool, functionName: 'cash' });
        const data = encodeFunctionData({ abi: PRACTICE_POOL_ABI, functionName: 'borrow', args: [cash - usd(dollars)] });
        await this.chain.as(privateKeyToAccount(borrowerKey), row.pool, data);
      });
    });
  }
  /** What their practice pool could pay out this second. */
  cash = async (who: Human): Promise<bigint> =>
    this.chain.read.readContract({ address: (await this.own(who)).pool, abi: PRACTICE_POOL_ABI, functionName: 'cash' });
  practice = (who: Human, what: 'month' | 'dry' | 'calm' | 'loss'): Promise<Overview> => this.ok(who, call.SAVINGS_TRY, { body: { what } });

  /** As the app does before a payment that needs more than the wallet has free. */
  async fill(who: Human, need: string, { id = randomUUID(), by, pays }: { id?: string; by?: string; pays?: Order } = {}): Promise<Fill> {
    await this.ok(who, call.SAVINGS_FILL, { body: { id, need, ...(pays && { pays: pays.nonce }) }, ...(by === undefined ? {} : { by }) });
    return until('the money to be there', () => this.ok(who, call.SAVINGS_FILL_READ, { at: { id } }), {
      good: (fill) => fill.state !== 'coming',
    });
  }
  /** Another part of the app promises a payment out of the wallet. Null: it was refused. */
  async promise(who: Human, amount: string, order?: Order): Promise<Order | null> {
    const terms = order ?? (await this.order());
    return (await this.takes(who, amount, terms)) === null ? terms : null;
  }
  /** A number for one payment, and until when it can be fetched. */
  async order(): Promise<Order> {
    const { timestamp } = await this.chain.read.getBlock();
    return { nonce: toHex(randomUUID().replaceAll('-', ''), { size: 32 }), diesAt: timestamp + 3_600n };
  }
  /** Asks svc-money to lay it aside. The same number again is the same payment. Null: done. Else why not. */
  async takes(who: Human, amount: string, { nonce, diesAt }: Order): Promise<string | null> {
    const take = {
      key: `order:${nonce}`,
      amount,
      to: SHOP,
      toUser: null,
      nonce,
      validFrom: null,
      diesAt: new Date(Number(diesAt) * 1_000).toISOString(),
      what: { kind: 'purchase' as const, title: 'Groceries', payee: 'shop' },
      refunds: null,
    };
    const said = await this.money.shop.take({ userId: who.id, wallet: lowerHex(who.wallet.address), takes: [take] });
    return said.ok ? null : said.code;
  }
  /** What the wallet can still promise. */
  async free(who: Human): Promise<bigint> {
    return units((await this.money.shop.purse({ userId: who.id, wallet: lowerHex(who.wallet.address) })).free ?? '0');
  }
  /** Promised, then signed by the wallet and sent by somebody. False: it was refused. */
  async pay(who: Human, amount: string, order?: Order): Promise<boolean> {
    const promised = await this.promise(who, amount, order);
    if (promised === null) return false;
    await this.collect(who, amount, promised);
    return true;
  }
  /** Somebody sends what was promised to them. It fails when the network refuses it. */
  async collect(who: Human, amount: string, order: Order): Promise<void> {
    const { message: m, signature } = await this.payment(who, amount, order);
    const args = [m.from, m.to, m.value, m.validAfter, m.validBefore, m.nonce, signature] as const;
    await this.chain.stranger(USD, encodeFunctionData({ abi: PAY, functionName: 'transferWithAuthorization', args }));
  }
  /** What they sign at the dollars to pay somebody. */
  async payment(who: Human, amount: string, { nonce, diesAt }: Order) {
    const message = { from: who.wallet.address, to: SHOP, value: units(amount), validAfter: 0n, validBefore: diesAt, nonce };
    const signature = await who.wallet.signTypedData({
      domain: { name: 'TEST USD', version: '1', chainId: 84532, verifyingContract: USD },
      types: {
        TransferWithAuthorization: [
          { name: 'from', type: 'address' },
          { name: 'to', type: 'address' },
          { name: 'value', type: 'uint256' },
          { name: 'validAfter', type: 'uint256' },
          { name: 'validBefore', type: 'uint256' },
          { name: 'nonce', type: 'bytes32' },
        ],
      },
      primaryType: 'TransferWithAuthorization',
      message,
    });
    return { message, signature };
  }
}

const TEST_PROVIDER = { id: 'test', displayName: 'TEST', test: true, capabilities: { export: false, recovery: false } };
const WALLET = {
  providerWalletId: 'w',
  provider: 'test',
  idempotencyKey: 'k',
  createdAt: '2026-12-30T00:00:00.000Z',
  test: true,
  holdsKey: false,
};
const WALLET_STATUS = { provider: TEST_PROVIDER, gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' } };
