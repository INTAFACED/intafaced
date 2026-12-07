// local-test-chain.mjs and the protocol service's env: with no TEST chain the stack behaves as before (UNUSED RPC, gate a
// no-op, fund refused by name); with one, svc-protocol reads the chain through its gate. Starts no anvil.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installTestBridge } from './local-test-chain.mjs';

// Run in slot 2, which no stack may take (stack-slots.json), so a stack running on this machine is never the one answering.

// #9549: the stack installs the TEST bridge on both anvils, but waits only for the first one (through its gate). A
// second anvil still binding its port then failed the whole start with "fetch failed". Here the "anvil" starts
// listening only after the install began; the install must wait for it, and still fail by name when none ever answers.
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
