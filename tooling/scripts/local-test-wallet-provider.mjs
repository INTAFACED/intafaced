/**
 * LOCAL TEST embedded-wallet provider (J-wallet-22, OWNER 237): the labelled TEST stand-in for the owner's provider
 * (Turnkey or Privy, picked after the testnet trial). It is its own process, so its keys live only in it and in its own
 * state file in the TEST stack's state folder (mode 0600): never in a svc-* database, never in a log. Every wallet it makes is TEST.
 *
 * It behaves as the real providers do where it matters:
 *   - svc-protocol (the server side, loopback only, `/server/*`) asks it for the person's one wallet bound to their
 *     passkey, and reads a wallet back. Answers carry the wallet id, the address and the person, never a key.
 *   - The person's browser (the client side, `/client/*`, reached through the TEST stack's same-origin path
 *     `/__test-wallet-provider/client/*`) asks for a one-time challenge for one action, answers it with a WebAuthn
 *     assertion from a passkey bound to the wallet, and only then is a message or EIP-712 typed data (a venue action:
 *     the trading session's one approval, J-wallet-22 #8) signed, a transaction signed and sent on the TEST chain (the
 *     person's own deposit to the venue's bridge, J-wallet-24 #4), the key exported to the person, or a recovery passkey
 *     added. A session without that passkey cannot sign anything.
 *   - The page reads the TEST chain through the provider's own connection (`/client/rpc`), as a real provider's wallet
 *     reads its chain: read-only methods only (balances, a fee estimate, a receipt), never one that signs or sends.
 * No seed phrase exists anywhere: the key is a fresh random secp256k1 key, and export hands the person the key itself,
 * once (J-dex-protocol-08 #9, the export policy the owner's provider is set up with): the first export after a passkey
 * check is recorded on the wallet, and every later export request, from any device, is refused `export_spent` with no key.
 *
 * It refuses to start unless APP_ENV is exactly `dev` or `test`. Never part of a real environment.
 *
 *   node tooling/scripts/local-test-wallet-provider.mjs   (TEST_WALLET_PROVIDER_HOST, _PORT, _ORIGINS, _STATE_FILE, _RPC_URL, APP_ENV)
 */
import { createHash, createPublicKey, randomBytes, verify as verifySignature } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { STACK_PORTS, stackUrl } from './local-test-facts.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const TEST_WALLET_PROVIDER_LABEL = 'TEST wallet provider';
/** How long a client challenge can be answered. */
export const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const ACTIONS = new Set(['sign', 'signtyped', 'sendtx', 'export', 'recovery']);
/** The chain reads the page may make through the provider's connection: none of them signs or sends. */
const RPC_READS = new Set([
  'eth_chainId',
  'eth_blockNumber',
  'eth_getBlockByNumber',
  'eth_getBalance',
  'eth_call',
  'eth_getTransactionReceipt',
  'eth_getTransactionCount',
  'eth_estimateGas',
  'eth_gasPrice',
  'eth_maxPriorityFeePerGas',
]);
/** Where the TEST stack's Customer site passes the provider's client routes, on the page's own origin. */
export const TEST_WALLET_PROVIDER_CLIENT_PATH = '/__test-wallet-provider';

/** viem's account helpers, from svc-protocol's own install (the repo root has no viem of its own). */
export async function loadViemAccounts() {
  const req = createRequire(path.join(REPO, 'services', 'svc-protocol', 'package.json'));
  return import(pathToFileURL(req.resolve('viem/accounts')).href);
}

export function refuseTestProviderOutsideTest(appEnv) {
  if (appEnv !== 'dev' && appEnv !== 'test')
    throw new Error(`the TEST wallet provider runs only with APP_ENV=dev or test (got ${JSON.stringify(appEnv ?? null)})`);
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const sha256 = (data) => createHash('sha256').update(data).digest();
const isB64url = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max && /^[A-Za-z0-9_-]+$/.test(v);

/** What the challenge commits to: the action and its exact payload, so an assertion for one thing never does another. */
export const payloadHash = (action, payload) => b64url(sha256(JSON.stringify([action, payload ?? null])));

/**
 * The provider's state and rules, with no HTTP. `origins` are the page origins a passkey assertion may come from; the
 * relying party is each origin's host name (WebAuthn: `localhost` on the TEST stack).
 */
export function createTestWalletProvider({
  origins,
  accounts,
  /** One JSON-RPC call on the TEST chain: `(method, params) => result`, throwing on an error; absent: no chain. */
  rpc = null,
  /**
   * Each other chain's own node, by chain id, in the same form (#11353): a read or a send naming one of these chains goes
   * to its node; any other goes to `rpc`, whose own chain id the page checks before trusting it.
   */
  nodes = {},
  now = () => Date.now(),
  random = randomBytes,
  saved = null,
  onChange = () => {},
}) {
  const allowed = new Set(origins);
  const nodeFor = (chainId) => (chainId !== undefined && Object.hasOwn(nodes, chainId) ? nodes[chainId] : rpc);
  // walletId -> { walletId, ownerRef, privateKey, address, exportedAt: number | null, passkeys: Map(credentialId -> { spki, key: KeyObject }) }
  const wallets = new Map();
  const byOwner = new Map();
  const challenges = new Map(); // challenge -> { walletId, action, hash, expiresAt }
  // `${walletId}:${nonce}` -> hash: a transaction is sent once per wallet nonce; asking again answers the same hash.
  const sent = new Map();
  /** At most this many open challenges per wallet: an unanswered one never piles up. */
  const OPEN_PER_WALLET = 8;

  const publicWallet = (w) => ({ walletId: w.walletId, address: w.address, ownerRef: w.ownerRef, label: 'TEST' });

  function importPasskey(passkey) {
    if (!passkey || passkey.algorithm !== -7 || !isB64url(passkey.credentialId, 1400) || !isB64url(passkey.publicKey, 400)) return null;
    try {
      const key = createPublicKey({ key: Buffer.from(passkey.publicKey, 'base64url'), format: 'der', type: 'spki' });
      if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') return null;
      return key;
    } catch {
      return null;
    }
  }

  /** Server side: the person's one wallet, bound to their passkey; the existing one when they already have it. */
  function createWallet({ ownerRef, idempotencyKey, passkey }) {
    if (typeof ownerRef !== 'string' || !ownerRef || idempotencyKey !== `wallet:embedded:${ownerRef}`)
      return { status: 400, body: { error: 'bad_request' } };
    const existing = byOwner.get(ownerRef);
    if (existing) return { status: 200, body: publicWallet(wallets.get(existing)) };
    const key = importPasskey(passkey);
    if (!key) return { status: 400, body: { error: 'passkey_invalid' } };
    const privateKey = `0x${random(32).toString('hex')}`;
    const wallet = {
      walletId: `testw_${random(12).toString('hex')}`,
      ownerRef,
      privateKey,
      address: accounts.privateKeyToAccount(privateKey).address,
      exportedAt: null,
      passkeys: new Map([[passkey.credentialId, { spki: passkey.publicKey, key }]]),
    };
    wallets.set(wallet.walletId, wallet);
    byOwner.set(ownerRef, wallet.walletId);
    onChange();
    return { status: 200, body: publicWallet(wallet) };
  }

  function getWallet(walletId) {
    const w = wallets.get(walletId);
    return w ? { status: 200, body: publicWallet(w) } : { status: 404, body: { error: 'not_found' } };
  }

  /** Client side: a one-time challenge for one action on one wallet, and the passkeys that may answer it. */
  function challenge({ walletId, action, payload }) {
    const w = wallets.get(walletId);
    if (!w) return { status: 404, body: { error: 'not_found' } };
    if (!ACTIONS.has(action)) return { status: 400, body: { error: 'bad_request' } };
    // The key was already given out: no challenge, so no passkey prompt, and no key.
    if (action === 'export' && w.exportedAt !== null) return spent(w);
    // Expired challenges go, and the oldest open ones for this wallet beyond the cap.
    const t = now();
    for (const [k, c] of challenges) if (c.expiresAt <= t) challenges.delete(k);
    const open = [...challenges].filter(([, c]) => c.walletId === walletId);
    for (const [k] of open.slice(0, Math.max(0, open.length - OPEN_PER_WALLET + 1))) challenges.delete(k);
    const value = b64url(random(32));
    challenges.set(value, { walletId, action, hash: payloadHash(action, payload), expiresAt: now() + CHALLENGE_TTL_MS });
    return { status: 200, body: { challenge: value, allowCredentials: [...w.passkeys.keys()] } };
  }

  /**
   * The WebAuthn assertion check every client action passes: the challenge is this one's, unused and in time, for this
   * action and payload; the page origin is listed; the relying party is that origin's host; the person was present and
   * verified; and the signature verifies under a passkey bound to the wallet. Spends the challenge either way.
   */
  /** The answer to any export after the first: when it was given out, and never the key. */
  const spent = (w) => ({ status: 410, body: { error: 'export_spent', exportedAt: new Date(w.exportedAt).toISOString() } });

  function checkAssertion({ walletId, action, payload, challenge: value, assertion }) {
    const entry = typeof value === 'string' ? challenges.get(value) : undefined;
    if (entry) challenges.delete(value);
    if (!entry || entry.walletId !== walletId || entry.action !== action || entry.expiresAt <= now()) return 'challenge_invalid';
    if (entry.hash !== payloadHash(action, payload)) return 'challenge_invalid';
    const w = wallets.get(walletId);
    if (!w) return 'challenge_invalid';
    if (
      !assertion ||
      !isB64url(assertion.credentialId, 1400) ||
      !isB64url(assertion.clientDataJSON, 4000) ||
      !isB64url(assertion.authenticatorData, 4000) ||
      !isB64url(assertion.signature, 400)
    )
      return 'assertion_invalid';
    const key = w.passkeys.get(assertion.credentialId)?.key;
    if (!key) return 'passkey_unknown';
    let client;
    try {
      client = JSON.parse(Buffer.from(assertion.clientDataJSON, 'base64url').toString('utf8'));
    } catch {
      return 'assertion_invalid';
    }
    if (client?.type !== 'webauthn.get' || client.challenge !== value || !allowed.has(client.origin)) return 'assertion_invalid';
    const authData = Buffer.from(assertion.authenticatorData, 'base64url');
    if (authData.length < 37) return 'assertion_invalid';
    const rpIdHash = sha256(new URL(client.origin).hostname);
    if (!authData.subarray(0, 32).equals(rpIdHash)) return 'assertion_invalid';
    const flags = authData[32];
    // User present (0x01) and user verified (0x04): the passkey's own check passed on the person's device.
    if ((flags & 0x01) === 0 || (flags & 0x04) === 0) return 'assertion_invalid';
    const signed = Buffer.concat([authData, sha256(Buffer.from(assertion.clientDataJSON, 'base64url'))]);
    let ok = false;
    try {
      ok = verifySignature('sha256', signed, { key, dsaEncoding: 'der' }, Buffer.from(assertion.signature, 'base64url'));
    } catch {
      ok = false;
    }
    return ok ? null : 'assertion_invalid';
  }

  async function act(action, body) {
    const { walletId, payload } = body ?? {};
    const refused = checkAssertion({ walletId, action, payload, challenge: body?.challenge, assertion: body?.assertion });
    if (refused) return { status: 403, body: { error: refused } };
    const w = wallets.get(walletId);
    if (action === 'sign') {
      if (typeof payload?.message !== 'string' || payload.message.length > 10_000) return { status: 400, body: { error: 'bad_request' } };
      const signature = await accounts.privateKeyToAccount(w.privateKey).signMessage({ message: payload.message });
      return { status: 200, body: { signature, address: w.address } };
    }
    if (action === 'signtyped') {
      const t = payload?.typedData;
      if (
        !t ||
        typeof t !== 'object' ||
        typeof t.primaryType !== 'string' ||
        !t.domain ||
        typeof t.domain !== 'object' ||
        !t.types ||
        typeof t.types !== 'object' ||
        !t.message ||
        typeof t.message !== 'object'
      )
        return { status: 400, body: { error: 'bad_request' } };
      let signature;
      try {
        signature = await accounts
          .privateKeyToAccount(w.privateKey)
          .signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      } catch {
        return { status: 400, body: { error: 'bad_request' } };
      }
      return { status: 200, body: { signature, address: w.address } };
    }
    if (action === 'sendtx') return sendTransaction(w, payload);
    if (action === 'export') {
      // Checked again here: two challenges issued before the first export are both spent by it.
      if (w.exportedAt !== null) return spent(w);
      w.exportedAt = now();
      onChange();
      return { status: 200, body: { privateKey: w.privateKey, address: w.address, label: 'TEST' } };
    }
    // recovery: a second passkey the person registered, added only with an assertion from a passkey already bound.
    const key = importPasskey(payload?.passkey);
    if (!key) return { status: 400, body: { error: 'passkey_invalid' } };
    w.passkeys.set(payload.passkey.credentialId, { spki: payload.passkey.publicKey, key });
    onChange();
    return { status: 200, body: { added: true, passkeys: w.passkeys.size } };
  }

  /**
   * A transaction from the wallet on the TEST chain, after the person's passkey (J-wallet-24 #4): the payload the
   * challenge committed to names the chain, the contract, the call data, the value and the wallet's nonce. The provider
   * prices it from the chain (estimated gas, the chain's fees), signs it with the wallet's key and sends it, once per
   * nonce: the same request again answers the hash already sent, never a second transfer.
   */
  async function sendTransaction(w, payload) {
    const tx = payload?.transaction;
    const hex = (v) => typeof v === 'string' && /^0x[0-9a-fA-F]*$/.test(v);
    if (
      !tx ||
      typeof tx !== 'object' ||
      !Number.isSafeInteger(tx.chainId) ||
      typeof tx.to !== 'string' ||
      !/^0x[0-9a-fA-F]{40}$/.test(tx.to) ||
      !hex(tx.data) ||
      !hex(tx.value) ||
      !Number.isSafeInteger(tx.nonce) ||
      tx.nonce < 0
    )
      return { status: 400, body: { error: 'bad_request' } };
    const rpc = nodeFor(tx.chainId);
    if (!rpc) return { status: 503, body: { error: 'chain_unavailable' } };
    const key = `${w.walletId}:${tx.nonce}`;
    const done = sent.get(key);
    if (done) return { status: 200, body: { hash: done, address: w.address, again: true } };
    try {
      if (Number(BigInt(await rpc('eth_chainId', []))) !== tx.chainId) return { status: 400, body: { error: 'wrong_chain' } };
      const call = { from: w.address, to: tx.to, data: tx.data, value: tx.value };
      const gas = BigInt(await rpc('eth_estimateGas', [call]));
      const gasPrice = BigInt(await rpc('eth_gasPrice', []));
      const tip = BigInt(await rpc('eth_maxPriorityFeePerGas', []));
      const raw = await accounts.privateKeyToAccount(w.privateKey).signTransaction({
        type: 'eip1559',
        chainId: tx.chainId,
        to: tx.to,
        data: tx.data,
        value: BigInt(tx.value),
        nonce: tx.nonce,
        gas,
        maxFeePerGas: gasPrice + tip,
        maxPriorityFeePerGas: tip,
      });
      const hash = await rpc('eth_sendRawTransaction', [raw]);
      sent.set(key, hash);
      return { status: 200, body: { hash, address: w.address, again: false } };
    } catch (err) {
      // The chain refused it (no gas, a revert in the estimate): nothing was sent.
      return { status: 422, body: { error: 'chain_refused', detail: String(err instanceof Error ? err.message : err).slice(0, 300) } };
    }
  }

  /** The page's chain reads through the provider's connection: read-only methods only. */
  async function read(body) {
    const { method, params, chainId } = body ?? {};
    if (typeof method !== 'string' || !RPC_READS.has(method) || !Array.isArray(params))
      return { status: 400, body: { error: 'bad_request' } };
    if (chainId !== undefined && !Number.isSafeInteger(chainId)) return { status: 400, body: { error: 'bad_request' } };
    const rpc = nodeFor(chainId);
    if (!rpc) return { status: 503, body: { error: 'chain_unavailable' } };
    try {
      return { status: 200, body: { result: await rpc(method, params) } };
    } catch (err) {
      return { status: 200, body: { error: String(err instanceof Error ? err.message : err).slice(0, 300) } };
    }
  }

  /** The provider's whole state, for its own state file: the TEST keys and the passkeys' PUBLIC keys. */
  function snapshot() {
    return {
      label: 'TEST',
      wallets: [...wallets.values()].map((w) => ({
        walletId: w.walletId,
        ownerRef: w.ownerRef,
        privateKey: w.privateKey,
        exportedAt: w.exportedAt,
        passkeys: [...w.passkeys].map(([credentialId, p]) => ({ credentialId, publicKey: p.spki })),
      })),
    };
  }

  for (const w of saved?.wallets ?? []) {
    const passkeys = new Map();
    for (const p of w.passkeys ?? []) {
      const key = importPasskey({ ...p, algorithm: -7 });
      if (key) passkeys.set(p.credentialId, { spki: p.publicKey, key });
    }
    const address = accounts.privateKeyToAccount(w.privateKey).address;
    const exportedAt = typeof w.exportedAt === 'number' ? w.exportedAt : null;
    wallets.set(w.walletId, { walletId: w.walletId, ownerRef: w.ownerRef, privateKey: w.privateKey, address, exportedAt, passkeys });
    byOwner.set(w.ownerRef, w.walletId);
  }

  return { createWallet, getWallet, challenge, act, read, wallets, challenges, snapshot };
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024) throw new Error('too large');
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

/** The provider behind loopback HTTP. Nothing it answers or logs carries a key, except `export` to the person. */
/** One JSON-RPC call to the TEST chain at `url`: the result, or a throw with the node's error. */
function chainRpc(url) {
  let id = 0;
  return async (method, params) => {
    id += 1;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: AbortSignal.timeout(8000),
    });
    const body = await res.json();
    if (body.error) throw new Error(body.error.message ?? JSON.stringify(body.error));
    return body.result;
  };
}

/**
 * `TEST_WALLET_PROVIDER_RPC_URLS`: JSON `{"<chainId>": "<node url>"}`, each other chain's node (#11353); blank: none.
 * Anything else throws, so a typo never starts a provider that silently reads only its one chain.
 */
export function walletNodeUrls(raw) {
  const text = (raw ?? '').trim();
  if (text === '') return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('TEST_WALLET_PROVIDER_RPC_URLS must be JSON {"<chainId>": "<url>"}');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error('TEST_WALLET_PROVIDER_RPC_URLS must be JSON {"<chainId>": "<url>"}');
  for (const [id, url] of Object.entries(parsed))
    if (!/^[1-9][0-9]{0,15}$/.test(id) || typeof url !== 'string' || !/^https?:\/\//.test(url))
      throw new Error(`TEST_WALLET_PROVIDER_RPC_URLS: chain ${JSON.stringify(id)} needs an http(s) node URL`);
  return parsed;
}

export async function serveTestWalletProvider({ host, port, appEnv, origins, accounts, stateFile, rpcUrl, rpcUrls = {} }) {
  refuseTestProviderOutsideTest(appEnv);
  // Its state lives in its own file in the TEST stack's state folder (mode 0600), so a restart keeps every TEST wallet
  // svc-protocol has recorded. Never a svc-* database, never a log.
  let saved = null;
  if (stateFile && fs.existsSync(stateFile)) saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const provider = createTestWalletProvider({
    origins,
    accounts: accounts ?? (await loadViemAccounts()),
    rpc: rpcUrl ? chainRpc(rpcUrl) : null,
    nodes: Object.fromEntries(Object.entries(rpcUrls).map(([id, url]) => [id, chainRpc(url)])),
    saved,
    onChange: () => {
      if (!stateFile) return;
      fs.mkdirSync(path.dirname(stateFile), { recursive: true });
      fs.writeFileSync(`${stateFile}.tmp`, JSON.stringify(provider.snapshot()), { mode: 0o600 });
      fs.renameSync(`${stateFile}.tmp`, stateFile);
    },
  });
  const server = http.createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    try {
      const url = new URL(req.url ?? '/', 'http://provider');
      const p = url.pathname;
      if (req.method === 'GET' && p === '/health') return send(200, { ok: true, label: 'TEST', name: TEST_WALLET_PROVIDER_LABEL });
      if (req.method === 'POST' && p === '/server/wallets') {
        const r = provider.createWallet(await readJson(req));
        return send(r.status, r.body);
      }
      const read = /^\/server\/wallets\/([A-Za-z0-9_-]{1,128})$/.exec(p);
      if (req.method === 'GET' && read) {
        const r = provider.getWallet(read[1]);
        return send(r.status, r.body);
      }
      if (req.method === 'POST' && p === '/client/challenge') {
        const r = provider.challenge(await readJson(req));
        return send(r.status, r.body);
      }
      if (req.method === 'POST' && p === '/client/rpc') {
        const r = await provider.read(await readJson(req));
        return send(r.status, r.body);
      }
      const action = /^\/client\/(sign|signtyped|sendtx|export|recovery)$/.exec(p);
      if (req.method === 'POST' && action) {
        const r = await provider.act(action[1], await readJson(req));
        return send(r.status, r.body);
      }
      return send(404, { error: 'not_found' });
    } catch {
      return send(400, { error: 'bad_request' });
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const url = `http://${host}:${server.address().port}`;
  process.stdout.write(`${JSON.stringify({ msg: 'test-wallet-provider.listening', label: 'TEST', url })}\n`);
  return { server, url, provider };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  serveTestWalletProvider({
    host: process.env.TEST_WALLET_PROVIDER_HOST ?? '127.0.0.1',
    port: Number(process.env.TEST_WALLET_PROVIDER_PORT ?? STACK_PORTS['test-wallet-provider']),
    appEnv: process.env.APP_ENV,
    origins: (process.env.TEST_WALLET_PROVIDER_ORIGINS ?? stackUrl('customer', 'localhost')).split(',').map((o) => o.trim()),
    stateFile: process.env.TEST_WALLET_PROVIDER_STATE_FILE || undefined,
    rpcUrl: process.env.TEST_WALLET_PROVIDER_RPC_URL || undefined,
    rpcUrls: walletNodeUrls(process.env.TEST_WALLET_PROVIDER_RPC_URLS),
  }).catch((err) => {
    process.stderr.write(`test-wallet-provider: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
