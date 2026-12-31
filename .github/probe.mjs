// Takes blocks back while payments come in, and looks whether every block still has the one before it.
import { spawn } from 'node:child_process';

const port = 18000 + Math.floor(Math.random() * 2000);
const url = `http://127.0.0.1:${port}`;
const image = ['run', '--rm', '--network', 'host', '--entrypoint', 'anvil', 'ghcr.io/foundry-rs/foundry:v1.5.1'];
spawn('docker', [...image, '--port', String(port), '--chain-id', '84532', '--silent', '--slots-in-an-epoch', '4'], { stdio: 'ignore' });
const post = async (body) =>
  (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const rpc = async (method, ...params) => (await post({ jsonrpc: '2.0', id: 1, method, params })).result;
const nap = (ms) => new Promise((done) => setTimeout(done, ms));
for (;;) {
  const up = await rpc('eth_chainId').catch(() => null);
  if (up) break;
  await nap(100);
}
const [me, ...others] = await rpc('eth_accounts');
const people = others.slice(0, 8);
await rpc('anvil_mine', '0x14', '0x1');

const { HOW } = process.env;
const isQuiet = HOW === 'quiet';
const pay = (from) => ({ jsonrpc: '2.0', id: 9, method: 'eth_sendTransaction', params: [{ from, to: me, value: '0x1' }] });
const holes = [];
let tries = 0;
const end = Date.now() + 60_000;
while (Date.now() < end && holes.length < 20) {
  tries += 1;
  await rpc('anvil_mine', '0xc', '0x1');
  const depth = 1 + Math.floor(Math.random() * 4);
  const early = HOW.startsWith('early') ? people.map((from) => post([pay(from), pay(from)]).catch(() => null)) : [];
  const back = post([
    { jsonrpc: '2.0', id: 1, method: 'anvil_reorg', params: [depth, []] },
    { jsonrpc: '2.0', id: 2, method: 'anvil_dropAllTransactions', params: [] },
  ]);
  if (isQuiet) await back;
  const sent = [];
  for (let i = 0; i < 8; i++) sent.push(post([pay(people[i]), pay(people[i])]).catch(() => null));
  await Promise.all([back, ...early, ...sent]);
  await nap(20);
  let at = await rpc('eth_getBlockByNumber', 'latest', false);
  for (let i = 0; i < 40; i++) {
    const before = await rpc('eth_getBlockByHash', at.parentHash, false);
    const same = before === null ? null : await rpc('eth_getBlockByNumber', before.number, false);
    if (before === null || same?.hash !== before.hash) {
      const top = parseInt(await rpc('eth_blockNumber'));
      holes.push({ is: before === null ? 'gone' : 'another', tries, depth, top, at: parseInt(at.number) });
      break;
    }
    at = before;
  }
}
console.log(`FOUND ${JSON.stringify({ how: process.env.HOW, tries, holes: holes.length, first: holes.slice(0, 5) })}`);
process.exit(0);
