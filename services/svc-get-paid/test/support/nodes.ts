import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';

const callSchema = z.object({ id: z.unknown(), method: z.string(), params: z.array(z.unknown()).default([]) });
type Call = z.infer<typeof callSchema>;
/** What a node says about one payment. */
const ABOUT_PAYMENTS = new Set(['eth_getLogs', 'eth_getBlockByHash', 'eth_getTransactionReceipt']);
const ASKS_IF_USED = '0xe94a0102';
const blockSchema = z.object({ number: z.string() });
const receiptSchema = z.object({ logs: z.array(z.object({ topics: z.array(z.string()) }).passthrough()) }).passthrough();
/** `Transfer(address,address,uint256)`. */
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

/** One address with two nodes behind it, as a provider has it: the second one can be stuck on what it knew, or behind. */
export interface Nodes {
  readonly url: string;
  /** From now on the second one answers whatever is asked about payments, with what it has said before. */
  stuck: boolean;
  /** From now on the second one says what the newest and the final block are, and it is so many blocks behind. */
  behind: number;
  /** For this many latest readings the clock on the tag differs from the block. */
  early: number;
  /** From now on no receipt shows where the money went: the token's own line about a transfer is left out of it. */
  partial: boolean;
  /** From now on nobody hears whether a payment was used: that question fails. */
  mute: boolean;
  /** From now on whatever is asked about this gets no answer at all, and neither does what was asked in the same breath. Null: it answers everything. */
  silentOn: string | null;
  /** So often it has kept silent. */
  readonly kept: number;
  /** So often that question has failed. */
  readonly failed: number;
  /** So often a receipt was cut short that way. */
  readonly cut: number;
  /** So often somebody has asked for the newest or the final block. */
  readonly heads: number;
  /** The next call that has this in it waits until it is let go. */
  hold: (what: string) => { readonly asked: Promise<void>; readonly go: () => void };
  stop: () => void;
}
export async function nodesBefore(node: string): Promise<Nodes> {
  const known = new Map<string, unknown>();
  let held: { what: string; asked: () => void; gone: Promise<void> } | null = null;
  const at = {
    stuck: false,
    behind: 0,
    early: 0,
    partial: false,
    mute: false,
    silentOn: null as string | null,
    kept: 0,
    failed: 0,
    cut: 0,
    heads: 0,
  };
  /** The same question again, whichever block it is asked at. */
  const keyOf = ({ method, params }: Call): string | null => {
    if (ABOUT_PAYMENTS.has(method))
      return JSON.stringify([method, params], (k, v: unknown) => (/^(from|to)Block$/.test(k) ? undefined : v));
    const [asked] = params;
    const { data } = z
      .object({ data: z.string().default('') })
      .catch({ data: '' })
      .parse(asked);
    return method === 'eth_call' && data.startsWith(ASKS_IF_USED) ? data : null;
  };
  const ask = async (call: Call): Promise<object> => {
    const answer = await fetch(node, {
      method: 'POST',
      signal: AbortSignal.timeout(20_000),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', ...call }),
    });
    return z.record(z.string(), z.unknown()).parse(await answer.json());
  };
  const one = async (call: Call): Promise<object> => {
    if (held !== null && JSON.stringify(call).includes(held.what)) {
      const { asked, gone } = held;
      held = null;
      asked();
      await gone;
    }
    const key = keyOf(call);
    if (at.mute && key !== null && call.method === 'eth_call') {
      at.failed++;
      return { jsonrpc: '2.0', id: call.id, error: { code: -32_000, message: 'header not found' } };
    }
    if (key !== null && at.stuck && known.has(key)) return { jsonrpc: '2.0', id: call.id, result: known.get(key) };
    const answer = await ask(call);
    // One that says no has no result.
    const { result } = z.object({ result: z.unknown().optional() }).parse(answer);
    if (at.partial && call.method === 'eth_getTransactionReceipt' && result != null) {
      const { logs, ...receipt } = receiptSchema.parse(result);
      at.cut++;
      return { ...answer, result: { ...receipt, logs: logs.filter((l) => l.topics[0] !== TRANSFER) } };
    }
    if (key !== null && !at.stuck && result !== undefined) known.set(key, result);
    const head = call.method === 'eth_getBlockByNumber' && ['latest', 'finalized'].includes(String(call.params[0]));
    if (head) at.heads++;
    if (at.early > 0 && head && call.params[0] === 'latest') {
      at.early--;
      const block = z.object({ timestamp: z.string() }).passthrough().parse(result);
      const later = BigInt(block.timestamp) + 14n * 86_400n;
      return { ...answer, result: { ...block, timestamp: `0x${later.toString(16)}` } };
    }
    if (at.behind > 0 && head) {
      const number = BigInt(blockSchema.parse(result).number) - BigInt(at.behind);
      return ask({ ...call, params: [`0x${number.toString(16)}`, false] });
    }
    return answer;
  };
  const server = createServer((req, res) => {
    void (async () => {
      let text = '';
      for await (const some of req) text += String(some);
      if (at.silentOn !== null && text.toLowerCase().includes(at.silentOn)) {
        at.kept++;
        return;
      }
      const asked: unknown = JSON.parse(text);
      const answer = Array.isArray(asked)
        ? await Promise.all(z.array(callSchema).parse(asked).map(one))
        : await one(callSchema.parse(asked));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
    })().catch(() => res.writeHead(500).end());
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const { port } = server.address() as AddressInfo;
  return Object.assign(at, {
    url: `http://127.0.0.1:${port}`,
    hold: (what: string) => {
      let [asked, go] = [() => undefined as void, () => undefined as void];
      const wasAsked = new Promise<void>((done) => (asked = done));
      const gone = new Promise<void>((done) => (go = done));
      held = { what, asked, gone };
      return { asked: wasAsked, go };
    },
    stop: () => {
      server.close();
      server.closeAllConnections();
    },
  });
}
