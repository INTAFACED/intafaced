import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

/**
 * A wallet for trying the desk without owning one. The server hands it out in practice only. Its keys are made in this browser and never leave
 * it, so two people are never the same firm. It signs and does nothing else: the payout goes out by itself after the last approval.
 *
 * What the pages take from it is `window.practice`: `provider`, which asks and answers like any wallet, `addressOf(who)` and `list(kind)`.
 */
const OWNER = 0;
const SECOND = 1;
const NAMES = ["The firm's owner", 'A second approver', 'A stranger'];
const side = location.pathname.startsWith('/desk') ? 'desk' : 'approver';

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

const accountOf = (who) => {
  let key = read(`key:${who}`);
  if (!/^0x[0-9a-f]{64}$/.test(key ?? '')) write(`key:${who}`, (key = generatePrivateKey()));
  return privateKeyToAccount(key);
};
const addressOf = (who) => accountOf(who).address;
let chosen = NAMES[Number(read(`side:${side}`))] === undefined ? OWNER : Number(read(`side:${side}`));

const provider = {
  async request({ method, params = [] }) {
    switch (method) {
      case 'eth_requestAccounts':
      case 'eth_accounts':
        return [addressOf(chosen)];
      // It knows one network only, and nothing ever has to be changed to it.
      case 'eth_chainId':
        return '0x14a34';
      case 'personal_sign':
        return accountOf(chosen).signMessage({ message: { raw: params[0] } });
      case 'eth_signTypedData_v4':
        return accountOf(chosen).signTypedData(JSON.parse(params[1]));
      default:
        throw new Error('This wallet only signs. The payout goes out by itself after the last approval.');
    }
  },
};

const random = (bytes) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
/** Three people with addresses that nobody has. `large`: from this much on a second person has to approve. */
const list = (large) => {
  const mark = random(2);
  const people = large
    ? [
        ['Ada', '480.00'],
        ['Bram', '455.50'],
        ['Citra', '399.99'],
      ]
    : [
        ['Ada', '420.50'],
        ['Bram', '180.25'],
        ['Citra', '75.10'],
      ];
  return [
    'name,address,reference,amount',
    ...people.map(([name, amount]) => `${name},0x${random(20)},${name.toLowerCase()}-${mark},${amount}`),
  ].join('\n');
};

window.practice = { provider, list, addressOf: () => addressOf(SECOND) };

addEventListener('DOMContentLoaded', () => {
  const select = document.createElement('select');
  NAMES.forEach((name, i) => select.append(new Option(name, String(i), false, i === chosen)));
  const own = document.createElement('code');
  const show = () => (own.textContent = addressOf(chosen));
  select.addEventListener('change', () => {
    chosen = Number(select.value);
    write(`side:${side}`, String(chosen));
    show();
  });
  show();
  const label = document.createElement('label');
  label.append('Your practice wallet: ', select);
  const bar = document.createElement('div');
  bar.className = 'test-wallet';
  bar.append(label, ' ', own);
  document.body.prepend(bar);
});
