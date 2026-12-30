import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify as verifySignature } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { STACK_PORTS, stackUrl } from './local-test-facts.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TEST_WALLET_PROVIDER_LABEL = 'Passkey wallet provider';
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const ACTIONS = new Set(['sign', 'signtyped', 'sendtx', 'export', 'recovery']);
/** What a wallet's owner may do without a passkey. Taking the key out and adding a passkey still ask for one. */
const TICKET_ACTIONS = new Set(['sign', 'signtyped', 'sendtx', 'handedin']);
/** So many of the last ones it tells, as our own service does (`HANDED_IN_TOLD`). */
const TOLD = 20;
const CLOSINGS = 5_000;
/** So many of the newest blocks can still be replaced. */
const DEEP = 3;
const TICKET_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RPC_READS = new Set([
  'eth_chainId',
  'eth_blockNumber',
  'eth_getBlockByNumber',
  'eth_getBalance',
  'eth_call',
  'eth_getTransactionReceipt',
  'eth_getTransactionByHash',
  'eth_getTransactionCount',
  'eth_estimateGas',
  'eth_gasPrice',
  'eth_maxPriorityFeePerGas',
]);
export const TEST_WALLET_PROVIDER_CLIENT_PATH = '/__test-wallet-provider';

const fromProtocol = createRequire(path.join(REPO, 'services', 'svc-protocol', 'package.json'));
export async function loadViemAccounts() {
  return import(pathToFileURL(fromProtocol.resolve('viem/accounts')).href);
}
const hashOf = (raw) => fromProtocol('viem').keccak256(raw);

function refuseTestProviderOutsideTest(appEnv) {
  if (appEnv !== 'dev' && appEnv !== 'test')
    throw new Error(
      `the Passkey wallet provider (the stack's TEST provider) runs only with APP_ENV=dev or test (got ${JSON.stringify(appEnv ?? null)})`,
    );
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const sha256 = (data) => createHash('sha256').update(data).digest();
const isB64url = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max && /^[A-Za-z0-9_-]+$/.test(v);

const payloadHash = (action, payload) => b64url(sha256(JSON.stringify([action, payload ?? null])));

export function createTestWalletProvider({
  origins,
  accounts,
  rpc = null,
  nodes = {},
  now = () => Date.now(),
  random = randomBytes,
  saved = null,
  onChange = () => {},
  noPasskey = false,
}) {
  const ticketKey = saved?.ticketKey ?? random(32).toString('hex');
  const allowed = new Set(origins);
  const nodeFor = (chainId) => (chainId !== undefined && Object.hasOwn(nodes, chainId) ? nodes[chainId] : rpc);
  const wallets = new Map();
  const byOwner = new Map();
  const challenges = new Map();
  /** What it gave to a network, newest first, by wallet and network. It is written down before the network gets it. `is`: 'there' once a node had it. */
  const handed = new Map(saved?.handed ?? []);
  const underway = new Set();
  /** What somebody was told of as not sent: an earlier press for it doesn't go any more. The next one has a higher `id`. */
  let closings = saved?.closings ?? [];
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

  function createWallet({ ownerRef, idempotencyKey, passkey }) {
    if (typeof ownerRef !== 'string' || !ownerRef || idempotencyKey !== `wallet:embedded:${ownerRef}`)
      return { status: 400, body: { error: 'bad_request' } };
    const existing = byOwner.get(ownerRef);
    if (existing) return { status: 200, body: publicWallet(wallets.get(existing)) };
    const bare = noPasskey && passkey === undefined;
    const key = bare ? null : importPasskey(passkey);
    if (!key && !bare) return { status: 400, body: { error: 'passkey_invalid' } };
    const privateKey = `0x${random(32).toString('hex')}`;
    const wallet = {
      walletId: `testw_${random(12).toString('hex')}`,
      ownerRef,
      privateKey,
      address: accounts.privateKeyToAccount(privateKey).address,
      exportedAt: null,
      passkeys: new Map(key ? [[passkey.credentialId, { spki: passkey.publicKey, key }]] : []),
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

  const sealed = (body) => createHmac('sha256', ticketKey).update(body).digest('hex');

  /** svc-protocol asks for it on behalf of the signed-in owner. It stands for a passkey at this TEST provider and nowhere else. */
  function ticketFor({ walletId, ownerRef } = {}) {
    const w = wallets.get(walletId);
    if (!noPasskey || !w || w.ownerRef !== ownerRef) return { status: 404, body: { error: 'not_found' } };
    const body = `${walletId}.${now() + TICKET_TTL_MS}`;
    return { status: 200, body: { ticket: `${body}.${sealed(body)}` } };
  }

  function checkTicket({ walletId, action, payload, ticket }) {
    const [forWallet, until, seal] = String(ticket).split('.');
    const made = Buffer.from(sealed(`${forWallet}.${until}`));
    const given = Buffer.from(seal ?? '');
    if (!noPasskey || !TICKET_ACTIONS.has(action) || !wallets.has(walletId) || forWallet !== walletId) return 'ticket_invalid';
    if (given.length !== made.length || !timingSafeEqual(given, made) || !(Number(until) > now())) return 'ticket_invalid';
    return namesMainnet(payload?.typedData) ? 'mainnet_refused' : null;
  }

  /** External: the venue's own words for its real network, in what a wallet signs and in what a trading key signs. */
  const namesMainnet = (typed) =>
    typed?.message?.hyperliquidChain === 'Mainnet' || (typed?.domain?.name === 'Exchange' && typed?.message?.source === 'a');

  function challenge({ walletId, action, payload }) {
    const w = wallets.get(walletId);
    if (!w) return { status: 404, body: { error: 'not_found' } };
    if (!ACTIONS.has(action)) return { status: 400, body: { error: 'bad_request' } };
    if (action === 'export' && w.exportedAt !== null) return spent(w);
    const t = now();
    for (const [k, c] of challenges) if (c.expiresAt <= t) challenges.delete(k);
    const open = [...challenges].filter(([, c]) => c.walletId === walletId);
    for (const [k] of open.slice(0, Math.max(0, open.length - OPEN_PER_WALLET + 1))) challenges.delete(k);
    const value = b64url(random(32));
    challenges.set(value, { walletId, action, hash: payloadHash(action, payload), expiresAt: now() + CHALLENGE_TTL_MS });
    return { status: 200, body: { challenge: value, allowCredentials: [...w.passkeys.keys()] } };
  }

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
    const refused =
      body?.ticket === undefined
        ? checkAssertion({ walletId, action, payload, challenge: body?.challenge, assertion: body?.assertion })
        : checkTicket({ walletId, action, payload, ticket: body.ticket });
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
    if (action === 'sendtx') return sendTransaction(w, payload, Number.isSafeInteger(body.closed) ? body.closed : 0);
    if (action === 'export') {
      if (w.exportedAt !== null) return spent(w);
      w.exportedAt = now();
      onChange();
      return { status: 200, body: { privateKey: w.privateKey, address: w.address, label: 'TEST' } };
    }
    const key = importPasskey(payload?.passkey);
    if (!key) return { status: 400, body: { error: 'passkey_invalid' } };
    w.passkeys.set(payload.passkey.credentialId, { spki: payload.passkey.publicKey, key });
    onChange();
    return { status: 200, body: { added: true, passkeys: w.passkeys.size } };
  }

  async function sendTransaction(w, payload, closed = 0) {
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
    // Each network counts a wallet's transactions from zero, so the same number on another one is another transaction.
    const of = `${w.walletId}:${tx.chainId}`;
    const key = `${of}:${tx.nonce}`;
    // Nobody can say yet what becomes of the one before it.
    if (underway.has(key)) return { status: 503, body: { error: 'underway' } };
    const isSame = (one) => one.nonce === tx.nonce && callOf(one) === callOf(tx);
    const before = (handed.get(of) ?? []).find((one) => one.nonce === tx.nonce);
    const isClosed = closings.some((it) => it.of === of && it.id > closed && covers(it, tx));
    // Nobody closes it from here on until it is through.
    if (isClosed && !(before && isSame(before))) return { status: 422, body: { error: 'closed' } };
    const again = () => ({ status: 200, body: { hash: before.hash, address: w.address, again: true } });
    underway.add(key);
    try {
      let is = 'gone';
      if (before) {
        // A network can lose what it had. As long as no node says so, it is there.
        const lost = before.is === 'there' && (await rpc('eth_getTransactionByHash', [before.hash]).catch(() => undefined)) === null;
        // The very same one goes in once more first. Without that, one that never got there would keep its number for good.
        is = before.is === 'there' && !lost ? 'there' : await give(before, rpc, of);
        // It lost those behind it too, and each of them holds a number up.
        if (lost) for (const one of (handed.get(of) ?? []).filter(({ nonce }) => nonce > tx.nonce).reverse()) await give(one, rpc, of);
      }
      if (is === 'there') return isSame(before) ? again() : { status: 423, body: { error: 'number_used' } };
      if (is === 'taken') {
        if (!isSame(before)) return { status: 423, body: { error: 'number_used' } };
        // Another one has its number, and below the newest blocks nothing takes that back: it never comes.
        if (!(await usedForGood(w, tx, rpc))) return { status: 502, body: { error: 'not_known' } };
        dropped(of, before);
        return { status: 409, body: { error: 'replaced' } };
      }
      if (is !== 'gone') return { status: 502, body: { error: 'not_known' } };
      return await signAndGive(w, tx, rpc, of);
    } finally {
      underway.delete(key);
    }
  }

  const dropped = (of, one) => {
    handed.set(
      of,
      handed.get(of).filter((other) => other !== one),
    );
    onChange();
  };

  async function usedForGood(w, tx, rpc) {
    try {
      const head = Number(await rpc('eth_blockNumber', []));
      const used = Number(await rpc('eth_getTransactionCount', [w.address, `0x${Math.max(head - DEEP, 0).toString(16)}`]));
      return used > tx.nonce;
    } catch {
      return false;
    }
  }

  /**
   * Gives it to the network, also a second time. `gone`: the node turned it down and doesn't know it. `taken`: another one has its number. `unknown`: nobody
   * says.
   */
  async function give(one, rpc, of) {
    const has = () => {
      one.is = 'there';
      onChange();
      return one.is;
    };
    try {
      one.hash = await rpc('eth_sendRawTransaction', [one.raw]);
      return has();
    } catch (err) {
      if (!(err instanceof NodeSaidNo)) return 'unknown';
      const there = await rpc('eth_getTransactionByHash', [one.hash]).catch(() => undefined);
      if (there) return String(there.hash).toLowerCase() === one.hash.toLowerCase() ? has() : 'unknown';
      if (there === undefined) return 'unknown';
      if (/nonce too low|underpriced/i.test(err.message)) return 'taken';
      dropped(of, one);
      return 'gone';
    }
  }

  /** Every answer below 500 is certain: it signed nothing and gave nothing away. */
  async function signAndGive(w, tx, rpc, of) {
    let raw;
    try {
      if (Number(BigInt(await rpc('eth_chainId', []))) !== tx.chainId) return { status: 400, body: { error: 'wrong_chain' } };
      const gasPrice = BigInt(await rpc('eth_gasPrice', []));
      const tip = BigInt(await rpc('eth_maxPriorityFeePerGas', []));
      // With the price in it the node also says when the wallet can't pay that.
      const call = { from: w.address, to: tx.to, data: tx.data, value: tx.value, maxFeePerGas: `0x${(gasPrice + tip).toString(16)}` };
      const gas = BigInt(await rpc('eth_estimateGas', [call]));
      raw = await accounts.privateKeyToAccount(w.privateKey).signTransaction({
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
    } catch (err) {
      return { status: 422, body: { error: 'chain_refused', detail: String(err instanceof Error ? err.message : err).slice(0, 300) } };
    }
    const one = { hash: hashOf(raw), nonce: tx.nonce, to: tx.to, value: tx.value, data: tx.data, raw };
    handed.set(of, [one, ...(handed.get(of) ?? [])].slice(0, TOLD));
    onChange();
    // Whoever asked hears only that nobody can say, unless it is there: it was signed. What became of it stands in the list.
    if ((await give(one, rpc, of)) !== 'there') return { status: 502, body: { error: 'not_known' } };
    return { status: 200, body: { hash: one.hash, address: w.address, again: false } };
  }

  /** What it gave to a network for a wallet. Whoever has a ticket shows it, as for a signature. */
  function handedIn({ walletId, chainId, ticket } = {}) {
    if (!wallets.has(walletId) || !Number.isSafeInteger(chainId)) return { status: 404, body: { error: 'not_found' } };
    const refused = noPasskey ? checkTicket({ walletId, action: 'handedin', ticket }) : null;
    if (refused) return { status: 403, body: { error: refused } };
    const list = (handed.get(`${walletId}:${chainId}`) ?? []).map(({ raw: _raw, is: _is, ...one }) => one);
    return { status: 200, body: { walletId, closed: closings[0]?.id ?? 0, handed: list } };
  }

  /** When that one isn't in the list, no earlier press for it goes any more. Answers like `handedIn`. `transaction` null: everything with that number. */
  function close({ walletId, chainId, ticket, nonce, transaction = null } = {}) {
    const said = handedIn({ walletId, chainId, ticket });
    if (said.status !== 200) return said;
    const of = `${walletId}:${chainId}`;
    let call;
    try {
      call = transaction && callOf(transaction);
    } catch {
      return { status: 400, body: { error: 'bad_request' } };
    }
    if (!Number.isSafeInteger(nonce) || nonce < 0) return { status: 400, body: { error: 'bad_request' } };
    if (underway.has(`${of}:${nonce}`)) return { status: 503, body: { error: 'underway' } };
    if ((handed.get(of) ?? []).some((one) => covers({ nonce, call }, one))) return said;
    closings = [{ of, nonce, call, id: (closings[0]?.id ?? 0) + 1 }, ...closings].slice(0, CLOSINGS);
    onChange();
    return handedIn({ walletId, chainId, ticket });
  }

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

  function snapshot() {
    return {
      label: 'TEST',
      ticketKey,
      handed: [...handed],
      closings,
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

  return { createWallet, getWallet, ticketFor, challenge, act, handedIn, close, read, wallets, challenges, snapshot };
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

const callOf = ({ to, value, data }) => `${to}:${BigInt(value)}:${data}`.toLowerCase();
/** `call` null: everything with that number. */
const covers = ({ nonce, call }, one) => nonce === one.nonce && (call === null || call === callOf(one));

/** The node answered, and the answer is no. Anything else that goes wrong says nothing. */
export class NodeSaidNo extends Error {}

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
    if (body.error) throw new NodeSaidNo(body.error.message ?? JSON.stringify(body.error));
    return body.result;
  };
}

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

export async function serveTestWalletProvider({
  host,
  port,
  appEnv,
  origins,
  accounts,
  stateFile,
  rpcUrl,
  rpcUrls = {},
  noPasskey = false,
}) {
  refuseTestProviderOutsideTest(appEnv);
  let saved = null;
  if (stateFile && fs.existsSync(stateFile)) saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const keep = () => {
    if (!stateFile) return;
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(`${stateFile}.tmp`, JSON.stringify(provider.snapshot()), { mode: 0o600 });
    fs.renameSync(`${stateFile}.tmp`, stateFile);
  };
  const provider = createTestWalletProvider({
    origins,
    accounts: accounts ?? (await loadViemAccounts()),
    rpc: rpcUrl ? chainRpc(rpcUrl) : null,
    nodes: Object.fromEntries(Object.entries(rpcUrls).map(([id, url]) => [id, chainRpc(url)])),
    saved,
    noPasskey,
    onChange: keep,
  });
  // A page that is open keeps its ticket through a restart.
  if (noPasskey && !saved?.ticketKey) keep();
  const server = http.createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    try {
      const url = new URL(req.url ?? '/', 'http://provider');
      const p = url.pathname;
      if (req.method === 'GET' && p === '/health') return send(200, { ok: true, label: 'TEST', name: TEST_WALLET_PROVIDER_LABEL });
      // The practice exchange needs only a yes or no. The site's proxy serves /client paths only.
      if (
        req.method === 'POST' &&
        p === '/server/test-wallet' &&
        !req.headers.origin &&
        req.headers['content-type'] === 'application/json'
      ) {
        const { address } = await readJson(req);
        if (typeof address !== 'string' || !/^0x[0-9a-f]{40}$/i.test(address)) return send(400, { error: 'bad_request' });
        const known = [...provider.wallets.values()].some((w) => w.address.toLowerCase() === address.toLowerCase());
        return send(200, { label: 'TEST', known });
      }
      if (req.method === 'POST' && p === '/server/wallets') {
        const r = provider.createWallet(await readJson(req));
        return send(r.status, r.body);
      }
      if (req.method === 'POST' && p === '/server/tickets') {
        const r = provider.ticketFor(await readJson(req));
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
      if (req.method === 'POST' && p === '/client/handedin') {
        const r = provider.handedIn(await readJson(req));
        return send(r.status, r.body);
      }
      if (req.method === 'POST' && p === '/client/close') {
        const r = provider.close(await readJson(req));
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
    noPasskey: process.env.TEST_WALLET_PROVIDER_NO_PASSKEY === 'on',
  }).catch((err) => {
    process.stderr.write(`test-wallet-provider: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
