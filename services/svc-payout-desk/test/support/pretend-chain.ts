/* oxlint-disable typescript/no-explicit-any -- answers of a network are open JSON, and a test looks into them */
import { createServer, type IncomingMessage } from 'node:http';
import { CALM, Provider, Usdc, World, type Block } from '@intafaced/pretend-chain';
import {
  concat,
  createPublicClient,
  decodeAbiParameters,
  getContractAddress,
  hexToString,
  http,
  numberToHex,
  type Address,
  type Hex,
} from 'viem';
import { BLOCK_HASHES, LIST_CHECK, PAID_CHECK, SENT_CHECK } from '../../src/chain/artifact.js';
import { CHAIN, TOKEN, TOKEN_DOMAIN } from '../../src/chain/network.js';
import { localAccount, type LocalChain } from './local-chain.js';
import { PayoutDesk } from './pretend-desk.js';

const lower = <T extends string>(text: T): T => text.toLowerCase() as T;
const word = (value: bigint | number): Hex => numberToHex(value, { size: 32 });
interface Question {
  readonly id: number;
  readonly method: string;
  readonly params: readonly any[];
}

/**
 * The same as `startLocalChain`, without Foundry: a network in memory that speaks to the service over HTTP. **It is kinder than a real one,**
 * see "Two chains for the tests" in the README, so green here is no proof about fees, replaced blocks or the contract itself.
 */
export async function startPretendChain(options: { blockSeconds?: number } = {}): Promise<LocalChain> {
  const { blockMs, finalSeconds } = { blockMs: 2_000, finalSeconds: 28 };
  // Enough of a past for a final block, up to this moment.
  const past = 40;
  const world = new World({
    chainId: CHAIN.id,
    speed: { blockMs, finalSeconds },
    start: Math.floor(Date.now() / 1000) - (past * blockMs) / 1000,
  });
  const usdc = new Usdc(world, TOKEN, { name: TOKEN_DOMAIN.name, version: TOKEN_DOMAIN.version });
  const desk = world.add(new PayoutDesk(`0x${'de'.repeat(20)}`, TOKEN));
  await world.blocks(past);
  const provider = new Provider(world, CALM);
  const inner = await provider.listen();
  // Anvil makes a block for each transaction at once. The tests count on that, and turn it off where something has to wait.
  let automine = options.blockSeconds === undefined;

  /** Our own read-only code, which is sent along and never deployed. The pretend network cannot run it, so here is what it gives. */
  function codeOnly(data: Hex, from: Address, block: Block): Hex | null {
    const args = (code: Hex): Hex | null => (data.startsWith(code) ? `0x${data.slice(code.length)}` : null);
    const parent = world.chain.get(block.number - 1)!.hash;
    const list = args(LIST_CHECK.creationCode);
    if (list) {
      const [, who] = decodeAbiParameters([{ type: 'address' }, { type: 'address[]' }], list);
      const { blocked } = world.stateOf(usdc, block);
      return concat(who.map((a) => numberToHex((blocked.has(lower(a)) ? 1 : 0) + (world.contractAt(a) ? 2 : 0), { size: 1 })));
    }
    const hashes = args(BLOCK_HASHES.creationCode);
    if (hashes) {
      const [numbers] = decodeAbiParameters([{ type: 'uint256[]' }], hashes);
      return concat([word(numbers.length), ...numbers.map((n) => world.chain.get(Number(n))!.hash)]);
    }
    const paid = args(PAID_CHECK.creationCode);
    if (paid) {
      const [, firm, id] = decodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'bytes32' }], paid);
      return concat([word(block.number), parent, word(world.stateOf(desk, block).paid.has(`${lower(firm)}:${id}`) ? 1 : 0)]);
    }
    if (args(SENT_CHECK.creationCode) === null) return null;
    const nonce = BigInt(block.state.counts.get(lower(from)) ?? 0);
    return concat([word(block.number), parent, word(BigInt(getContractAddress({ from, nonce })))]);
  }
  /** The public test accounts, as an unlocked node has them: for the stand-in wallet of the pages. */
  const unlocked = Array.from({ length: 10 }, (_, i) => localAccount(i));
  const signer = (address: string) => {
    const found = unlocked.find((a) => lower(a.address) === lower(address));
    if (!found) throw new Error(`no account ${address}`);
    return found;
  };
  /** What we answer here. Undefined: the network does. */
  async function own({ method, params }: Question): Promise<unknown> {
    if (method === 'eth_accounts') return unlocked.map((a) => a.address);
    if (method === 'personal_sign') return signer(params[1]).signMessage({ message: hexToString(params[0]) });
    if (method === 'eth_signTypedData_v4') return signer(params[0]).signTypedData(JSON.parse(params[1]));
    if (method === 'eth_sendTransaction') {
      const hash = world.send({ from: signer(params[0].from).address, to: params[0].to, data: params[0].data });
      if (automine) await world.blocks(1);
      return hash;
    }
    if (method !== 'eth_call' || params[0].to) return undefined;
    const hash = params[1]?.blockHash as Hex | undefined;
    const block = hash === undefined ? world.newest : world.block(lower(hash));
    return block && world.chain.has(block) ? (codeOnly(params[0].data ?? params[0].input, params[0].from, block) ?? undefined) : undefined;
  }

  const read = async (req: IncomingMessage): Promise<string> => {
    let body = '';
    for await (const piece of req) body += String(piece);
    return body;
  };
  const server = createServer((req, res) => {
    // The pages of the local try-out ask from another address.
    const headers = {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type',
    };
    if (req.method === 'OPTIONS') return void res.writeHead(204, headers).end();
    void (async () => {
      const body = await read(req);
      const question = JSON.parse(body) as Question;
      const mine = await own(question);
      if (mine !== undefined) return res.writeHead(200, headers).end(JSON.stringify({ jsonrpc: '2.0', id: question.id, result: mine }));
      const answer = await fetch(inner, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(300_000),
      });
      const text = await answer.text();
      if (question.method === 'eth_sendRawTransaction' && automine) await world.blocks(1);
      return res.writeHead(answer.status, headers).end(text);
    })().catch((err: unknown) =>
      res.writeHead(200, headers).end(JSON.stringify({ jsonrpc: '2.0', id: 0, error: { code: -32000, message: String(err) } })),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const at = server.address();
  if (typeof at !== 'object' || at === null) throw new Error('the pretend network has no address');
  const url = `http://127.0.0.1:${at.port}`;
  const timer =
    options.blockSeconds === undefined
      ? undefined
      : setInterval(() => void world.blocks(1).catch(() => undefined), options.blockSeconds * 1_000);

  const reader = createPublicClient({ chain: CHAIN, transport: http(url), pollingInterval: 50, cacheTime: 0 });
  const client = Object.assign(reader, {
    mine: ({ blocks }: { blocks: number }) => world.blocks(blocks),
    setAutomine: async (on: boolean): Promise<void> => {
      automine = on;
      world.full = !on;
    },
    sendTransaction: async (tx: { account: { address: Address } | Address; to: Address; data?: Hex }): Promise<Hex> => {
      const from = typeof tx.account === 'string' ? tx.account : tx.account.address;
      const what = { to: tx.to, ...(tx.data ? { data: tx.data } : {}) };
      // A wallet asks first what it would cost, and one that would fail is not sent.
      await createPublicClient({ chain: CHAIN, transport: http(url) }).estimateGas({ account: from, ...what });
      const hash = world.send({ from, ...what });
      if (automine) await world.blocks(1);
      return hash;
    },
    increaseTime: ({ seconds }: { seconds: number }) => world.jump(seconds),
  });
  // Only what the tests that run on both chains use.
  const onlySome: any = client;
  return {
    url,
    finalAfter: Math.ceil((finalSeconds * 1000) / blockMs),
    client: onlySome,
    contract: desk.address,
    mint: async (to, units) => usdc.give(to, units),
    block: async (who) => usdc.block(who),
    unblock: async (who) => usdc.block(who, false),
    newSafe: () => Promise.reject(new Error('there is no Safe on the pretend network: this test needs Anvil')),
    stop: async () => {
      clearInterval(timer);
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await provider.close();
    },
  };
}
