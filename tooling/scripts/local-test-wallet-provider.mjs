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
const ACTIONS = new Set(['sign', 'signtyped', 'signtx', 'export', 'recovery']);
/** What a wallet's owner may do without a passkey. Taking the key out and adding a passkey still ask for one. */
const TICKET_ACTIONS = new Set(['sign', 'signtyped', 'signtx']);
/** These ask for both: the passkey, and somebody who is signed in. */
const SIGNED_IN_TOO = new Set(['export', 'recovery']);
/** The page asks for a ticket right before each act. */
const TICKET_TTL_MS = 60_000;
const SESSION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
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
const unsignedOf = (raw) => fromProtocol('viem').parseTransaction(raw);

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
  staysHere = async () => null,
}) {
  const ticketKey = saved?.ticketKey ?? random(32).toString('hex');
  const allowed = new Set(origins);
  const nodeFor = (chainId) => (chainId !== undefined && Object.hasOwn(nodes, chainId) ? nodes[chainId] : rpc);
  const wallets = new Map();
  const byOwner = new Map();
  const challenges = new Map();
  /** Tickets that did their one act, until they would have ended anyway. */
  const used = new Map();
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

  /**
   * svc-protocol asks for it on behalf of the signed-in owner, for one act and exactly what it says, once. Whoever else gets hold of it can do nothing but that
   * very thing with it. It stands for a passkey at this TEST provider and nowhere else.
   */
  function ticketFor({ walletId, ownerRef, sessionId, act, hash } = {}) {
    const w = wallets.get(walletId);
    if (!w || w.ownerRef !== ownerRef || !(SIGNED_IN_TOO.has(act) || (noPasskey && TICKET_ACTIONS.has(act))))
      return { status: 404, body: { error: 'not_found' } };
    if (typeof sessionId !== 'string' || !SESSION.test(sessionId) || !isB64url(hash, 64))
      return { status: 400, body: { error: 'bad_request' } };
    const body = [walletId, now(), sessionId, act, hash, random(9).toString('hex')].join('.');
    return { status: 200, body: { ticket: `${body}.${sealed(body)}` } };
  }

  function checkTicket({ walletId, action, payload, ticket }) {
    if (!noPasskey && TICKET_ACTIONS.has(action)) return 'ticket_invalid';
    const all = String(ticket);
    const [forWallet, at, , act, hash] = all.split('.');
    const made = Buffer.from(sealed(all.slice(0, all.lastIndexOf('.'))));
    const given = Buffer.from(all.slice(all.lastIndexOf('.') + 1));
    if (given.length !== made.length || !timingSafeEqual(given, made)) return 'ticket_invalid';
    if (forWallet !== walletId || !wallets.has(walletId) || act !== action || hash !== payloadHash(action, payload))
      return 'ticket_invalid';
    for (const [one, end] of used) if (end <= now()) used.delete(one);
    if (Number(at) + TICKET_TTL_MS <= now() || used.has(all)) return 'ticket_invalid';
    used.set(all, Number(at) + TICKET_TTL_MS);
    return null;
  }
  const givenTo = (ticket) => {
    if (ticket === undefined) return null;
    const [, at, sessionId] = String(ticket).split('.');
    return { at: Number(at), sessionId };
  };

  /** Why this isn't signed, asked right before it would be. Null: it may be. Nobody could say it: it isn't. */
  const heldNow = (w, ticket, act) => staysHere({ userId: w.ownerRef, ticket: givenTo(ticket), act }).catch(() => 'unanswered');
  const kept = (why) => ({ status: 409, body: { error: 'kept_back', why } });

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
    const isBoth = SIGNED_IN_TOO.has(action);
    const refused =
      (isBoth || body?.ticket === undefined
        ? checkAssertion({ walletId, action, payload, challenge: body?.challenge, assertion: body?.assertion })
        : null) ??
      (isBoth || body?.ticket !== undefined ? checkTicket({ walletId, action, payload, ticket: body?.ticket }) : null) ??
      (action === 'signtyped' && namesMainnet(payload?.typedData) ? 'mainnet_refused' : null);
    if (refused) return { status: 403, body: { error: refused } };
    const w = wallets.get(walletId);
    if (action === 'signtx') return signTransaction(w, payload, body.ticket);
    const { primaryType, types, domain, message } = payload?.typedData ?? {};
    const held = await heldNow(
      w,
      body.ticket,
      action === 'sign'
        ? { is: 'message', bytes: Buffer.byteLength(String(payload?.message ?? '')) }
        : action === 'signtyped'
          ? { is: 'typed', from: w.address, primaryType, types, domain, message }
          : { is: 'key' },
    );
    if (held !== null) return kept(held);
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

  /** It signs and sends nothing. Only for a network that it has a node for, and that this node is really on. */
  async function signTransaction(w, payload, ticket) {
    let tx;
    try {
      tx = unsignedOf(payload.unsigned);
    } catch {
      return { status: 400, body: { error: 'bad_request' } };
    }
    if (tx.type !== 'eip1559' || tx.r !== undefined || !tx.to) return { status: 400, body: { error: 'bad_request' } };
    const rpc = nodeFor(tx.chainId);
    if (!rpc) return { status: 503, body: { error: 'chain_unavailable' } };
    const on = await rpc('eth_chainId', []).then(Number, () => null);
    if (on === null) return { status: 503, body: { error: 'chain_unavailable' } };
    if (on !== tx.chainId) return { status: 400, body: { error: 'wrong_chain' } };
    // The last thing before it is signed.
    const { chainId, to, value = 0n, data = '0x', nonce = 0 } = tx;
    const goes = { is: 'transaction', chainId, from: w.address, to, value: `0x${value.toString(16)}`, data, nonce };
    const held = await heldNow(w, ticket, goes);
    if (held !== null) return kept(held);
    return { status: 200, body: { signed: await accounts.privateKeyToAccount(w.privateKey).signTransaction(tx), address: w.address } };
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

  return { createWallet, getWallet, ticketFor, challenge, act, read, wallets, challenges, snapshot };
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

/**
 * Whatever this wallet is asked to sign, svc-protocol is asked about first: nothing leaves it while its person's account is paused, or while nobody can
 * say whether it is.
 */
export function asksFirst({ url, secret, timeoutMs = 6_000, signs = null }) {
  return async (what) => {
    signs ??= (await import(pathToFileURL(path.join(REPO, 'packages', 'contracts', 'dist', 'service-auth.js')).href))
      .serviceAuthHeadersForBody;
    const body = JSON.stringify(what);
    const res = await fetch(`${url}/internal/embedded-wallet/stays-here`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...signs('local-test-stack', secret, body) },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const held = res.status === 200 ? (await res.json())?.held : undefined;
    return held === null || typeof held === 'string' ? held : 'unanswered';
  };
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
  asks = null,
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
    // Whoever starts it without saying whom it asks has a wallet that signs nothing.
    staysHere: asks ? asksFirst(asks) : async () => 'unanswered',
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
      if (req.method === 'POST' && p === '/client/rpc') {
        const r = await provider.read(await readJson(req));
        return send(r.status, r.body);
      }
      const action = /^\/client\/(sign|signtyped|signtx|export|recovery)$/.exec(p);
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
