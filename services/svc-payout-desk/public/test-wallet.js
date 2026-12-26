'use strict';

/**
 * A stand-in wallet for the local try-out only. It signs with the public test accounts of the local chain on this machine; the
 * server hands this file out empty unless that try-out is running.
 */
(() => {
  /** The server puts the address of the local chain here. */
  const RPC = 'TEST_WALLET_RPC';
  const PEOPLE = [
    ["The firm's owner", '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'],
    ['A second approver', '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'],
    ['A stranger', '0x90F79bf6EB2c4f870365E785982E1f101E93b906'],
  ];
  const side = location.pathname.startsWith('/desk') ? 'desk' : 'approver';
  let chosen = 0;
  try {
    chosen = Number(localStorage.getItem(`test-wallet:${side}`) ?? chosen);
  } catch {
    /* the default is fine */
  }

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

  window.ethereum = {
    async request({ method, params }) {
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [PEOPLE[chosen][1]];
      if (method === 'wallet_switchEthereumChain') return null;
      return rpc(method, params);
    },
  };

  addEventListener('DOMContentLoaded', () => {
    const select = document.createElement('select');
    PEOPLE.forEach(([name], i) => select.append(new Option(name, String(i), false, i === chosen)));
    select.addEventListener('change', () => {
      chosen = Number(select.value);
      try {
        localStorage.setItem(`test-wallet:${side}`, String(chosen));
      } catch {
        /* it works until the next reload */
      }
    });
    const label = document.createElement('label');
    label.append('Test wallet, you are: ', select);
    const bar = document.createElement('div');
    bar.className = 'test-wallet';
    bar.append(label);
    document.body.prepend(bar);
  });
})();
