/** Who is here: their wallet, their session, their trading key, and the order that nobody can say yet how it ended. */
import { lastOrder } from './last-order.js';
import { api, onEnd, setToken, settings, venue } from './service.js';
import { DOMAIN, addressOf, newKey, orderDigest, signMessage, signTyped } from './signing.js';

export const store = {
  get: (k) => JSON.parse(localStorage.getItem(`partner-desk.${k}`) ?? 'null'),
  set: (k, v) => localStorage.setItem(`partner-desk.${k}`, JSON.stringify(v)),
  remove: (k) => localStorage.removeItem(`partner-desk.${k}`),
  /** The names of everything that begins with this, the same in every tab. */
  names: (prefix) =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith(`partner-desk.${prefix}`))
      .map((k) => k.slice('partner-desk.'.length))
      .sort(),
};

/** The wallet that is signed in, or null. */
export const person = { wallet: null };
onEnd(() => (person.wallet = null));

export const hasBrowserWallet = () => Boolean(window.ethereum);

export async function browserWallet() {
  if (!window.ethereum)
    throw new Error(
      'This browser has no wallet. Add one, for example Rabby or MetaMask, or open this page inside your wallet’s own browser.',
    );
  const { testNetworks } = await settings();
  const ask = (method, params) =>
    window.ethereum.request({ method, params }).catch((error) => {
      // External: 4001 is the wallet's own "the person said no".
      throw error?.code === 4001 ? new Error('') : new Error(error?.message ?? 'Your wallet did not answer.');
    });
  const [address] = await ask('eth_requestAccounts', []);
  const network = async () => Number(await ask('eth_chainId', []));
  // A wallet only signs for the network it is on, and this page only signs for test networks.
  if (!testNetworks.includes(await network())) {
    await ask('wallet_switchEthereumChain', [{ chainId: '0x66eee' }]).catch(() => undefined);
    if (!testNetworks.includes(await network()))
      throw new Error('Your wallet is on another network. Switch it to Arbitrum Sepolia (421614) and try again.');
  }
  return {
    own: true,
    address: address.toLowerCase(),
    chainId: await network(),
    message: (m) => ask('personal_sign', [m, address]),
    typed: (t) => ask('eth_signTypedData_v4', [address, JSON.stringify({ ...t, types: { EIP712Domain: DOMAIN, ...t.types } })]),
  };
}
/** A wallet that is made in this browser and stays in it, one for leading and one for trading. It has no window of its own, so `ask` says what is signed. */
export function madeWallet(name, ask) {
  const key = store.get(`wallet.${name}`) ?? newKey();
  store.set(`wallet.${name}`, key);
  const address = addressOf(key);
  return {
    own: false,
    side: name,
    address,
    chainId: 421614,
    message: async (m) => {
      await ask({ title: 'Your wallet asks: sign in?', address, raw: 'Signing in moves no money and approves no fee.', yes: 'Sign in' });
      return signMessage(key, m);
    },
    typed: async (t, say) => {
      await ask({ ...say, address });
      return signTyped(key, t);
    },
  };
}

export async function signIn(wallet) {
  if (person.wallet?.address === wallet.address) return;
  if (person.wallet) await signOut();
  const { nonce, message } = await api('POST', '/v1/session/challenge', { address: wallet.address });
  const { token } = await api('POST', '/v1/session', { nonce, signature: await wallet.message(message) });
  setToken(token);
  person.wallet = wallet;
}
/** The session ends at the service. If that can't be reached, it is forgotten here, and there it ends by itself. */
export async function signOut() {
  await api('POST', '/v1/session/end', {}).catch(() => undefined);
  setToken(null);
  person.wallet = null;
}

const nonceSlot = () => `nonce.${person.wallet.address}`;
/** Signs a maximum fee, or the end of it. Gives back what Hyperliquid holds then, and throws while that is not what was signed. */
export async function signApproval(approval, builder) {
  const { wallet } = person;
  store.set(nonceSlot(), Math.max(store.get(nonceSlot()) ?? 0, Number(approval.typedData.message.nonce)));
  const signature = await wallet.typed(approval.typedData, {
    title: approval.kind === 'approve' ? 'Your wallet asks: allow this fee?' : 'Your wallet asks: end the fee?',
    rows: [
      ['At most, for each trade', approval.maximumFeePercent],
      ['Goes to INTAFACED, who shares it', builder(approval.builder)],
      ['Can it take your money', 'No'],
    ],
  });
  const result = await api('POST', `/v1/desks/${approval.deskId}/members/me/approval`, {
    approvalId: approval.approvalId,
    signature,
    attempt: approval.attempt ?? 0,
  });
  if (result.state === 'confirmed') return result;
  throw new Error(result.detail ?? 'Hyperliquid did not confirm it. Try again.');
}

const agentSlot = () => `agent.${person.wallet.address}`;
export const hasTradingKey = () => store.get(agentSlot()) !== null;
/** Hyperliquid no longer knows it, so a new one is made. */
export const forgetTradingKey = () => store.remove(agentSlot());
export async function makeTradingKey() {
  const { wallet } = person;
  const key = newKey();
  const { time: venueNow } = await venue('/info', { type: 'exchangeStatus' });
  // One past everything this account signed lately: the service numbers the fee approvals by the same clock.
  const nonce = Math.max(venueNow + 1, (store.get(nonceSlot()) ?? 0) + 1);
  store.set(nonceSlot(), nonce);
  const fields = { hyperliquidChain: 'Testnet', agentAddress: addressOf(key), agentName: 'partner desk' };
  const signature = await wallet.typed(
    {
      domain: { name: 'HyperliquidSignTransaction', version: '1', chainId: wallet.chainId, verifyingContract: `0x${'0'.repeat(40)}` },
      types: {
        'HyperliquidTransaction:ApproveAgent': [
          { name: 'hyperliquidChain', type: 'string' },
          { name: 'agentAddress', type: 'address' },
          { name: 'agentName', type: 'string' },
          { name: 'nonce', type: 'uint64' },
        ],
      },
      primaryType: 'HyperliquidTransaction:ApproveAgent',
      message: { ...fields, nonce: String(nonce) },
    },
    {
      title: 'Your wallet asks: allow this key?',
      rows: [
        ['Can place and end trades', 'Yes'],
        ['Can withdraw', 'No'],
        ['Where it lies', 'In this browser'],
      ],
    },
  );
  const answer = await venue('/exchange', {
    action: { type: 'approveAgent', signatureChainId: `0x${wallet.chainId.toString(16)}`, ...fields, nonce },
    nonce,
    // Some wallets end a signature with 0 or 1 where Hyperliquid wants 27 or 28.
    signature: { r: signature.slice(0, 66), s: `0x${signature.slice(66, 130)}`, v: (parseInt(signature.slice(130), 16) % 27) + 27 },
    vaultAddress: null,
    expiresAfter: null,
  });
  if (answer.status !== 'ok') throw new Error(`Hyperliquid did not take it: ${answer.response}`);
  store.set(agentSlot(), key);
}

/** What the member sees while they order: the group with its terms, as they said yes to it. */
let shown = null;
export const showing = (group) => (shown = group);
/** What is about to be signed must be what the member sees: the same version, the same fee, the same people, the same bytes. */
function checkWhatIsSigned(prepared) {
  const { builder } = JSON.parse(prepared.actionJson);
  const seen = shown.terms.recipients.map((r) => `${r.address} ${r.share}`).join();
  const inOrder = builder.s.map((r) => `${r.b} ${r.s}`).join();
  if (prepared.order.splitVersion !== shown.splitVersion || inOrder !== seen || `${builder.f / 1000}%` !== shown.terms.feePercent)
    throw new Error('This order pays other people, or another fee, than this page shows. It was not signed. Reload the page.');
  if (orderDigest(prepared) !== prepared.typedData.message.connectionId)
    throw new Error('The order to sign is not the order that was shown. It was not signed.');
}

/** Every order has an entry of its own, so no tab can overwrite what another one still has to find out. */
const slot = (key = '') => `pending.${person.wallet.address}.${key}`;
/** So trying again can never make a second order: see last-order.js. */
export const last = lastOrder({
  entries: {
    all: () =>
      store
        .names(slot())
        .map((name) => store.get(name))
        .filter((entry) => entry !== null),
    set: (key, entry) => store.set(slot(key), entry),
    remove: (key) => store.remove(slot(key)),
  },
  // Two tabs are one member. Where the browser cannot do that, each tab still sees the entries of the other.
  alone: (run) =>
    navigator.locks
      ? navigator.locks.request(`partner-desk.order.${person.wallet.address}`, { ifAvailable: true }, (lock) => {
          if (lock === null) throw new Error('Another tab is placing an order just now. Wait until it is done.');
          return run();
        })
      : run(),
  api,
  // One order of this wallet at this moment: two tabs share the entries, and only one of them orders at a time.
  newKey: () => `order:${person.wallet.address}:${Date.now()}`,
  sign: (prepared) => {
    checkWhatIsSigned(prepared);
    return signTyped(store.get(agentSlot()), prepared.typedData);
  },
});
