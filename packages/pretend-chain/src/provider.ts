import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { Dice } from './dice.js';
import { PretendNode, RpcError, type NodeOptions } from './node.js';
import { secondOf, type World } from './world.js';
import { sure } from '@intafaced/feature-kit';
import { textIn } from './asked.js';

/** One question to the address. `nth`: how often this very question was asked before. */
export interface Question {
  readonly n: number;
  readonly method: string;
  readonly params: readonly unknown[];
  readonly nth: number;
}
/**
 * What goes wrong on the way.
 *
 * - `error`: 502 or 503. `cut`: half an answer. `dropped`: the line is closed without one.
 * - `lost`: "header not found". `null`: there is no such block, transaction or receipt, though there is.
 * - `noLogs`, `halfLogs`: logs are left out, and nothing says so. All else in the answer is right.
 */
export type Fault = 'error' | 'cut' | 'dropped' | 'lost' | 'null' | 'noLogs' | 'halfLogs';
const FAULTS: readonly Fault[] = ['error', 'cut', 'dropped', 'lost', 'null', 'noLogs', 'halfLogs'];

/** Which node answers a question, and what goes wrong with it. */
export interface Fate {
  readonly node: string;
  readonly fault: Fault | null;
}
export interface Limits {
  /** Questions a second, every one in a packet counted. */
  readonly perSecond?: number;
  /** So many may come at once after a quiet time. As many as in a second if nothing is said. */
  readonly burst?: number;
  /** Whose seconds. `wall`: real ones, the one thing here that is not the same twice. `world`: the pretend network's. */
  readonly clock?: 'wall' | 'world';
  /** Of a packet over the limit: every question too many gets an error, or the whole packet a 429. */
  readonly packet?: 'each' | 'whole';
  /** Questions in one packet at the most. */
  readonly inPacket?: number;
  /** Blocks in one question for logs at the most. */
  readonly logBlocks?: number;
}
export interface ProviderOptions {
  readonly nodes: readonly NodeOptions[];
  /** What the answers depend on, together with the question. The world's own chance is another one. */
  readonly seed?: number | string;
  /** Chance of each fault for one question. For `null`, `noLogs` and `halfLogs`: one for which it can happen. */
  readonly faults?: Readonly<Partial<Record<Fault, number>>>;
  /** With this chance one node answers everything for so many seconds of the network, as when a client keeps its connection. */
  readonly spells?: { readonly chance: number; readonly seconds: number };
  /** The first so many questions go to this node: a service that starts and looks at a bad one first. */
  readonly first?: { readonly questions: number; readonly node: string };
  /** The chance that an answer is late, and by how many real milliseconds. */
  readonly late?: { readonly chance: number; readonly ms: number };
  /** The chance that the answers of a packet come in another order, and that one of them is not there. Only over HTTP. */
  readonly shuffled?: number;
  readonly gap?: number;
  readonly limits?: Limits;
  /** Fates of an earlier run, from `provider.fates()`. What isn't in it goes by the seed. */
  readonly again?: Readonly<Record<string, Fate>>;
}
/** A question and what came of it. `answer` is cut short. */
export interface Line extends Question, Fate {
  /** The network's second, and its newest block, when it was asked. */
  readonly second: number;
  readonly newest: number;
  answer: string;
}

/** The way to the node failed: no answer of a node at all. */
export class WayError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
const CAN_BE_NULL = new Set([
  'eth_getBlockByNumber',
  'eth_getBlockByHash',
  'eth_getTransactionReceipt',
  'eth_getTransactionByHash',
  'eth_getBlockReceipts',
]);
const NEEDS_A_BLOCK = new Set([
  'eth_call',
  'eth_estimateGas',
  'eth_getCode',
  'eth_getBalance',
  'eth_getStorageAt',
  'eth_getTransactionCount',
  'eth_getLogs',
]);
const isSending = (method: string): boolean => method === 'eth_sendRawTransaction';
const TOO_MANY = 'Too many requests';

/**
 * One address with several nodes behind it. Every question may go to another one, so two answers need not fit together.
 *
 * Which node answers and what goes wrong follows from the seed, the question and how often it was asked before, and never from the time.
 * So the same test asks and hears the same, also when its questions overtake each other.
 */
export class Provider {
  readonly nodes: PretendNode[];
  readonly transcript: Line[] = [];
  /**
   * Decides instead of chance: gives a node, a fault or both for the questions it cares about, and nothing for the rest.
   */
  aim: ((question: Question) => Partial<Fate> | undefined | void) | null = null;
  /** Answers a question itself, in place of every node: one that answers out of two blocks at once isn't among them. Nothing: the nodes answer. */
  instead: ((question: Question) => Promise<unknown> | undefined) | null = null;
  /** Runs before a question is answered: replace blocks here, and a reading has one half from before and one from after. */
  onQuestion: ((question: Question) => void | Promise<void>) | null = null;
  /** Nothing goes wrong and only sound nodes answer. For the end of a test: now all must come right. */
  calm = false;
  /** Questions over the limit. They are in no other count, so that what the others hear doesn't depend on the clock. */
  refused = 0;
  private readonly asked = new Map<string, number>();
  private count = 0;
  private spare: number;
  private filled: number;
  private server: Server | null = null;

  constructor(
    readonly world: World,
    readonly options: ProviderOptions,
  ) {
    if (options.nodes.length === 0) throw new Error('an address needs a node');
    this.nodes = options.nodes.map((n) => new PretendNode(world, n));
    this.spare = this.room;
    this.filled = this.now();
  }
  private get room(): number {
    const { perSecond = Infinity, burst } = this.options.limits ?? {};
    return burst ?? perSecond;
  }
  private now = (): number => (this.options.limits?.clock === 'world' ? this.world.ms : Date.now());
  node(name: string): PretendNode {
    const found = this.nodes.find((n) => n.options.name === name);
    if (!found) throw new Error(`there is no node "${name}"`);
    return found;
  }
  /** How many questions there were, for measuring. */
  get questions(): number {
    return this.count;
  }

  // ------------------------------------------------------------------ what becomes of a question

  private question(method: string, params: readonly unknown[]): { question: Question; key: string } {
    const text = `${method} ${JSON.stringify(params)}`;
    const nth = this.asked.get(text) ?? 0;
    this.asked.set(text, nth + 1);
    return { question: { n: this.count++, method, params, nth }, key: `${text} #${nth}` };
  }
  private fate(question: Question, key: string): Fate {
    const { options, world } = this;
    const again = options.again?.[key];
    if (again) return again;
    const dice = new Dice(`${options.seed ?? 1}|${key}`);
    const { spells, first } = options;
    const nodes = this.calm ? this.nodes.filter((n) => n.options.kind === 'fine' && !n.options.loses && !n.options.logsBehind) : this.nodes;
    if (nodes.length === 0) throw new Error('calm needs a sound node');
    const pick = (d: Dice): string => d.byWeight(nodes, (n) => n.options.weight ?? 1).options.name;
    let node = pick(dice);
    if (!this.calm && spells) {
      const spell = new Dice(`${options.seed ?? 1}|spell ${Math.floor(world.seconds / spells.seconds)}`);
      if (spell.chance(spells.chance)) node = pick(spell);
    }
    if (!this.calm && first && question.n < first.questions) node = first.node;
    let fault: Fault | null = null;
    // Every chance is drawn, whether it counts or not: another chance for one fault leaves the others as they are.
    for (const f of FAULTS) if (dice.chance(options.faults?.[f] ?? 0) && fits(f, question.method)) fault ??= f;
    if (this.calm) fault = null;
    const aimed = this.aim?.(question);
    return aimed ? { node: aimed.node ?? node, fault: aimed.fault === undefined ? fault : aimed.fault } : { node, fault };
  }
  /** Whether there is room for one more question. */
  private hasRoom(): boolean {
    const perSecond = this.options.limits?.perSecond;
    if (perSecond === undefined || this.calm) return true;
    const now = this.now();
    this.spare = Math.min(this.room, this.spare + ((now - this.filled) / 1000) * perSecond);
    this.filled = now;
    if (this.spare < 1) {
      this.refused++;
      return false;
    }
    this.spare--;
    return true;
  }

  private async answer(question: Question, key: string, inPacket: boolean): Promise<unknown> {
    const { method, params } = question;
    await this.onQuestion?.(question);
    const other = this.instead?.(question);
    if (other !== undefined) return other;
    const fate = this.fate(question, key);
    const { world, options } = this;
    const line: Line = { ...question, ...fate, second: secondOf(world.newest), newest: world.newest.number, answer: '' };
    this.transcript.push(line);
    const dice = new Dice(`${options.seed ?? 1}|${key}|how`);
    if (!this.calm && options.late && dice.chance(options.late.chance)) await new Promise((r) => setTimeout(r, sure(options.late).ms));
    try {
      // Of a whole packet these are decided once, before.
      const fault = inPacket && fate.fault && ON_THE_WAY.has(fate.fault) ? null : fate.fault;
      // What was sent may have arrived all the same. The one who sent it doesn't know.
      if (fault && ON_THE_WAY.has(fault)) {
        if (isSending(method) && dice.chance(0.5))
          await this.node(fate.node)
            .answer(method, params)
            .catch(() => undefined);
        throw onTheWay(fault, dice);
      }
      if (fault === 'lost') throw new RpcError(-32000, 'header not found');
      const { logBlocks } = options.limits ?? {};
      if (method === 'eth_getLogs' && logBlocks !== undefined) tooWide(params[0], logBlocks, this.world.newest.number);
      let answer = await this.node(fate.node).answer(method, params);
      if (fault === 'null') answer = null;
      if ((fault === 'noLogs' || fault === 'halfLogs') && Array.isArray(answer))
        answer = answer.filter(() => fault === 'halfLogs' && dice.chance(0.5));
      // Whoever changes an answer must not change the network.
      const own: unknown = answer === undefined ? null : JSON.parse(JSON.stringify(answer));
      line.answer = short(method, own);
      return own;
    } catch (err) {
      line.answer = `! ${err instanceof Error ? err.message : String(err)}`;
      throw err;
    }
  }

  /** For a client in the same process: `custom({ request: provider.request }, { retryCount: 0 })` in viem. */
  request = async ({ method, params }: { method: string; params?: unknown }): Promise<unknown> => {
    if (!this.hasRoom()) throw new WayError(429, TOO_MANY);
    const { question, key } = this.question(method, Array.isArray(params) ? params : []);
    return this.answer(question, key, false);
  };

  // ------------------------------------------------------------------ over HTTP

  /** Listens on a free port of this computer, and says where. */
  async listen(port = 0): Promise<string> {
    if (this.server) throw new Error('it listens already');
    this.server = createServer((req, res) => void this.handle(req, res).catch(() => res.destroy()));
    await new Promise<void>((resolve, reject) => sure(this.server).once('error', reject).listen(port, '127.0.0.1', resolve));
    return `http://127.0.0.1:${portOf(this.server)}`;
  }
  async close(): Promise<void> {
    const { server } = this;
    this.server = null;
    if (!server) return;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const open = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'POST, OPTIONS',
    };
    if (req.method === 'OPTIONS') return void res.writeHead(204, open).end();
    let text = '';
    for await (const part of req) text += part;
    type Asked = { id: unknown; method: string; params?: unknown[] };
    const body: Asked | Asked[] = JSON.parse(text);
    const say = (status: number, what: unknown) =>
      void res.writeHead(status, { ...open, 'content-type': 'application/json' }).end(JSON.stringify(what));
    const refusal = (id: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
    const list = [body].flat();
    const { limits = {}, shuffled = 0, gap = 0 } = this.options;
    if (Array.isArray(body) && limits.inPacket !== undefined && list.length > limits.inPacket)
      return say(400, refusal(null, -32600, `batch too large: ${list.length}, at most ${limits.inPacket}`));

    const room = list.map(() => this.hasRoom());
    if (room.includes(false) && (!Array.isArray(body) || limits.packet === 'whole')) return say(429, refusal(null, -32005, TOO_MANY));
    const asked = list.map((q, i) => (room[i] ? { id: q.id, ...this.question(q.method, q.params ?? []) } : { id: q.id, question: null }));

    const head = asked.find((q) => q.question !== null);
    const dice = new Dice(`${this.options.seed ?? 1}|${head?.key}|packet of ${asked.length}`);
    const whole = Array.isArray(body) && head ? this.fate(head.question, head.key).fault : null;
    if (whole && ON_THE_WAY.has(whole)) {
      // Some of it may have been done all the same.
      await Promise.all(
        asked.map((q) => (q.question && isSending(q.question.method) ? this.answer(q.question, q.key, true).catch(() => undefined) : null)),
      );
      return this.fail(res, onTheWay(whole, dice), open);
    }
    const answered: unknown[] = await Promise.all<unknown>(
      asked.map(async (q) => {
        const { id } = q;
        if (q.question === null) return refusal(id, -32005, TOO_MANY);
        try {
          return { jsonrpc: '2.0', id, result: await this.answer(q.question, q.key, Array.isArray(body)) };
        } catch (err) {
          if (err instanceof WayError) return err;
          if (!(err instanceof RpcError)) throw err;
          return {
            jsonrpc: '2.0',
            id,
            error: { code: err.code, message: err.message, ...(err.data === undefined ? {} : { data: err.data }) },
          };
        }
      }),
    ).catch((err: unknown) => {
      // A mistake in a test or in a contract that was plugged in must not look like one of the network.
      process.stderr.write(`[pretend-chain] ${err instanceof Error ? err.stack : String(err)}\n`);
      return [new WayError(500, String(err))];
    });
    const failed = answered.find((a): a is WayError => a instanceof WayError);
    if (failed) return this.fail(res, failed, open);
    if (!Array.isArray(body)) return say(200, answered[0]);
    if (!this.calm && dice.chance(gap)) answered.splice(dice.whole(0, answered.length - 1), 1);
    if (!this.calm && dice.chance(shuffled))
      for (let i = answered.length - 1; i > 0; i--) answered.push(sure(answered.splice(dice.whole(0, i), 1)[0]));
    say(200, answered);
  }
  private fail(res: ServerResponse, err: WayError, headers: Record<string, string>): void {
    if (err.status === 0) return void res.destroy();
    if (err.status === 200)
      return void res.writeHead(200, { ...headers, 'content-type': 'application/json' }).end('{"jsonrpc":"2.0","id":1,"resu');
    res.writeHead(err.status, { ...headers, 'content-type': 'text/html' }).end(`<html><body><h1>${err.message}</h1></body></html>`);
  }

  // ------------------------------------------------------------------ to read afterwards

  /** What became of every question, to give to another run as `again`. */
  fates(): Record<string, Fate> {
    const fates: Record<string, Fate> = {};
    const seen = new Map<string, number>();
    for (const { method, params, nth, node, fault } of this.transcript) {
      const text = `${method} ${JSON.stringify(params)}`;
      seen.set(text, nth);
      fates[`${text} #${nth}`] = { node, fault };
    }
    return fates;
  }
  /** The last questions and answers, one to a line: which node said what. */
  told(last = 60): string {
    return this.transcript
      .slice(-last)
      .map(
        (l) =>
          `${l.n} [${l.second}, block ${l.newest}] ${l.node}${l.fault ? ` (${l.fault})` : ''}: ${l.method} ${JSON.stringify(l.params).slice(0, 160)} -> ${l.answer}`,
      )
      .join('\n');
  }
}

const ON_THE_WAY = new Set<Fault>(['error', 'cut', 'dropped']);
/** Which questions a fault can happen to. */
function fits(fault: Fault, method: string): boolean {
  if (fault === 'null') return CAN_BE_NULL.has(method);
  if (fault === 'lost') return NEEDS_A_BLOCK.has(method);
  if (fault === 'noLogs' || fault === 'halfLogs') return method === 'eth_getLogs';
  return true;
}
function onTheWay(fault: Fault, dice: Dice): WayError {
  if (fault === 'cut') return new WayError(200, 'Unexpected end of JSON input');
  if (fault === 'dropped') return new WayError(0, 'socket hang up');
  return dice.chance(0.5) ? new WayError(502, 'Bad Gateway') : new WayError(503, 'Service Unavailable');
}
function portOf(server: Server): number {
  const at = server.address();
  if (at === null || typeof at === 'string') throw new Error('it does not listen on a port');
  return at.port;
}
function tooWide(filter: unknown, most: number, newest: number): void {
  const number = (tag: string | undefined): number => (tag?.startsWith('0x') ? Number(BigInt(tag)) : newest);
  if (number(textIn(filter, 'toBlock')) - number(textIn(filter, 'fromBlock')) >= most)
    throw new RpcError(-32000, `exceed maximum block range: ${most}`);
}
function short(method: string, answer: unknown): string {
  if (answer === null) return 'null';
  if (Array.isArray(answer)) return `${answer.length} of them`;
  if (typeof answer !== 'object') return String(answer).slice(0, 80);
  const [hash, blockHash, status] = [textIn(answer, 'hash'), textIn(answer, 'blockHash'), textIn(answer, 'status')];
  const at = textIn(answer, 'number') ?? textIn(answer, 'blockNumber');
  return `${method.includes('Block') ? 'block' : 'in block'} ${at ? Number(BigInt(at)) : 'none'} ${(method.includes('Block') ? hash : blockHash)?.slice(0, 10) ?? ''}${status ? ` ${status}` : ''}`;
}
