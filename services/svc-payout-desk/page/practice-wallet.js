import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

/**
 * Two wallets for trying the desk without owning one. The server hands them out in practice only. Their keys are made in this browser and never
 * leave it, so two people are never the same firm. They sign and do nothing else: the payout goes out by itself after the last approval.
 *
 * What the page takes is `window.standIn`: `provider`, which asks and answers like any wallet, `isOld`, `accounts`, `use(address)`, and `list(isLarge)`.
 */
/** Whoever forbids this page to remember anything gets a new wallet each time they come. */
const forgotten = new Map();
const read = (name) => {
  try {
    return localStorage.getItem(`payout-desk:practice:${name}`);
  } catch {
    return forgotten.get(name) ?? null;
  }
};
const write = (name, value) => {
  forgotten.set(name, value);
  try {
    localStorage.setItem(`payout-desk:practice:${name}`, value);
  } catch {
    /* it lasts until the next page */
  }
};
/** It was here before, so it may have a desk already. */
let isOld = false;
const accounts = ['practice wallet', 'second practice wallet'].map((who, i) => {
  let key = read(`key:${i}`);
  if (i === 0) isOld = key !== null;
  if (!/^0x[0-9a-f]{64}$/.test(key ?? '')) write(`key:${i}`, (key = generatePrivateKey()));
  return { who, account: privateKeyToAccount(key) };
});
let chosen = accounts[0].account;

const provider = {
  async request({ method, params = [] }) {
    switch (method) {
      case 'eth_requestAccounts':
      case 'eth_accounts':
        return [chosen.address];
      // It knows one network only, and nothing ever has to be changed to it.
      case 'eth_chainId':
        return '0x14a34';
      case 'personal_sign':
        return chosen.signMessage({ message: { raw: params[0] } });
      case 'eth_signTypedData_v4':
        return chosen.signTypedData(JSON.parse(params[1]));
      default:
        throw new Error('This wallet only signs. The payout goes out by itself after the last approval.');
    }
  },
};

const random = (bytes) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
/** Three people with addresses that nobody has. `isLarge`: from this much on a second person has to approve. */
const list = (isLarge) => {
  const mark = random(2),
    amounts = isLarge ? ['480.00', '455.50', '399.99'] : ['120.50', '80.25', '45.10'];
  return [
    'name,address,reference,amount',
    ...['Ada', 'Bram', 'Citra'].map((name, i) => `${name},0x${random(20)},${name.toLowerCase()}-${mark},${amounts[i]}`),
  ].join('\n');
};

window.standIn = {
  provider,
  isOld,
  list,
  accounts: accounts.map(({ who, account }) => ({ who, address: account.address })),
  use: (address) => {
    chosen = (accounts.find(({ account }) => account.address.toLowerCase() === address?.toLowerCase()) ?? accounts[0]).account;
  },
};
