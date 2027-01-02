import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { WebSocketServer } from 'ws';
import { cut, d, text } from './decimal.js';
import { byHand, fillPart, moveMarks, setLeverage } from './engine.js';
import { Exchange, Unreadable, signerOf, accountOf } from './exchange.js';
import { CALM, Limit, MIXES, between, pick, type Aim, type Asked, type Fault, type Mix, type MixName, type Server } from './faults.js';
import { info, rowsWeight, weightOf } from './info.js';
import { dice } from './kept.js';
import { NOT_PERPS_MONEY, ledgerRow, type LedgerKind, type Movement } from './ledger.js';
import { Stream } from './stream.js';
import { asOf, newest, type View } from './view.js';
import { World, type OwnBook, type Rules, type WorldOptions } from './world.js';
import { portOf } from './port.js';
import { dictOf } from './dict.js';
import { sleep } from '@intafaced/contracts/sleep';

/**
 * The pretend venue at one address: `/info`, `/exchange` and `/ws`, answered by several servers that do not all know the same.
 * `world` is what really is. Tests in the same process use the methods here; a test in another process sends the same names to `/control`.
 */

export interface VenueOptions extends WorldOptions {
  /** A world of your own. Left out: a new one. */
  readonly world?: World;
  readonly mix?: MixName | Mix;
  readonly seed?: number;
}

/** What every request of one kind came to: how many, what they weighed for the limit, and how many of them the limit turned away. */
export interface Spent {
  asked: number;
  weight: number;
  refused: number;
}

/** What became of one request, for a test that failed. */
export interface Told {
  readonly n: number;
  /** This computer's clock. */
  readonly at: number;
  readonly what: string;
  readonly user: string | null;
  /** How far behind the server was that answered. 0: up to date. */
  readonly behindMs: number;
  readonly fault: Fault | 'limit' | null;
  /** What was asked and answered, shortened. */
  readonly asked: string;
  readonly answered: string;
}

interface Reply {
  readonly status: number;
  readonly text: string;
  readonly headers?: Readonly<Record<string, string>>;
}
const json = (value: unknown, status = 200): Reply => ({ status, text: JSON.stringify(value) });
const PAGE = '<html><head><title>502 Bad Gateway</title></head><body>Bad gateway</body></html>';
/** Seen: the venue's words for a question it cannot read. */
const UNREADABLE: Reply = { status: 422, text: 'Failed to deserialize the JSON body into the target type' };
const KEPT = 5_000;

export class PretendVenue {
  readonly world: World;
  readonly stream: Stream;
  readonly limit = new Limit();
  /** The last requests, oldest first. */
  readonly told: Told[] = [];
  /** What was asked since the start, by its name, whether the limit counts or not. An action stands under `exchange:` and its kind. */
  readonly spent = new Map<string, Spent>();
  /** All requests so far. */
  asked = 0;
  /** Nobody is there: every connection is cut. */
  isDown = false;
  url = '';
  wsUrl = '';

  private mixed: Mix = CALM;
  private mixedAt = 0;
  private aims: { aim: Aim; left: number }[] = [];
  private readonly exchange: Exchange;
  /** One dice each, so that how often a feature reads does not change what happens to its orders. */
  private readonly rolls: { reads: () => number; actions: () => number; lines: () => number };
  private readonly lines = new Map<number, Server | null>();
  private readonly http: HttpServer;
  private readonly sockets = new WebSocketServer({ noServer: true });

  constructor(options: VenueOptions = {}) {
    this.world = options.world ?? new World(options);
    const seed = options.seed ?? 1;
    this.rolls = { reads: dice(seed), actions: dice(seed + 1_000_003), lines: dice(seed + 2_000_003) };
    this.exchange = new Exchange(this.world);
    this.stream = new Stream(this.world, (connection) => this.viewOfLine(connection));
    this.http = createServer((req, res) => void this.handle(req, res));
    // By default a connection nobody used for 5 seconds is closed, and a request sent at that very moment fails.
    this.http.keepAliveTimeout = 3_600_000;
    this.http.on('upgrade', (req, socket, head) => {
      if (this.isDown || new URL(req.url ?? '/', 'http://x').pathname !== '/ws') return void socket.destroy();
      if (this.mixed.isLimited && !this.stream.takesAnother()) return void socket.destroy();
      this.sockets.handleUpgrade(req, socket, head, (ws) => this.stream.accept(ws));
    });
    this.setMix(options.mix ?? CALM);
  }

  async listen(port = 0): Promise<string> {
    await new Promise<void>((resolve, reject) => {
      this.http.once('error', reject);
      this.http.listen(port, '127.0.0.1', resolve);
    });
    const at = portOf(this.http);
    this.url = `http://127.0.0.1:${at}`;
    this.wsUrl = `ws://127.0.0.1:${at}/ws`;
    return this.url;
  }
  async close(): Promise<void> {
    this.stream.close();
    this.sockets.close();
    this.http.closeAllConnections();
    if (this.http.listening) await new Promise<void>((resolve) => this.http.close(() => resolve()));
  }

  // ---- what tests do ----

  /** What goes wrong from now on, by chance. A name, or a mix of your own; `{ ...ORDINARY, partial: 0.5 }` for a changed one. */
  setMix(mix: MixName | Mix): void {
    this.mixed = typeof mix === 'string' ? MIXES[mix] : mix;
    this.mixedAt = this.world.now();
    this.stream.isLimited = this.mixed.isLimited;
    Object.assign(this.world.late, this.mixed.late);
    this.lines.clear();
  }
  get mix(): Mix {
    return this.mixed;
  }
  /** Something for certain requests, whatever the mix does. Earlier ones come first. */
  aim(aim: Aim): void {
    this.aims.push({ aim, left: aim.times ?? 1 });
  }
  /** The end of a run: every server is up to date, nothing goes wrong any more. What a feature then says must be the truth. */
  calm(): void {
    this.setMix(CALM);
    this.aims = [];
    this.isDown = false;
  }
  setRules(rules: Partial<Rules>): void {
    Object.assign(this.world.rules, rules);
  }
  deposit(user: string, usdc: string): void {
    this.world.deposit(user, usdc);
  }
  /** Money moves in one of the ledger's ways. `isListed: false`: the ledger never shows it. */
  money(kind: LedgerKind, movement: Movement, isListed = true): void {
    const row = isListed ? ledgerRow(kind, movement) : null;
    if (NOT_PERPS_MONEY.has(kind)) return void this.world.step(() => row && this.world.addLedger(this.world.account(movement.user), row));
    // Whoever sends an internal transfer pays no fee: it is taken from what arrives.
    const fee = kind === 'internalTransfer' && d(movement.usdc) < 0n ? 0n : d(movement.fee ?? '0');
    this.world.moveMoney(movement.user, { usdc: text(d(movement.usdc) - fee), delta: row });
  }
  /** The marks jump. Stops, resting orders and liquidations follow. */
  marks(prices: Readonly<Record<string, string>>): void {
    moveMarks(this.world, prices);
  }
  book(coin: string, book: OwnBook | null): void {
    this.world.setBook(coin, book);
  }
  /** The owner's own order at the venue's page. Below zero it sells; `at`: it rests at this price. */
  byHand(user: string, { coin, size, at }: { coin: string; size: string; at?: string | undefined }): void {
    byHand(this.world, { address: user, coin, size, at });
  }
  fillPart(oid: number, size: string): void {
    fillPart(this.world, oid, size);
  }
  setLeverage(user: string, { coin, leverage, isCross }: { coin: string; leverage: number; isCross: boolean }): string | null {
    return setLeverage(this.world, { account: this.world.account(user), coin, value: leverage, isCross });
  }
  funding(coin: string, rate: string): void {
    this.world.payFunding(coin, rate);
  }
  /** The owner takes back every approval of an API wallet. */
  dropAgents(user: string): void {
    this.world.step(() => this.world.account(user).agents.set(this.world.change, []));
  }

  // ---- what tests ask ----

  /** The venue's own answer from a server that knows everything, free of charge and never wrong. */
  ask(body: Record<string, unknown>): unknown {
    return info(this.world, newest(this.world), body);
  }
  /** What an account really holds. */
  truth(user: string): ReturnType<World['truth']> {
    return this.world.truth(user);
  }

  // ---- servers ----

  private behind(server: Server | null, roll: number): View {
    const { world } = this;
    const now = world.now();
    if (server === null) return newest(world);
    if (server.standsMs !== undefined) return asOf(world, now - ((now - this.mixedAt) % server.standsMs));
    const { behindMs = 0 } = server;
    return asOf(world, now - (typeof behindMs === 'number' ? behindMs : between(behindMs, roll)));
  }
  private server(roll: number): Server | null {
    let from = 0;
    for (const s of this.mixed.servers) if (roll < (from += s.share)) return s;
    return null;
  }
  /** A websocket stays with one server for as long as it is open, and that one's delay stays the same. */
  private viewOfLine(connection: number): View {
    let its = this.lines.get(connection);
    if (its === undefined) {
      its = this.server(this.rolls.lines());
      const behindMs = its?.behindMs;
      if (its && typeof behindMs === 'object') its = { ...its, behindMs: between(behindMs, this.rolls.lines()) };
      this.lines.set(connection, its);
    }
    return this.behind(its, 0);
  }

  // ---- requests ----

  private aimed(asked: Asked): Aim | null {
    const found = this.aims.find(
      ({ aim, left }) =>
        left > 0 &&
        (aim.what === undefined || aim.what === asked.what) &&
        (aim.user === undefined || aim.user.toLowerCase() === asked.user) &&
        (aim.when?.(asked) ?? true),
    );
    if (!found) return null;
    found.left -= 1;
    if (found.left <= 0) this.aims = this.aims.filter((a) => a !== found);
    return found.aim;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', 'content-type');
    if (req.method === 'OPTIONS') return void res.writeHead(204).end();
    const send = ({ status, text: out, headers }: Reply): void => {
      const type = out.startsWith('<') ? 'text/html' : status === 422 ? 'text/plain' : 'application/json';
      res.writeHead(status, { 'content-type': type, ...headers }).end(out);
    };
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const { pathname, searchParams } = new URL(req.url ?? '/', 'http://x');
      if (pathname.startsWith('/control')) return send(this.control(pathname, searchParams, Buffer.concat(chunks).toString('utf8')));
      if (this.isDown) return void req.socket.destroy();
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return send(UNREADABLE);
      }
      if (body === null || typeof body !== 'object') return send(UNREADABLE);
      if (pathname === '/info') return await this.serve(req, { send, body, isAction: false });
      if (pathname === '/exchange') return await this.serve(req, { send, body, isAction: true });
      return send({ status: 404, text: 'null' });
    } catch (error) {
      if (error instanceof Unreadable) return send(UNREADABLE);
      // Ours, not the venue's: a test must see it.
      process.stderr.write(`pretend venue: ${error instanceof Error ? error.stack : String(error)}\n`);
      if (!res.headersSent) res.writeHead(599).end(`the pretend venue itself broke: ${String(error)}`);
    }
  }

  private count(what: string, more: Partial<Spent>): void {
    const row = this.spent.get(what) ?? { asked: 0, weight: 0, refused: 0 };
    this.spent.set(what, row);
    row.asked += more.asked ?? 0;
    row.weight += more.weight ?? 0;
    row.refused += more.refused ?? 0;
  }

  private turnedAway(seconds = this.limit.retryAfterSeconds): Reply {
    return { status: 429, text: 'null', ...(seconds === null ? {} : { headers: { 'retry-after': String(seconds) } }) };
  }

  private async serve(
    req: IncomingMessage,
    { send, body, isAction }: { send: (reply: Reply) => void; body: Record<string, unknown>; isAction: boolean },
  ): Promise<void> {
    const { world, mixed } = this;
    const roll = isAction ? this.rolls.actions : this.rolls.reads;
    // Always the same number of throws for one request, so one more fault does not shift all that follow.
    const [a, b, c, e, f, g, h] = [roll(), roll(), roll(), roll(), roll(), roll(), roll()];
    const signed = isAction ? Exchange.read(body) : null;
    const signer = signed ? await signerOf(signed) : null;
    const what = signed ? Exchange.what(signed.action) : String(body.type);
    const user =
      signed && signer
        ? (accountOf(world, signer, signed.action)?.address ?? signer)
        : typeof body.user === 'string'
          ? body.user.toLowerCase()
          : null;

    const aim = this.aimed({ what, isAction, user, body });
    const fault = aim ? (aim.fault ?? null) : pick(isAction ? mixed.actions : mixed.reads, a);
    let view: View | null = null;
    let answered = '';
    const tell = (why: Fault | 'limit' | null): void => {
      const asked = JSON.stringify(signed ? signed.action : body).slice(0, 600);
      const behindMs = view === null ? 0 : Math.max(0, world.now() - view.time);
      this.told.push({ n: this.asked, at: Date.now(), what, user, behindMs, fault: why, asked, answered: answered.slice(0, 600) });
      if (this.told.length > KEPT) this.told.splice(0, this.told.length - KEPT);
    };
    this.asked += 1;

    const counted = isAction ? `exchange:${what}` : what;
    const weight = isAction
      ? 1 + Math.floor((Array.isArray(signed?.action.orders) ? signed.action.orders.length : 1) / 40)
      : weightOf(what);
    const isAdmitted = !mixed.isLimited || this.limit.admits(weight, world.now());
    this.count(counted, { asked: 1, ...(isAdmitted ? { weight } : { refused: 1 }) });
    if (!isAdmitted) {
      tell('limit');
      return send(this.turnedAway());
    }
    const travels = !world.isManual;
    const long = travels && b < mixed.slow.often ? between(mixed.slow.ms, c) : 0;
    const travel = travels ? between(mixed.travelMs, c) : 0;
    const before = aim?.waitBeforeMs ?? (e < 0.5 ? long : Math.floor(travel / 2));
    if (before > 0) await sleep(before);
    aim?.meanwhile?.(world);

    if (fault === 'hangs') return tell(fault);
    if (fault === 'lost') {
      tell(fault);
      return void req.socket.destroy();
    }
    if (fault === '429' || fault === '500') {
      tell(fault);
      // Half of the time without the header: the features must manage either way.
      return send(
        fault === '429' ? this.turnedAway(f < 0.5 ? this.limit.retryAfterSeconds : null) : { status: 500, text: 'Internal Server Error' },
      );
    }

    let reply: Reply;
    if (signed && signer) {
      if (what === 'entry') this.shapeEntry(signed.action, { f, g, h });
      reply = json(this.exchange.perform(signed, signer));
    } else {
      view =
        aim?.asOf !== undefined
          ? asOf(world, aim.asOf)
          : aim?.behindMs !== undefined
            ? asOf(world, world.now() - aim.behindMs)
            : aim
              ? newest(world)
              : this.behind(this.server(f), g);
      const answer = fault === 'null' ? null : fault === 'unknown' ? unknown(what, info(world, view, body)) : info(world, view, body);
      const rows = rowsWeight(what, answer);
      this.count(counted, { weight: rows });
      if (mixed.isLimited) this.limit.add(rows, world.now());
      reply = answer === undefined ? UNREADABLE : json(answer, answer === null && fault !== 'null' ? 500 : 200);
    }
    // Written out before it travels: whatever happens on the way must not show in it.
    answered = reply.text;
    tell(fault);
    const after = aim?.waitAfterMs ?? (e < 0.5 ? travel : long + Math.ceil(travel / 2));
    if (after > 0) await sleep(after);
    if (fault === 'lost answer') return void req.socket.destroy();
    if (fault === '502') return send({ status: 502, text: PAGE });
    if (fault === 'cut') return send({ ...reply, text: reply.text.slice(0, Math.floor(reply.text.length / 2)) });
    send(reply);
  }

  /** By chance an entry fills only partly, or in several pieces. What a test ordered itself stays. */
  private shapeEntry(action: Record<string, unknown>, { f, g, h }: { f: number; g: number; h: number }): void {
    const { world, mixed } = this;
    const first = Array.isArray(action.orders) ? dictOf(action.orders[0]) : {};
    const market = world.markets[Number(first.a)];
    if (!market || world.next.fills !== null || world.next.pieces !== 1) return;
    if (f < mixed.partial) world.next.fills = cut((d(String(first.s)) * BigInt(1 + Math.floor(h * 98))) / 100n, market.szDecimals);
    if (g < mixed.pieces) world.next.pieces = 2 + Math.floor(h * 6);
  }

  // ---- for tests in another process ----

  /**
   * `POST /control` takes `{"do": [["deposit", "0x...", "1000"], ["marks", {"BTC": "51000"}], ["setMix", "rare"]]}`: names and values as above.
   * `GET /control/log?from=n`, `/control/told` and `/control/truth?user=0x...` give the log, the last requests and the truth.
   */
  private control(path: string, query: URLSearchParams, sent: string): Reply {
    if (path === '/control/log') return json(this.world.log.filter((x) => x.n > Number(query.get('from') ?? 0)));
    if (path === '/control/told') return json(this.told);
    if (path === '/control/truth') return json(this.truth(String(query.get('user'))));
    const answers: unknown[] = [];
    for (const [name, ...args] of JSON.parse(sent).do) {
      if (!REMOTE.some((known) => known === name)) throw new Error(`/control does not know "${name}"; it knows ${REMOTE.join(', ')}`);
      answers.push(Reflect.apply(Reflect.get(this, name), this, args) ?? null);
    }
    return json(answers);
  }
}
const REMOTE = [
  'setMix',
  'aim',
  'calm',
  'setRules',
  'deposit',
  'money',
  'marks',
  'book',
  'byHand',
  'fillPart',
  'setLeverage',
  'funding',
  'dropAgents',
  'ask',
  'truth',
] as const;

/** The venue answers, but says that it knows nothing of it. */
function unknown(what: string, answer: unknown): unknown {
  if (what === 'orderStatus') return { status: 'unknownOid' };
  return Array.isArray(answer) ? [] : answer;
}
