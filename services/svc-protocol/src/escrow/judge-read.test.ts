import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { createPublicClient, encodeAbiParameters, http, type Address } from 'viem';
import { escrowStatus } from './sovereign.js';

const ESCROW = '0x00000000000000000000000000000000000000e1' as Address;
const JUDGE = '0x00000000000000000000000000000000000000a2' as Address;
const OTHER = '0x00000000000000000000000000000000000000b3' as Address;

let server: Server | null = null;
afterEach(async () => {
  const s = server;
  server = null;
  if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
});

/** The escrow's state as the service reads it from a node that answers every call the same way. */
async function readWith(answer: (res: ServerResponse, id: number) => void) {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => answer(res, (JSON.parse(raw) as { id: number }).id));
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const chain = createPublicClient({ transport: http(url, { retryCount: 0, timeout: 500 }) });
  return escrowStatus(chain, { chainId: 84532, escrow: ESCROW, judge: JUDGE, mainnet: false });
}
const says = (body: object) => (res: ServerResponse, id: number) => {
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ jsonrpc: '2.0', id, ...body }));
};
const serves = (escrow: Address) => says({ result: encodeAbiParameters([{ type: 'address' }], [escrow]) });
const unset = { testnet: { judge: null, blocker: 'protocol.escrow_judge_unset' } };

it('names the judge only when the judge contract itself says it serves this escrow', async () => {
  expect(await readWith(serves(ESCROW))).toMatchObject({ testnet: { judge: expect.stringMatching(/a2$/i), blocker: null } });
});

it.each([
  ['serves another escrow', serves(OTHER)],
  ['has no code', says({ result: '0x' })],
  ['refuses the call', says({ error: { code: 3, message: 'execution reverted', data: '0x' } })],
])('a judge that %s is no judge', async (_name, answer) => {
  expect(await readWith(answer)).toMatchObject(unset);
});

// Catches: a sick node read as "this escrow has no judge", which would refuse every deal for a reason that isn't true.
it.each([
  ['an internal error that speaks of a revert', says({ error: { code: -32603, message: 'execution reverted' } })],
  [
    'a gateway page that speaks of a revert',
    (res: ServerResponse) => {
      res.statusCode = 503;
      res.end('execution reverted');
    },
  ],
  ['no answer in time', () => undefined],
])('%s is the node failing, never a missing judge', async (_name, answer) => {
  await expect(readWith(answer)).rejects.toThrow();
});
