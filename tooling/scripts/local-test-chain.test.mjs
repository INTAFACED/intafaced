import assert from 'node:assert/strict';
import { test } from 'node:test';
import { anvilArgs, installTestBridge } from './local-test-chain.mjs';

test('installTestBridge waits for an anvil that starts listening late, and names one that never does', async () => {
  const { createServer } = await import('node:http');
  const free = () =>
    new Promise((resolve) => {
      const probe = createServer().listen(0, '127.0.0.1', () => {
        const { port } = probe.address();
        probe.close(() => resolve(port));
      });
    });
  const port = await free();
  const calls = [];
  const anvil = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const { method } = JSON.parse(raw);
    calls.push(method);
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({ jsonrpc: '2.0', id: 1, result: method === 'eth_getCode' ? '0x' : method === 'eth_chainId' ? '0x7a69' : null }),
    );
  });
  const late = setTimeout(() => anvil.listen(port, '127.0.0.1'), 1500);
  try {
    await installTestBridge({ ports: [port], waitMs: 20_000 });
    assert.ok(calls.includes('anvil_setCode'), `the bridge code was installed once the anvil answered: ${calls.join(', ')}`);
  } finally {
    clearTimeout(late);
    await new Promise((resolve) => anvil.close(resolve));
  }
  const silent = await free();
  await assert.rejects(installTestBridge({ ports: [silent], waitMs: 1000 }), new RegExp(`anvil on port ${silent} never answered`));
});

test('anvilArgs keeps every block unless LOCAL_STACK_CHAIN_HISTORY names how many past states to keep', () => {
  const base = ['--host', '127.0.0.1', '--port', '1', '--chain-id', '84532', '--accounts', '1', '--silent'];
  assert.deepEqual(anvilArgs(1, 84532, undefined), base);
  assert.deepEqual(anvilArgs(1, 84532, ''), base);
  assert.deepEqual(anvilArgs(1, 84532, '3600'), [...base, '--prune-history', '3600']);
  for (const bad of ['0', '-1', '1.5', 'all'])
    assert.throws(() => anvilArgs(1, 84532, bad), /LOCAL_STACK_CHAIN_HISTORY/, `refused: ${bad}`);
});
