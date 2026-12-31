'use strict';

/**
 * Stand-in wallets for the local try-out and the tests only. They sign with the public test accounts of the local chain on this machine; the
 * server hands this file out empty unless that try-out is running. The page takes the same from it as from `practice-wallet.js`.
 */
(() => {
  /** The server puts the address of the local chain here. */
  const RPC = 'TEST_WALLET_RPC';
  const accounts = [
    { who: 'test wallet', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' },
    { who: 'second test wallet', address: '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' },
  ];
  let chosen = accounts[0];
  let id = 0;
  async function rpc(method, params = []) {
    const response = await fetch(RPC, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
      signal: AbortSignal.timeout(60_000),
    });
    const { result, error } = await response.json();
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return result;
  }
  window.standIn = {
    accounts,
    use(address) {
      chosen = accounts.find((a) => a.address.toLowerCase() === address?.toLowerCase()) ?? accounts[0];
    },
    provider: {
      async request({ method, params }) {
        if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [chosen.address];
        if (method === 'wallet_switchEthereumChain') return null;
        return rpc(method, params);
      },
    },
  };
})();
