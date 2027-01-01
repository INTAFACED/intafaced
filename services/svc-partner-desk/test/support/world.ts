import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { threadId } from 'node:worker_threads';
import postgres from 'postgres';
import { until } from '@intafaced/feature-test-kit';
import { inject } from 'vitest';
import type { DeskView, OrderView } from '@intafaced/partner-desk-contract';
import type { StopPoint } from '../../src/env.js';
import { Person, addressOf, call, newWallet } from './client.js';
import { startFakeVenue, startOnFreePort, type Running } from './processes.js';

let databases = 0;

export interface VenueState {
  orderMessages: number;
  requests: { type: string; user: string; at: number; points: number; fromTest: boolean; fromCopy: boolean }[];
  views: { user: string; at: number; about: number }[];
  orders: {
    oid: number;
    user: string;
    status: string;
    cloid: string;
    filled: string;
    builder: { b: string; f: number; s: { b: string; s: number }[] };
  }[];
  fills: { user: string; time: number; coin: string; tid: number; sz: string; fee: string; builderFee?: string; oid: number }[];
  rewards: Record<string, string>;
  /** The venue's own books: per fill and address, what it owed and what it paid. */
  books: { address: string; cloid: string | null; tid: number; stamped: number; at: number; owed: string; paid: string }[];
  outside: { address: string; at: number; amount: string }[];
}

/** What the owner has to set. Everything else here only makes the tests fast, and hides what the real waits and limits do. */
const OWNER = {
  PARTNER_DESK_APP_FEE_TENTHS_BP: '50',
  PARTNER_DESK_LEADER_SHARE_MAX: '80000',
  PARTNER_DESK_EARLY_SHARE: '90000',
  PARTNER_DESK_EARLY_MOST: '2',
  PARTNER_DESK_EARLY_DAYS: '365',
  VENUE_WEIGHT_PER_MINUTE: '1100',
};
const FAST = {
  SYNC_EVERY_MS: '200',
  ORDER_GONE_MARGIN_MS: '2000',
  ORDER_LOOK_GAP_MS: '600',
  ORDER_SURE_GONE_MS: '4000',
  DEEP_READ_MS: '1500',
  LOOK_AGAIN_MS: '300',
  VENUE_LAG_MS: '4000',
  TOTAL_READ_EVERY_MS: '200',
  CLOSE_AFTER_MS: '60000',
  FEE_ACCOUNT_KEPT_MS: '500',
  ORDER_READ_GAP_MS: '0',
  STATEMENT_READ_GAP_MS: '0',
  VENUE_WEIGHT_PER_MINUTE: '1000000',
  MAX_PREPARED_ORDERS: '30',
};

/** A fake venue, a database and the service: three real processes, and nothing shared with another test file. */
export class World {
  service!: Running;
  serviceUrl = '';
  readonly builder = addressOf(newWallet());
  private people: Person[] = [];
  /** Which share of the venue's points the service had, and from when on. */
  private readonly shares: { at: number; share: number }[] = [];

  private constructor(
    readonly venue: Running,
    readonly venueUrl: string,
    readonly databaseUrl: string,
    readonly sql: postgres.Sql,
    readonly settings: Record<string, string>,
    private readonly realDefaults: boolean,
  ) {}

  private static readonly ahead = new Map<string, Promise<World>>();
  private static others: Record<string, string>[] = [];
  private static usual = '';
  private static begin(settings: Record<string, string>): void {
    const next = World.make({ ...settings }, false);
    // Whoever takes it, or ends it, is told.
    next.catch(() => undefined);
    World.ahead.set(JSON.stringify(settings), next);
  }
  private static beginOther(): void {
    const next = World.others.shift();
    if (next) World.begin(next);
  }
  /**
   * From here on the worlds for the next tests start while this one runs, so that nobody waits for them: one with the usual settings, and one
   * of `others`, in the order the tests open them. Every test still gets one of its own, and one that isn't there is made when it is asked
   * for. Not for settings that count from the start of the service. Whoever calls this calls `endAhead` after the last test.
   */
  static startAhead(usual: Record<string, string> = {}, others: Record<string, string>[] = []): void {
    World.others = [...others];
    World.usual = JSON.stringify(usual);
    World.begin(usual);
    World.beginOther();
  }
  static async endAhead(): Promise<void> {
    const left = [...World.ahead.values()];
    World.ahead.clear();
    World.others = [];
    for (const world of left) await (await world).close();
  }

  /** With `realDefaults`, every wait, cache and limit is what a real service has. */
  static async open(settings: Record<string, string> = {}, realDefaults = false): Promise<World> {
    const key = JSON.stringify(settings);
    const ready = realDefaults ? undefined : World.ahead.get(key);
    if (!ready) return World.make({ ...settings }, realDefaults);
    World.ahead.delete(key);
    if (key === World.usual) World.begin(settings);
    else World.beginOther();
    return ready;
  }

  private static async make(settings: Record<string, string>, realDefaults: boolean): Promise<World> {
    // The number of the worker too: where several files run at once, they are threads of one process.
    const name = `partner_desk_${process.pid}_${threadId}_${(databases += 1)}_test`;
    const steps = [performance.now()];
    const databaseUrl = inject('postgresUrl').replace(/\/postgres$/, `/${name}`);
    const database = async (): Promise<number> => {
      const admin = postgres(inject('postgresUrl'), { infer: true, max: 1 });
      await admin.unsafe(`CREATE DATABASE ${name} TEMPLATE ${inject('migratedDatabase')}`);
      await admin.end();
      return performance.now();
    };
    const starting = startFakeVenue(0, '', inject('fakeVenue'));
    const [migrated, venue] = await Promise.all([database(), starting]).catch(async (error: unknown) => {
      // Without a database there is no world to close, so the venue ends here.
      await starting.then(({ process: started }) => started.kill()).catch(() => undefined);
      throw error;
    });
    // Both at once: what the venue took is what it took longer.
    steps.push(migrated, Math.max(migrated, performance.now()));
    const sql = postgres(databaseUrl, { infer: true, max: 4, onnotice: () => undefined });
    const world = new World(venue.process, venue.url, databaseUrl, sql, settings, realDefaults);
    await world.give(world.builder, '1000');
    // A service that refuses its settings leaves no venue and no database behind.
    await world.start().catch(async (error: unknown) => {
      await world.close();
      throw error;
    });
    steps.push(performance.now());
    // On a quiet PC about half a second in all. If a test runs out of time, this says where it went.
    const [tables, exchange, service] = steps.slice(1).map((t, n) => Math.round(t - steps[n]!));
    process.stdout.write(`WORLD ready: database and tables ${tables} ms, venue ${exchange} ms more, service ${service} ms
`);
    return world;
  }

  private environment(port: number, more: Record<string, string>): Record<string, string> {
    return {
      APP_ENV: 'test',
      LOG_LEVEL: 'warn',
      NODE_COMPILE_CACHE: inject('compiled'),
      HTTP_PORT: String(port),
      DATABASE_URL: this.databaseUrl,
      HL_API_URL: this.venueUrl,
      PARTNER_DESK_BUILDER_ADDRESS: this.builder,
      ...OWNER,
      ...(this.realDefaults ? {} : FAST),
      ...this.settings,
      ...more,
    };
  }

  private copies: { stop(): Promise<void> }[] = [];
  /**
   * One more copy of the service on the same database, as when a new version starts before the old one has ended. Everything it asks the
   * venue goes through `ask`, which can hold a question up, or have it fail.
   */
  async copy(ask: (type: string, user: string) => Promise<'fail' | void>): Promise<string> {
    const gate = createServer((req, res) => {
      void (async () => {
        let raw = '';
        for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw) as { type?: string; user?: string; action?: { type: string } };
        if ((await ask(body.type ?? `exchange ${body.action?.type}`, String(body.user ?? '').toLowerCase())) === 'fail')
          return void res.writeHead(500).end();
        const answer = await fetch(this.venueUrl + req.url, {
          method: 'POST',
          body: raw,
          headers: { 'content-type': 'application/json', 'x-from-copy': '1' },
          signal: AbortSignal.timeout(300_000),
        });
        res.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text());
      })().catch(() => req.socket.destroy());
    });
    await new Promise<void>((r) => gate.listen(0, '127.0.0.1', r));
    let [service, url]: [Running | undefined, string] = [undefined, ''];
    this.copies.push({
      stop: async () => {
        await service?.kill();
        gate.closeAllConnections();
        await new Promise((r) => gate.close(r));
      },
    });
    const venue = `http://127.0.0.1:${(gate.address() as AddressInfo).port}`;
    await startOnFreePort(
      (port) => this.environment(port, { HL_API_URL: venue }),
      (begun, at) => ([service, url] = [begun, at]),
    );
    return url;
  }

  /** Starts the service, or starts it again after a kill, on the same database and venue. */
  async start(stopAt?: StopPoint): Promise<void> {
    const share = Number(this.settings.VENUE_WEIGHT_PER_MINUTE ?? (this.realDefaults ? OWNER : FAST).VENUE_WEIGHT_PER_MINUTE);
    if (this.shares.at(-1)?.share !== share) {
      // What was set up without a limit is not what this share is about.
      if (this.shares.length > 0) await this.sql`DELETE FROM partner_desk.request_blocks`.catch(() => undefined);
      this.shares.push({ at: Date.now(), share });
    }
    await startOnFreePort(
      (port) => this.environment(port, stopAt ? { PARTNER_DESK_STOP_AT: stopAt } : {}),
      (service, url) => {
        this.service = service;
        this.serviceUrl = url;
        for (const person of this.people) person.base = url;
      },
    );
  }

  /** Until it is started again, only the test itself works on this database. */
  async stop(): Promise<void> {
    await this.service.kill();
  }

  async restart(stopAt?: StopPoint, settings: Record<string, string> = {}): Promise<void> {
    Object.assign(this.settings, settings);
    this.showErrors();
    await this.service.kill();
    await this.start(stopAt);
  }

  /**
   * The service asks for the time at most once a second, and goes by the last answer in between. So after the venue's clock was moved, or was
   * told to say nothing, this waits until the service has asked for it again.
   */
  set = async (settings: Record<string, unknown>): Promise<unknown> => {
    const done = await call(this.venueUrl, 'POST', '/_fake/set', settings);
    const failing = Array.isArray(settings.failing) && settings.failing.includes('exchangeStatus');
    if (settings.clockOffsetMs !== undefined || failing) await this.askedForTheTime(Date.now());
    return done;
  };
  private async askedForTheTime(since: number): Promise<void> {
    const over = () => this.service.ended || this.service.output.includes('STOPPED_AT');
    const asked = async () =>
      (await this.venueState()).requests.some((r) => r.type === 'exchangeStatus' && !r.fromTest && !r.fromCopy && r.at > since);
    await until('the service to ask for the time', async () => over() || (await asked()), { good: (is) => is, everyMs: 10 });
  }
  /** One more connection to the same database. Whoever opens it ends it. */
  connection = (): postgres.Sql => postgres(this.databaseUrl, { infer: true, max: 1, onnotice: () => undefined });
  give = (address: string, value: string) => call(this.venueUrl, 'POST', '/_fake/user', { address, value });
  addRewards = (address: string, addRewards: string) => call(this.venueUrl, 'POST', '/_fake/user', { address, addRewards });
  fill = (oid: string | null, size: string) => call(this.venueUrl, 'POST', '/_fake/fill', { oid: Number(oid), size });
  /** Only reads, so it is asked again when the connection itself was cut: on a busy PC an idle one can close in the very moment it is used. */
  async venueState(tries = 3): Promise<VenueState> {
    try {
      return await call<VenueState>(this.venueUrl, 'POST', '/_fake/state', {});
    } catch (error) {
      if (tries <= 1 || !(error instanceof TypeError)) throw error;
      return this.venueState(tries - 1);
    }
  }

  /** Someone with an account at the venue, signed in here. */
  async person(value = '5000', wallet = newWallet()): Promise<Person> {
    const person = new Person(this.serviceUrl, wallet);
    this.people.push(person);
    await this.give(person.address, value);
    return person.signIn();
  }

  async member(desk: { id: string; inviteCode: string }, value?: string): Promise<Person> {
    const person = await this.person(value);
    const answer = await person.approveAgent(this.venueUrl);
    if (answer.status !== 'ok') throw new Error(`the trading key was not approved: ${JSON.stringify(answer)}`);
    await person.joinAndApprove(desk);
    return person;
  }

  private desks = 0;
  /** A leader who gets half the fee, their desk, and one member who can trade. No two leaders go by one name. */
  async desk(share = 50_000): Promise<{ leader: Person; desk: DeskView; member: Person }> {
    const leader = await this.person('0');
    const desk = await leader.createDesk(this.desks++ ? `Night desk ${this.desks}` : 'Night desk', [{ address: leader.address, share }]);
    return { leader, desk, member: await this.member(desk) };
  }

  /** Asks for the statement until a reading holds this much money: then the service has seen it, however busy this PC is. */
  async sawMoney(leader: Person, deskId: string, amount: string): Promise<void> {
    await until(
      `a reading with ${amount}`,
      async () => {
        await leader.statement(deskId);
        return this.sql`SELECT 1 FROM partner_desk.accrual_readings WHERE builder_rewards = ${amount}`;
      },
      (rows) => rows.length > 0,
    );
  }

  /** The venue's own time. */
  venueTime = async (): Promise<number> => (await call<{ time: number }>(this.venueUrl, 'POST', '/info', { type: 'exchangeStatus' })).time;
  /**
   * An order that fills and is called "not placed" all the same. It can still happen when two things come together: the lists of orders and
   * trades come from a server that stands still for too long, and the member sells by hand what they bought before anybody has looked. Then
   * the position is back where it was. `goOn` lets the server go on.
   */
  async filledButGivenUp(member: Person, key: string): Promise<OrderView> {
    const p = await member.prepare(key);
    const time = await this.venueTime();
    const lists = ['orderStatus', 'frontendOpenOrders', 'historicalOrders', 'userFillsByTime', 'userFills'];
    await this.set({ answer: 'dropped', answerFor: 1, old: { types: [...lists, 'clearinghouseState', 'webData2'], standsAt: time } });
    const order = await member.submit(p.order.id, await member.sign(p));
    await member.byHand(this.venueUrl, await this.venueTime(), 'sell', p.order.size);
    await this.set({ old: { types: lists, standsAt: time } });
    return order;
  }
  goOn = () => this.set({ old: null });

  /** Anything the service itself logged as an error. A test that hits one shows it. */
  private showErrors(): void {
    for (const line of this.service.output.split(/\r?\n/)) if (line.includes('"level":50')) console.error(`service error: ${line}`);
  }

  /** Whoever reads "Nothing was sent" acts on it. So the order must not be at the venue, not even later. */
  async nothingWasSent(): Promise<string[]> {
    const books = JSON.stringify((await this.venueState()).orders).toLowerCase();
    const lies: string[] = [];
    for (const p of this.people) {
      const [ids, keys] = [[...p.toldNothingSent.keys()], [...p.toldNothingSentFor.keys()]];
      if (ids.length + keys.length === 0) continue;
      const rows = await this.sql<{ id: string; cloid: string; state: string; key: string }[]>`
        SELECT id, cloid, state, idempotency_key AS key FROM partner_desk.order_intents
        WHERE account = ${p.address} AND (id = ANY (${ids}::uuid[]) OR idempotency_key = ANY (${keys}::text[]))`;
      for (const r of rows)
        if (books.includes(r.cloid.toLowerCase()))
          lies.push(`${r.key} ${r.cloid}, now ${r.state}: "${p.toldNothingSent.get(r.id) ?? p.toldNothingSentFor.get(r.key)}"`);
    }
    return lies;
  }

  async close(): Promise<void> {
    this.showErrors();
    const lies = await this.nothingWasSent().catch((error: unknown) => [`could not be checked: ${String(error)}`]);
    const passed = await this.sharePassed().catch(() => null);
    for (const copy of this.copies) await copy.stop();
    await this.service.kill();
    await this.venue.kill();
    await this.sql.end();
    // One database per world, and none of them stays: hundreds of runs would fill the disk.
    const admin = postgres(inject('postgresUrl'), { infer: true, max: 1, onnotice: () => undefined });
    await admin.unsafe(`DROP DATABASE IF EXISTS ${new URL(this.databaseUrl).pathname.slice(1)} WITH (FORCE)`);
    await admin.end();
    if (lies.length > 0) throw new Error(`"NOTHING WAS SENT" WAS SAID, AND IT IS THERE: ${lies.join(', ')}`);
    if (passed !== null) throw new Error(`THE SHARE WAS PASSED: ${passed}`);
  }

  /** When the minute that the points are counted in was put forward, and by how much. */
  private readonly skipped: { at: number; ms: number }[] = [];
  /**
   * The minute that every copy of the service counts its points in goes on by this much, as if so much time had passed: in the database, where
   * the copies count, and here, where the venue's count is held against it. Points taken within the last two seconds go on counting from now,
   * since their question may still be on its way to the venue.
   */
  async minuteGoesOn(ms: number): Promise<void> {
    await this.sql.begin(async (sql) => {
      // Nobody takes any while this runs: see `take_points`.
      await sql`SELECT pg_advisory_xact_lock(hashtext('partner_desk.request_blocks'))`;
      await sql`UPDATE partner_desk.request_blocks SET taken_at = taken_at - ${ms} * interval '1 millisecond'
        WHERE answered OR taken_at < clock_timestamp() - interval '2 seconds'`;
      this.skipped.push({ at: Date.now(), ms });
    });
  }

  /** What the service and its copies asked the venue, by the time of the minute it is counted in. */
  async asked(): Promise<VenueState['requests']> {
    const { requests } = await this.venueState();
    const later = (at: number): number => this.skipped.reduce((sum, s) => (at >= s.at ? sum + s.ms : sum), 0);
    return requests.filter((r) => !r.fromTest).map((r) => ({ ...r, at: r.at + later(r.at) }));
  }

  /** The most points in any minute, as the venue counted them, for each share that was set. Others ask from the same address too. */
  async pointsInAMinute(): Promise<{ share: number; most: number }[]> {
    if (this.shares.every((s) => s.share >= 1_000_000)) return [];
    const all = await this.asked();
    return this.shares.map(({ at, share }, n) => {
      const own = all.filter((r) => r.at >= at && r.at < (this.shares[n + 1]?.at ?? Number.POSITIVE_INFINITY));
      let [most, sum, first] = [0, 0, 0];
      for (const r of own) {
        sum += r.points;
        for (; own[first]!.at <= r.at - 60_000; first += 1) sum -= own[first]!.points;
        most = Math.max(most, sum);
      }
      return { share, most };
    });
  }
  private async sharePassed(): Promise<string | null> {
    const over = (await this.pointsInAMinute()).filter((x) => x.most > x.share);
    return over.length === 0 ? null : over.map((x) => `${x.most} points in a minute, and ${x.share} were allowed`).join('; ');
  }
}
