import { Refused } from './service.js';

/** The person's own wallet. In practice the page brings one, also for whoever has another: see `practice-wallet.js`. */
const provider = () => {
  const own = window.standIn?.provider ?? window.ethereum;
  if (own) return own;
  throw new Refused('no_wallet', 'No wallet found in this browser. Install one, for example MetaMask, and reload this page.');
};
const ask = (method, params) => provider().request({ method, params });

export const wallet = {
  /** `as`: which of the wallets that the page brings. Without it the firm's, and a wallet of one's own asks by itself. */
  async connect(as) {
    window.standIn?.use(as);
    const [address] = await ask('eth_requestAccounts');
    if (!address) throw new Refused('no_wallet', 'The wallet gave no address.');
    return address;
  },
  /** Brings the wallet to the test network, adding it when the wallet does not know it. */
  async useNetwork(network) {
    const id = `0x${network.chainId.toString(16)}`;
    if ((await ask('eth_chainId')).toLowerCase() === id) return;
    try {
      await ask('wallet_switchEthereumChain', [{ chainId: id }]);
    } catch (e) {
      if (e?.code !== 4902) throw e;
      await ask('wallet_addEthereumChain', [
        {
          chainId: id,
          chainName: `${network.name} (test network)`,
          rpcUrls: [network.rpcUrl],
          nativeCurrency: { name: 'Test Ether', symbol: 'ETH', decimals: 18 },
          blockExplorerUrls: [network.explorerUrl],
        },
      ]);
    }
  },
  signTyped: (address, data) => ask('eth_signTypedData_v4', [address, JSON.stringify(data)]),
  signText(address, text) {
    const hex = [...new TextEncoder().encode(text)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return ask('personal_sign', [`0x${hex}`, address]);
  },
  send: (from, to, data) => ask('eth_sendTransaction', [{ from, to, data, value: '0x0' }]),
};
