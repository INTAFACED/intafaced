import { createWalletClient, defineChain, encodeAbiParameters, getAddress, http } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

// A TEST browser wallet for the Web3 journeys. A real wallet extension cannot be installed in the headless browser, so
// this stands in for one: it announces itself the standard way (EIP-6963) and answers the EIP-1193 calls the app makes
// for a fresh TEST key made for this run only. It signs messages and typed data with that key, in this test process, and
// answers `eth_call` for the TEST tokens a test hands it (its own stand-in for a node). Without `rpcUrl` nothing it does
// reaches a chain or the platform. With `rpcUrl` (the stack's LOCAL TEST chain, tooling/scripts/local-test-chain.mjs)
// it is connected to that node the way a real wallet is to its own: while it is on that chain it signs and sends the
// page's eth_sendTransaction with its key and passes every other eth_ read it does not answer itself to the node.
// The app under test is the real one; only the person's own wallet is the stand-in.
export const TEST_WALLET = { name: 'TEST Wallet', rdns: 'test.intafaced.wallet' };

/** A fresh TEST key for one journey run, kept in its journey state so every step's wallet is the same one. */
export const testWalletKey = () => generatePrivateKey();

const EIP712_DOMAIN_RESULT = [
  { type: 'bytes1' },
  { type: 'string' },
  { type: 'string' },
  { type: 'uint256' },
  { type: 'address' },
  { type: 'bytes32' },
  { type: 'uint256[]' },
];

/** The `eth_call` answers a TEST token gives: its EIP-5267 domain, its decimals and the owner's permit nonce. */
function tokenAnswers(chainId, owner, token) {
  const word = (type, value) => encodeAbiParameters([{ type }], [value]);
  return {
    [`${token.address.toLowerCase()}:0x84b0196e`]: encodeAbiParameters(EIP712_DOMAIN_RESULT, [
      '0x0f',
      token.name,
      token.version,
      BigInt(chainId),
      getAddress(token.address),
      `0x${'0'.repeat(64)}`,
      [],
    ]),
    [`${token.address.toLowerCase()}:0x313ce567`]: word('uint8', token.decimals),
    [`${token.address.toLowerCase()}:0x7ecebe00${owner.slice(2).toLowerCase().padStart(64, '0')}`]: word('uint256', BigInt(token.nonce)),
  };
}

/**
 * Installs the TEST wallet in `page` before any app script runs. The wallet starts on `chainId` and follows
 * `wallet_switchEthereumChain` like a real one. `setChain` changes the network from the wallet's side, as a person
 * would in the extension, and the page hears `chainChanged`. `privateKey` keeps one TEST key across a journey's steps,
 * so a later step's page is the same wallet as an earlier one's (`testWalletKey` makes one). `rpcUrl` connects it to a
 * node for `chainId` (the stack's TEST chain): sends are signed and sent there, and unanswered reads go there, but only
 * while the wallet is on `chainId`; on any other network it answers as it does with no node.
 */
export async function installTestWallet(
  page,
  { chainId, tokens = [], privateKey = generatePrivateKey(), rpcUrl = null, nodes = {}, name = TEST_WALLET.name },
) {
  // `nodes` connects the wallet to more networks, {chainId: rpcUrl}, the way a real wallet holds several (the stack's
  // second TEST chain, where a bridge mints): on each it signs and sends, and passes unanswered reads to that node.
  const urls = new Map(Object.entries(nodes).map(([id, url]) => [Number(id), url]));
  if (rpcUrl) urls.set(chainId, rpcUrl);
  // The TEST wallet only ever talks to a chain on this machine: an rpcUrl anywhere else is refused, whoever handed it over.
  for (const url of urls.values())
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
      throw new Error(`The TEST wallet only connects to a loopback chain, not ${url}`);
  const account = privateKeyToAccount(privateKey);
  const clients = new Map(
    [...urls].map(([id, url]) => [
      id,
      createWalletClient({
        account,
        chain: defineChain({
          id,
          name: 'LOCAL TEST chain',
          nativeCurrency: { name: 'TEST ETH', symbol: 'TESTETH', decimals: 18 },
          rpcUrls: { default: { http: [url] } },
        }),
        transport: http(url),
      }),
    ]),
  );
  const address = account.address.toLowerCase();
  const calls = Object.assign({}, ...tokens.map((token) => tokenAnswers(chainId, address, token)));
  const requests = [];
  const sends = [];
  const added = [];
  let rejectNext = false;
  let rejectNextSend = false;
  let otherKeyNext = false;
  /** Runs once before the next send it matches, then the send goes on: another trader's transaction landing first. */
  let beforeSend = null;
  // Signing runs here, outside the page: the key never enters the browser.
  await page.exposeFunction('__testWalletSign', async (method, params) => {
    const entry = { method, params };
    requests.push(entry);
    if (rejectNext) {
      rejectNext = false;
      return { rejected: true };
    }
    if (otherKeyNext) {
      otherKeyNext = false;
      // A different key signs the same message, as a wallet answering for the wrong account would.
      return { signature: await privateKeyToAccount(generatePrivateKey()).signMessage({ message: { raw: params[0] } }) };
    }
    if (method === 'personal_sign') return { signature: (entry.signature = await account.signMessage({ message: { raw: params[0] } })) };
    const { domain, types, primaryType, message } = JSON.parse(params[1]);
    const { EIP712Domain: _domain, ...rest } = types;
    return { signature: (entry.signature = await account.signTypedData({ domain, types: rest, primaryType, message })) };
  });
  // A network the page asks the wallet to add is kept as asked, so a test can read exactly what was offered. Nothing is added.
  await page.exposeFunction('__testWalletAdd', (params) => {
    added.push(params);
  });
  // A transaction the page asks to send is kept, so a test can read what was built. With no TEST chain it is never sent;
  // with one, an eth_sendTransaction on that chain is signed here (the key never enters the browser) and sent.
  await page.exposeFunction('__testWalletSend', async (onChain, method, params) => {
    if (rejectNextSend) {
      // Refused in the wallet before anything is signed or sent, so nothing is kept in `sends`.
      rejectNextSend = false;
      return { error: { code: 4001, message: 'User rejected the request.' } };
    }
    const entry = { method, params };
    sends.push(entry);
    const node = clients.get(onChain);
    if (!node || method !== 'eth_sendTransaction') return { unanswered: true };
    const tx = params[0];
    if (tx.from && tx.from.toLowerCase() !== address)
      return { error: { code: 4100, message: 'The TEST wallet does not hold that account.' } };
    if (beforeSend && beforeSend.match(tx)) {
      const run = beforeSend.run;
      beforeSend = null;
      await run();
    }
    const big = (value) => (value === undefined || value === null ? undefined : BigInt(value));
    try {
      const hash = await node.sendTransaction({
        to: tx.to ?? undefined,
        data: tx.data ?? tx.input ?? undefined,
        value: big(tx.value),
        gas: big(tx.gas),
        maxFeePerGas: big(tx.maxFeePerGas),
        maxPriorityFeePerGas: big(tx.maxPriorityFeePerGas),
        gasPrice: tx.maxFeePerGas || tx.maxPriorityFeePerGas ? undefined : big(tx.gasPrice),
        nonce: tx.nonce === undefined ? undefined : Number(BigInt(tx.nonce)),
      });
      entry.hash = hash;
      return { result: hash };
    } catch (err) {
      return { error: rpcError(err) };
    }
  });
  // Reads the wallet does not answer itself go to the node, while the wallet is on the node's chain.
  await page.exposeFunction('__testWalletRpc', async (onChain, method, params) => {
    const url = urls.get(onChain);
    if (!url) return { unanswered: true };
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: params ?? [] }),
    });
    const body = await res.json();
    return body.error ? { error: body.error } : { result: body.result };
  });
  // The wallet remembers that it authorised this page across navigations and reloads, as a real one does, so the app's
  // eth_accounts restore finds the account again. A new page starts unauthorised.
  let authorised = false;
  await page.exposeFunction('__testWalletAuthorised', (next) => {
    if (next !== undefined) authorised = next;
    return authorised;
  });
  await page.addInitScript(
    ({ info, address, startChain, calls }) => {
      let chain = startChain;
      const listeners = new Map();
      const emit = (event, value) => (listeners.get(event) ?? []).forEach((listener) => listener(value));
      const hex = (id) => `0x${id.toString(16)}`;
      // A node's answer: its result, a thrown EIP-1193 error carrying the node's code and data, or nothing (no node).
      const nodeAnswer = async (answer) => {
        if (answer.unanswered) return { answered: false };
        if (answer.error) throw Object.assign(new Error(answer.error.message), { code: answer.error.code, data: answer.error.data });
        return { answered: true, result: answer.result };
      };
      const provider = {
        async request({ method, params }) {
          if (method === 'eth_requestAccounts') return (await window.__testWalletAuthorised(true), [address]);
          if (method === 'eth_accounts') {
            const authorised = await window.__testWalletAuthorised();
            // PROOF ONLY, never merged: on Activity the wallet comes back the moment "More" is pressed, or after 3 s.
            if (authorised && location.pathname === '/money/activity')
              await new Promise((back) => {
                setTimeout(back, 3000);
                window.addEventListener(
                  'click',
                  (e) => /^(More|Filters)$/.test(e.target.closest?.('button')?.textContent.trim() ?? '') && back(),
                  true,
                );
              });
            return authorised ? [address] : [];
          }
          if (method === 'eth_chainId') return hex(chain);
          if (method === 'eth_call') {
            const answer = calls[`${String(params[0].to).toLowerCase()}:${String(params[0].data).toLowerCase()}`];
            if (answer) return answer;
            const fromNode = await nodeAnswer(await window.__testWalletRpc(chain, method, params));
            if (fromNode.answered) return fromNode.result;
            throw Object.assign(new Error('execution reverted'), { code: -32000 });
          }
          if (method === 'personal_sign' || method === 'eth_signTypedData_v4') {
            const answer = await window.__testWalletSign(method, params);
            if (answer.rejected) throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
            return answer.signature;
          }
          if (method === 'wallet_addEthereumChain') return (await window.__testWalletAdd(params), null);
          if (method === 'wallet_switchEthereumChain') {
            chain = Number.parseInt(params[0].chainId, 16);
            emit('chainChanged', hex(chain));
            return null;
          }
          if (['eth_sendTransaction', 'eth_sendRawTransaction', 'wallet_sendCalls'].includes(method)) {
            const sent = await nodeAnswer(await window.__testWalletSend(chain, method, params));
            if (sent.answered) return sent.result;
          } else if (method.startsWith('eth_')) {
            const fromNode = await nodeAnswer(await window.__testWalletRpc(chain, method, params));
            if (fromNode.answered) return fromNode.result;
          }
          throw Object.assign(new Error(`The TEST wallet does not answer ${method}`), { code: 4200 });
        },
        on: (event, listener) => listeners.set(event, [...(listeners.get(event) ?? []), listener]),
        removeListener: (event, listener) =>
          listeners.set(
            event,
            (listeners.get(event) ?? []).filter((entry) => entry !== listener),
          ),
      };
      const announce = () =>
        window.dispatchEvent(
          new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info: { ...info, icon: '' }, provider }) }),
        );
      window.addEventListener('eip6963:requestProvider', announce);
      announce();
      window.__testWallet = {
        setChain(id) {
          chain = id;
          emit('chainChanged', hex(chain));
        },
      };
    },
    { info: { uuid: crypto.randomUUID(), ...TEST_WALLET, name }, address, startChain: chainId, calls },
  );
  return {
    address,
    /** Every signature the page asked for, in order: `{ method, params }`, and `signature` once the wallet signed it. */
    requests,
    /** Every `wallet_addEthereumChain` the page asked for, in order: its params exactly as sent. */
    added,
    /**
     * Every transaction or call batch the page asked the wallet to send, in order: `{ method, params }`, and `hash` once
     * sent. Only with `rpcUrl` does one reach a chain.
     */
    sends,
    /** The next signature request is refused the way a person pressing Reject in the wallet refuses it (code 4001). */
    rejectNext: () => {
      rejectNext = true;
    },
    /** The next transaction the page asks to send is refused the way a person pressing Reject in the wallet refuses it (code 4001). */
    rejectNextSend: () => {
      rejectNextSend = true;
    },
    /** The next message is signed by another, throwaway key while the wallet still names its own address. */
    signWithOtherKeyNext: () => {
      otherKeyNext = true;
    },
    /**
     * Before the next transaction `match(tx)` accepts is sent, `run()` is awaited (for example another trader's swap that
     * is mined first), then the page's transaction is signed and sent as usual. Once only.
     */
    beforeNextSend: (match, run) => {
      beforeSend = { match, run };
    },
    /** Moves the wallet to another network from the wallet's side, as a person does in the extension. */
    setChain: (id) => page.evaluate((next) => window.__testWallet.setChain(next), id),
  };
}

/** A node or viem failure as an EIP-1193 error the page can read: the node's own code and revert data when it gave them. */
function rpcError(err) {
  let cause = err;
  while (cause) {
    if (typeof cause.code === 'number' && cause.code !== 0)
      return { code: cause.code, message: cause.shortMessage ?? cause.message, data: cause.data };
    cause = cause.cause;
  }
  return { code: -32603, message: err?.shortMessage ?? String(err) };
}
