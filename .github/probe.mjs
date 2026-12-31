import { spawn } from 'node:child_process';
const port = 18000 + Math.floor(Math.random() * 2000),
  url = `http://127.0.0.1:${port}`;
const extra = process.argv.slice(3);
const c = spawn(process.env.ANVIL, ['--port', String(port), '--chain-id', '84532', '--silent', '--slots-in-an-epoch', '4', ...extra], {
  stdio: 'ignore',
});
process.on('exit', () => c.kill('SIGKILL'));
let id = 0;
const rpc = async (method, ...params) => {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  }).then((x) => x.json());
  if (r.error) throw new Error(method + ' ' + JSON.stringify(r.error));
  return r.result;
};
for (;;) {
  try {
    await rpc('eth_chainId');
    break;
  } catch {
    await new Promise((r) => setTimeout(r, 50));
  }
}
const [me, you] = await rpc('eth_accounts');
await rpc('anvil_mine', '0xa', '0x1');
const end = Date.now() + Number(process.argv[2]) * 1000;
let bad = 0,
  steps = 0,
  made = 10,
  reorgs = 0,
  firstAt = null,
  slow = 0;
const kinds = {};
const check = async (tag, after) => {
  const b = await rpc('eth_getBlockByNumber', tag, false);
  const t = Date.now();
  try {
    await rpc('eth_getBalance', me, { blockHash: b.hash, requireCanonical: true });
  } catch (e) {
    bad++;
    firstAt ??= `${after} at ${parseInt(b.number)} (${tag}), ${made} made, ${reorgs} reorgs: ${e.message}`;
    kinds[`${tag} after ${after}`] = (kinds[`${tag} after ${after}`] ?? 0) + 1;
  }
  slow = Math.max(slow, Date.now() - t);
};
while (Date.now() < end && bad < 50) {
  const r = Math.random();
  let what;
  if (r < 0.4) {
    what = 'send';
    await rpc('eth_sendTransaction', { from: me, to: you, value: '0x1' });
    made++;
  } else if (r < 0.6) {
    what = 'mine';
    const n = 1 + Math.floor(Math.random() * 12);
    await rpc('anvil_mine', '0x' + n.toString(16), '0x1');
    made += n;
  } else if (r < 0.7) {
    what = 'wait';
    await rpc('evm_increaseTime', 86400);
    await rpc('anvil_mine', '0x1');
    made++;
  } else if (r < 0.9) {
    what = 'reorg';
    const d = 1 + Math.floor(Math.random() * 4);
    await rpc('anvil_reorg', d, []);
    await rpc('anvil_dropAllTransactions');
    reorgs++;
    made += d;
  } else continue;
  steps++;
  await check('latest', what);
  await check('finalized', what);
}
console.log(
  JSON.stringify({ extra, steps, made, reorgs, bad, firstAt, kinds, slow, height: parseInt(await rpc('eth_blockNumber')) }, null, 1),
);
process.exit(0);
