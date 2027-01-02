import { createServer, type Server } from 'node:http';
import { z } from 'zod';
import { freePort } from './postgres.js';

const asked = z.object({ id: z.unknown(), method: z.string(), params: z.array(z.unknown()).default([]) }).loose();
type Asked = z.infer<typeof asked>;
const said = z.object({ id: z.unknown(), result: z.unknown().optional() }).loose();
const block = z.object({ baseFeePerGas: z.string() }).loose();
const raw = z.custom<`0x${string}`>((one) => typeof one === 'string' && one.startsWith('0x'));

/**
 * The network as the service sees it while its fee rises. Anvil throws away what offers too little, and a real network leaves it lying there. So the pool is
 * Anvil's own, which takes one in the place of another by its own rules, and only what the newest blocks say of the fee comes from here.
 */
export class FeeLine {
  /** What one unit of work costs now. Null: what Anvil says. */
  fee: bigint | null = null;
  /** The service makes blocks itself on a practice network. False: they come only when the test wants one. */
  makesBlocks = true;
  /** Everything that was handed in, in order, and whether the network took it. */
  readonly handedIn: { readonly raw: `0x${string}`; readonly took: boolean }[] = [];
  /** Of whatever is handed in from now on: it gets there and nobody hears it, or it never gets there and nobody hears that either. */
  loses: 'answer' | 'question' | null = null;
  private constructor(
    readonly url: string,
    private readonly server: Server,
  ) {}

  static async to(there: string): Promise<FeeLine> {
    const server = createServer((req, res) => {
      void (async () => {
        let text = '';
        for await (const more of req.setEncoding('utf8')) text += more;
        const all = z.array(asked).parse([JSON.parse(text)].flat());
        const hands = all.some((one) => one.method === 'eth_sendRawTransaction');
        if (hands && line.loses === 'question') return void res.destroy();
        const isHeld = ({ method }: Asked): boolean => !line.makesBlocks && method.endsWith('_mine');
        const answer = await fetch(there, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(all.map((one) => (isHeld(one) ? { ...one, method: 'eth_chainId', params: [] } : one))),
          signal: AbortSignal.timeout(10_000),
        });
        const answers = z.array(said).parse(await answer.json());
        const out = answers.map((one, i) => {
          const question = all[i];
          if (question === undefined) return one;
          if (isHeld(question)) return { ...one, result: null };
          if (question.method === 'eth_sendRawTransaction')
            line.handedIn.push({ raw: raw.parse(question.params[0]), took: one.result !== undefined });
          const isNewest = question.method === 'eth_getBlockByNumber' && question.params[0] === 'latest';
          return isNewest && line.fee !== null
            ? { ...one, result: { ...block.parse(one.result), baseFeePerGas: `0x${line.fee.toString(16)}` } }
            : one;
        });
        if (hands && line.loses === 'answer') return void res.destroy();
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(text.startsWith('[') ? out : out[0]));
      })().catch(() => res.destroy());
    });
    const port = await freePort();
    const line = new FeeLine(`http://127.0.0.1:${port}`, server);
    await new Promise<void>((ready) => server.listen(port, '127.0.0.1', ready));
    return line;
  }
  close(): void {
    this.server.closeAllConnections();
    this.server.close();
  }
}
