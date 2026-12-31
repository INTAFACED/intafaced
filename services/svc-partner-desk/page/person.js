/** Who is here: their wallet, their session, their trading key, and the order that nobody can say yet how it ended. */
import { lastOrder } from './last-order.js';
import { said } from './said.js';
import { api, isPractice, onEnd, setToken, settings, venue } from './service.js';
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
/** The sessions of this tab by address. A leader who looks at the member's side comes back without signing in again. */
const sessions = new Map();
const over = new Set();
/** Tells who listens that whoever was signed in no longer is, whoever ended it. */
export const onOver = (f) => over.add(f);
onEnd((session) => {
  const [address] = [...sessions].find(([, t]) => t === session) ?? [];
  if (address === undefined) return;
  sessions.delete(address);
  if (person.wallet?.address !== address) return;
  putAway();
  for (const f of over) f();
});
/** Nobody speaks for now. The sessions stay for whoever comes back. */
export function putAway() {
  setToken(null);
  person.wallet = null;
}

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
/**
 * The wallet of a side that is made in this browser and stays in it. A leader can't trade in their own group, so leading and trading have one
 * each. In practice every group has a member of its own as well: whoever made two groups can go into both.
 */
export function slotOf(side, deskId) {
  if (side === 'leader' || !isPractice()) return side;
  if (!deskId) return store.get('member.now') ?? side;
  const own = store.get(`of.${deskId}`);
  if (own !== null) return own;
  return store.names('of.').some((k) => store.get(k) === side) ? `${side}.${deskId}` : side;
}
/** The address of the wallet that lies here for this side already, or null. */
export const lyingHere = (side, deskId) => {
  const key = store.get(`wallet.${slotOf(side, deskId)}`);
  return key === null ? null : addressOf(key);
};
/** Remembers which group this member's wallet is in, or that it left. */
export function isIn(deskId) {
  const { wallet } = person;
  if (!wallet || wallet.own) return;
  for (const k of store.names('of.')) if (store.get(k) === wallet.slot && k !== `of.${deskId}`) store.remove(k);
  if (deskId) store.set(`of.${deskId}`, wallet.slot);
  store.set('member.now', wallet.slot);
}
/** A wallet that is made here has no window of its own, so `ask` says what is signed. Signing in is asked once, when the wallet is made. */
export function madeWallet(slot, ask) {
  const had = store.get(`wallet.${slot}`),
    key = had ?? newKey();
  store.set(`wallet.${slot}`, key);
  const address = addressOf(key);
  return {
    own: false,
    slot,
    side: slot.split('.')[0],
    address,
    chainId: 421614,
    message: async (m) => {
      if (had === null)
        await ask({
          title: 'Your wallet asks: sign in?',
          address,
          raw: 'Signing in moves no money and approves no fee.',
          yes: 'Sign in',
        }).catch((error) => {
          store.remove(`wallet.${slot}`);
          throw error;
        });
      return signMessage(key, m);
    },
    typed: async (t, say) => {
      await ask({ ...say, address });
      return signTyped(key, t);
    },
  };
}

export async function signIn(wallet) {
  store.remove('out');
  if (person.wallet?.address === wallet.address) return;
  if (!sessions.has(wallet.address)) {
    const { nonce, message } = await api('POST', '/v1/session/challenge', { address: wallet.address });
    const { token } = await api('POST', '/v1/session', { nonce, signature: await wallet.message(message) });
    sessions.set(wallet.address, token);
  }
  setToken(sessions.get(wallet.address));
  person.wallet = wallet;
}
/**
 * Whoever was here comes back by themselves: from the other side, after the page was loaded again, and tomorrow. The wallet lies in this
 * browser, and signing in moves nothing. Gives back whether somebody speaks for this side now. Not after they signed out themselves.
 */
export async function comeBack(side, deskId, ask) {
  if (person.wallet?.own) return true;
  const slot = slotOf(side, deskId);
  if (person.wallet?.slot === slot) return true;
  if (store.get('out') !== null || store.get(`wallet.${slot}`) === null) {
    putAway();
    return false;
  }
  await signIn(madeWallet(slot, ask));
  return true;
}
/** Every session of this tab ends at the service. If that can't be reached, they are forgotten here, and there they end by themselves. */
export async function signOut() {
  const all = [...sessions.values()];
  sessions.clear();
  putAway();
  store.set('out', true);
  await Promise.all(all.map((session) => api('POST', '/v1/session/end', {}, {}, session).catch(() => undefined)));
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
  throw new Error(said(result.detail) ?? 'Hyperliquid did not confirm it. Try again.');
}

const agentSlot = () => `agent.${person.wallet.address}`;
export const hasTradingKey = () => store.get(agentSlot()) !== null;
/** Hyperliquid no longer knows it, so a new one is made. */
export const forgetTradingKey = () => store.remove(agentSlot());
export async function makeTradingKey() {
  const { wallet } = person;
  // One past everything this account signed lately: the service numbers the fee approvals by the same clock.
  const key = await allowKey(wallet.chainId, (store.get(nonceSlot()) ?? 0) + 1, (typedData, nonce) => {
    store.set(nonceSlot(), nonce);
    return wallet.typed(typedData, {
      title: 'Your wallet asks: allow this key?',
      rows: [
        ['Can place and end trades', 'Yes'],
        ['Can withdraw', 'No'],
        ['Where it lies', 'In this browser'],
      ],
    });
  });
  store.set(agentSlot(), key);
}
/** Makes a key that may trade and never withdraw, and allows it at the exchange. `sign`: the wallet it is for. */
export async function allowKey(chainId, atLeast, sign) {
  const key = newKey();
  const { time: venueNow } = await venue('/info', { type: 'exchangeStatus' });
  const nonce = Math.max(venueNow + 1, atLeast);
  const fields = { hyperliquidChain: 'Testnet', agentAddress: addressOf(key), agentName: 'partner desk' };
  const signature = await sign(
    {
      domain: { name: 'HyperliquidSignTransaction', version: '1', chainId, verifyingContract: `0x${'0'.repeat(40)}` },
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
    nonce,
  );
  const answer = await venue('/exchange', {
    action: { type: 'approveAgent', signatureChainId: `0x${chainId.toString(16)}`, ...fields, nonce },
    nonce,
    // Some wallets end a signature with 0 or 1 where Hyperliquid wants 27 or 28.
    signature: { r: signature.slice(0, 66), s: `0x${signature.slice(66, 130)}`, v: (parseInt(signature.slice(130), 16) % 27) + 27 },
    vaultAddress: null,
    expiresAfter: null,
  });
  if (answer.status !== 'ok') throw new Error(said(String(answer.response)));
  return key;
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
const ordersOf = ({ address }) => {
  const slot = (key = '') => `pending.${address}.${key}`;
  return lastOrder({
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
        ? navigator.locks.request(`partner-desk.order.${address}`, { ifAvailable: true }, (lock) => {
            if (lock === null) throw new Error('Another tab is placing an order just now. Wait until it is done.');
            return run();
          })
        : run(),
    // An order that is on its way belongs to this wallet, also when its owner looks at the leader's side meanwhile.
    api: (method, path, body, headers) => api(method, path, body, headers, sessions.get(address)),
    // One order of this wallet at this moment: two tabs share the entries, and only one of them orders at a time.
    newKey: () => `order:${address}:${Date.now()}`,
    sign: (prepared) => {
      checkWhatIsSigned(prepared);
      return signTyped(store.get(`agent.${address}`), prepared.typedData);
    },
  });
};
const known = new Map();
/** The orders of whoever is signed in. So trying again can never make a second order: see last-order.js. */
export const last = () => {
  const { address } = person.wallet;
  if (!known.has(address)) known.set(address, ordersOf(person.wallet));
  return known.get(address);
};
