import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { freePort } from '@intafaced/feature-test-kit';
import { SAVINGS_ABI } from '@intafaced/savings-pool';
import { decodeFunctionData, getAbiItem, keccak256, parseTransaction, toFunctionSelector, toHex, type Address, type Hex } from 'viem';

type Method = 'eth_call' | 'eth_getCode' | 'eth_getBlockByNumber' | 'eth_estimateGas' | 'eth_sendRawTransaction';
interface Stop {
  /** Once a call like this has come in, and hasn't got further. */
  readonly here: Promise<void>;
  /** `asOfNow`: asked about one block, the network answers by what it has now, as our practice network can while it makes the next one. */
  readonly goOn: (how?: 'asOfNow') => void;
}
interface Asked {
  readonly method?: unknown;
  readonly params?: readonly unknown[];
}
type How = 'asOfNow' | undefined;

/** How a call of our contract begins. */
export const beginOf = (name: 'putIn' | 'bringBack' | 'bringAll' | 'broughtBack'): Hex =>
  toFunctionSelector(getAbiItem({ abi: SAVINGS_ABI, name }));

/**
 * What only a move for this person has in it, and with `units` only one of exactly so much. An earlier test's people still have moves of their own. Held up
 * instead, such a move takes along what the service asks in the same moment, and then it sees nothing until it gives up.
 */
export const only = (who: { readonly wallet: { readonly address: Address } }, units?: bigint): readonly Hex[] => [
  who.wallet.address,
  ...(units === undefined ? [] : [toHex(units, { size: 32 })]),
];

/** Money that the service handed to the network to be moved: whose, which way, and when. */
export interface Handed {
  readonly who: Address;
  readonly way: 'in' | 'out';
  readonly tx: Hex;
  readonly at: number;
  /** Its place in our line. */
  readonly number: number;
  /** What it offers at most for one unit of work. */
  readonly most: bigint;
  readonly raw: Hex;
}
function handedOf(raw: Hex): Handed | null {
  const { data, nonce = 0, maxFeePerGas = 0n } = parseTransaction(raw);
  if (data === undefined || !(['putIn', 'bringBack', 'bringAll'] as const).some((name) => data.startsWith(beginOf(name)))) return null;
  const said = decodeFunctionData({ abi: SAVINGS_ABI, data });
  if (said.functionName !== 'putIn' && said.functionName !== 'bringBack' && said.functionName !== 'bringAll') return null;
  const [plan] = said.args;
  return {
    who: plan.person,
    way: said.functionName === 'putIn' ? 'in' : 'out',
    tx: keccak256(raw),
    at: Date.now(),
    number: nonce,
    most: maxFeePerGas,
    raw,
  };
}

/** The way from the service to the network, where a test can hold up one call at an exact moment, or let the newest block say a wrong time. */
export class Line {
  private readonly stops: { method: Method; data: readonly string[]; came: () => void; until: Promise<How>; goOn: Stop['goOn'] }[] = [];
  /** So many seconds more than the truth, for the newest block alone. */
  ahead = 0n;
  /**
   * What the newest block says a unit of work costs. Anvil throws away what offers too little, and a real network leaves it lying there. So only the word
   * about the fee comes from here, and the line that waits is Anvil's own. Null: what Anvil says.
   */
  fee: bigint | null = null;
  /** The node that answers doesn't know what was handed in and is in no block yet, as another one than we handed it to. */
  isBlind = false;
  /** Blocks of which the node no longer says what lay anywhere, by their hash or number, as our practice network does with every start. */
  readonly forgotten = new Set<string>();
  readonly handed: Handed[] = [];
  private readonly server: Server;
  private constructor(
    private readonly network: string,
    readonly url: string,
  ) {
    this.server = createServer((req, res) => {
      void this.answer(req, res).catch(() => res.destroy());
    });
  }
  static async to(network: string): Promise<Line> {
    const port = await freePort();
    const line = new Line(network, `http://127.0.0.1:${port}`);
    await new Promise<void>((ready) => line.server.listen(port, '127.0.0.1', ready));
    return line;
  }
  /**
   * Holds up the next call of this kind that has all of `data` in it. The service gives up waiting after a while and asks again: then that one is held in
   * its place, however slow the machine is.
   */
  stopAt(method: Method, ...data: readonly string[]): Stop {
    let came = (): void => undefined;
    let goOn: Stop['goOn'] = () => undefined;
    const here = new Promise<void>((ready) => (came = ready));
    const until = new Promise<How>((ready) => (goOn = ready));
    this.stops.push({ method, data: data.map((one) => one.replace(/^0x/, '').toLowerCase()), came, until, goOn });
    return { here, goOn };
  }
  clear(): void {
    this.ahead = 0n;
    this.fee = null;
    this.isBlind = false;
    this.forgotten.clear();
    for (const stop of this.stops.splice(0)) stop.goOn();
  }
  end(): void {
    this.clear();
    this.server.close();
    this.server.closeAllConnections();
  }
  private async answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(Buffer.from(part as Uint8Array));
    const asked: unknown = JSON.parse(Buffer.concat(parts).toString('utf8'));
    const all = (Array.isArray(asked) ? asked : [asked]) as Asked[];
    const answers = await Promise.all(all.map((one) => this.one(one, res)));
    res.setHeader('content-type', 'application/json').end(JSON.stringify(Array.isArray(asked) ? answers : answers[0]));
  }
  private async send(asked: unknown): Promise<unknown> {
    const answer = await fetch(this.network, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(asked),
      signal: AbortSignal.timeout(20_000),
    });
    return answer.json();
  }
  private async one(asked: Asked, res: ServerResponse): Promise<unknown> {
    const words = JSON.stringify(asked.params ?? []).toLowerCase();
    const at = this.stops.findIndex((stop) => stop.method === asked.method && stop.data.every((one) => words.includes(one)));
    let its = asked;
    if (at >= 0) {
      const [stop] = this.stops.splice(at, 1);
      stop?.came();
      const left = new Promise<'left'>((ready) => res.once('close', () => ready('left')));
      const how = await Promise.race([stop?.until, left]);
      if (how === 'left') {
        if (stop !== undefined) this.stops.push(stop);
        throw new Error('nobody waits for this answer any more');
      }
      if (how === 'asOfNow') its = { ...asked, params: [asked.params?.[0], 'latest'] };
    }
    if (asked.method === 'eth_sendRawTransaction') {
      const one = handedOf(asked.params?.[0] as Hex);
      if (one !== null) this.handed.push(one);
    }
    if ((asked.method === 'eth_call' || asked.method === 'eth_getCode') && [...this.forgotten].some((one) => words.includes(`"${one}"`)))
      return {
        jsonrpc: '2.0',
        id: (asked as { id?: unknown }).id,
        error: { code: -32602, message: 'BlockOutOfRangeError: no state of it' },
      };
    const last = asked.method === 'eth_getLogs' ? (asked.params?.[0] as { toBlock?: string } | undefined)?.toBlock : undefined;
    if (last?.startsWith('0x')) {
      // As the beta's network (Anvil 1.9) does. The one that the tests run on (1.5) answers this all the same.
      const newest = BigInt(
        ((await this.send({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] })) as { result: string }).result,
      );
      const message = `BlockOutOfRangeError: block height is ${newest} but requested was ${BigInt(last)}`;
      if (BigInt(last) > newest) return { jsonrpc: '2.0', id: (asked as { id?: unknown }).id, error: { code: -32602, message } };
    }
    const said = (await this.send(its)) as { result?: { timestamp?: string } };
    if (this.isBlind && asked.method === 'eth_getTransactionByHash') return { ...said, result: null };
    const time = said.result?.timestamp;
    if (asked.method !== 'eth_getBlockByNumber' || asked.params?.[0] !== 'latest' || time === undefined) return said;
    const wrongTime = this.ahead === 0n ? {} : { timestamp: toHex(BigInt(time) + this.ahead) };
    return { ...said, result: { ...said.result, ...wrongTime, ...(this.fee === null ? {} : { baseFeePerGas: toHex(this.fee) }) } };
  }
}
