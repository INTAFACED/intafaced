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
const TICKET_ACTIONS = new Set(['sign', 'signtyped', 'sendtx']);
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
  'eth_getTransactionCount',
  'eth_estimateGas',
  'eth_gasPrice',
  'eth_maxPriorityFeePerGas',
]);
export const TEST_WALLET_PROVIDER_CLIENT_PATH = '/__test-wallet-provider';

export async function loadViemAccounts() {
  const req = createRequire(path.join(REPO, 'services', 'svc-protocol', 'package.json'));
  const [accounts, { keccak256 }] = await Promise.all(
    ['viem/accounts', 'viem'].map((name) => import(pathToFileURL(req.resolve(name)).href)),
  );
  return { ...accounts, keccak256 };
}

/** By these a node says that a transaction itself can't go in as it is. Any other word, or none, says nothing about where it is. */
const TURNED_DOWN =
  /insufficient funds|insufficient balance|intrinsic gas|exceeds block gas limit|gas limit too high|max priority fee|underpriced|less than block base fee|nonce too low|nonce is too low/i;
/** Another word for yes. */
const HAS_IT = /already known|known transaction|already imported/i;
/** Something else has that number already, and this one offers too little to take its place. */
const TOO_LITTLE = /underpriced/i;
/** What takes the place of another one: a node wants a tenth more of both fees. */
const above = (fee) => (fee * 9n) / 8n + 1n;
const most = (...all) => all.reduce((a, b) => (a > b ? a : b));
/** So long a request that nobody answered can still reach the node. */
const LATE_MS = 2 * 60_000;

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
  /**
   * By wallet and network, what was signed to be handed in: under which number, what it says, its hash and the thing itself. It is written down before it
   * goes out, because the network goes on when this one starts again. `isOpen`: nobody knows whether the node got it, last asked `at`. `isOver`: it can't go in
   * as it was signed. `isUntold`: whoever sent it hasn't heard that it went out.
   */
  const sent = new Map(Object.entries(saved?.sent ?? {}));
  const turns = new Map();
  const OPEN_PER_WALLET = 8;
  const KEPT_SENDS = 50;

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
    if (action === 'sendtx') return sendTransaction(w, payload, body.ticket);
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

  async function sendTransaction(w, payload, ticket) {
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
      tx.nonce < 0 ||
      (tx.urgent !== undefined && tx.urgent !== true)
    )
      return { status: 400, body: { error: 'bad_request' } };
    const rpc = nodeFor(tx.chainId);
    if (!rpc) return { status: 503, body: { error: 'chain_unavailable' } };
    // Each network counts a wallet's transactions from zero, so the same number on another one is another transaction.
    const key = `${w.walletId}:${tx.chainId}`;
    // One at a time, so that two devices never get the same number for two payments.
    const turn = (turns.get(key) ?? Promise.resolve()).then(() => sendInTurn(w, tx, { key, rpc, ticket }));
    turns.set(key, turn);
    return turn.finally(() => turns.get(key) === turn && turns.delete(key));
  }

  /**
   * What the network has counts, under every number, and so does what was handed in without an answer. What the node had and lost is over: nobody else holds a
   * copy of it. As long as something of this payment may be on its way, nobody hears that nothing was sent, and the same goes under no other number.
   */
  async function sendInTurn(w, tx, { key, rpc, ticket }) {
    const says = b64url(sha256([tx.to, tx.data, BigInt(tx.value === '0x' ? '0x0' : tx.value)].join('|').toLowerCase()));
    const refused = (error, detail = error) => ({ status: 422, body: { error, detail } });
    /** How long ago that one was signed goes along, so that whoever wants it once more knows of which one they are asked. */
    const wentBefore = (one, detail) => ({
      status: 422,
      body: { error: 'already_waiting', detail, ...(one.signedAt === undefined ? {} : { agoMs: now() - one.signedAt }) },
    });
    const wordsOf = (err) => String(err instanceof Error ? err.message : err).slice(0, 300);
    const list = () => sent.get(key) ?? [];
    const write = (next) => {
      const before = sent.get(key);
      sent.set(key, next.slice(-KEPT_SENDS));
      try {
        onChange();
      } catch (err) {
        if (before) sent.set(key, before);
        else sent.delete(key);
        throw err;
      }
    };
    const change = (one, how) => write(list().map((other) => (other.hash === one.hash ? { ...other, ...how } : other)));
    const ends = (one) => change(one, { isOpen: false, isOver: true, raw: undefined });
    const isLate = (one) => now() - (one.at ?? 0) >= LATE_MS;
    const isKnown = async (one) => (await rpc('eth_getTransactionByHash', [one.hash])) !== null;
    const wentOut = (one, again) => {
      change(one, { isOpen: false, isOver: false, isUntold: false });
      return { status: 200, body: { hash: one.hash, address: w.address, again } };
    };
    let lastNo = '';
    // Frozen since, or nobody could say: then nothing goes out, also not once more.
    let why = null;
    /** `under`: the number of the one that goes, which isn't the one asked for when an earlier one goes in again. */
    const mayGoOut = async (under = tx.nonce) => {
      const { chainId, to, data } = tx;
      why = await heldNow(w, ticket, { is: 'transaction', chainId, from: w.address, to, value: tx.value, data, nonce: under });
      return why === null;
    };
    /** 'out': the node has it. 'no': it doesn't, and as it is signed it never will. 'open': nobody can say. */
    const handIn = async (one, isFirst = false) => {
      try {
        await rpc('eth_sendRawTransaction', [one.raw]);
        return 'out';
      } catch (err) {
        const isThere = HAS_IT.test(wordsOf(err)) || (await isKnown(one).catch(() => null));
        if (isThere) return 'out';
        if (err?.isAnswer !== true) change(one, { isOpen: true, at: now() });
        if (isThere === null || err?.isAnswer !== true) return 'open';
        // While an earlier try of it can still be on its way to the node, a no to this one says nothing about that.
        lastNo = wordsOf(err);
        if (isFirst ? TURNED_DOWN.test(lastNo) : !one.isOpen || isLate(one)) return 'no';
        return 'open';
      }
    };
    const unknown = { status: 503, body: { error: 'not_known' } };
    const asks = async () => {
      const [price, tip] = [BigInt(await rpc('eth_gasPrice', [])), BigInt(await rpc('eth_maxPriorityFeePerGas', []))];
      return { each: price + tip, tip };
    };
    /**
     * Signs it for these fees, writes it down and hands it in. What goes into a block before this one can make the same call dearer than it was when the
     * network was asked, and with too little gas it is undone. So it takes half as much again, as far as the wallet can promise that. Unused gas costs nothing.
     */
    const signs = async (needs, { each, tip }) => {
      const has = BigInt(await rpc('eth_getBalance', [w.address, 'latest']));
      const more = (needs * 3n) / 2n;
      const gas = has - BigInt(tx.value) < more * each ? needs : more;
      const raw = await accounts.privateKeyToAccount(w.privateKey).signTransaction({
        type: 'eip1559',
        chainId: tx.chainId,
        to: tx.to,
        data: tx.data,
        value: BigInt(tx.value),
        nonce: tx.nonce,
        gas,
        maxFeePerGas: each,
        maxPriorityFeePerGas: tip,
      });
      const hash = accounts.keccak256(raw);
      const one = {
        nonce: tx.nonce,
        says,
        hash,
        raw,
        each: String(each),
        tip: String(tip),
        isOpen: true,
        at: now(),
        signedAt: now(),
        isUntold: true,
      };
      write([...list(), one]);
      return { one, said: await handIn(one, true) };
    };
    /**
     * A stop, and the fee that a stop needs first, wait behind nothing: they take the first number that no block has, for more than what hangs there. Only one
     * of the two can go in. What gives way is noted as open until then, so that it isn't paid a second time under another number meanwhile.
     */
    const goAhead = async (those, mined) => {
      const there = await Promise.all(those.map(async (one) => ({ one, at: await rpc('eth_getTransactionByHash', [one.hash]) })));
      const same = there.findIndex(({ one, at }) => at && one.says === says);
      if (tx.nonce < mined) return same >= 0 ? wentOut(there[same].one, true) : refused('number_used', 'another payment has this number');
      const ask = await asks();
      // One that the node turned away is in nobody's place, so it makes the next one no dearer.
      const paid = there.map(({ one, at }) => ({
        counts: !one.isOver || at !== null,
        each: BigInt(one.each ?? at?.maxFeePerGas ?? at?.gasPrice ?? 0),
        tip: BigInt(one.tip ?? at?.maxPriorityFeePerGas ?? at?.gasPrice ?? 0),
      }));
      if (same >= 0 && paid[same].each >= ask.each) return wentOut(there[same].one, true);
      const taken = paid.filter((one) => one.counts);
      let fees = {
        each: most(ask.each, ...taken.map((one) => above(one.each))),
        tip: most(ask.tip, ...taken.map((one) => above(one.tip))),
      };
      const gas = BigInt(await rpc('eth_estimateGas', [{ from: w.address, to: tx.to, data: tx.data, value: tx.value }, 'latest']));
      for (let i = 0; i < 8; i += 1) {
        if (!(await mayGoOut())) return kept(why);
        const { one, said } = await signs(gas, fees);
        if (said === 'open') return unknown;
        if (said === 'out') {
          for (const { one: gone } of there) if (gone.says !== says && !gone.isOver) change(gone, { isOpen: true, at: now() });
          return wentOut(one, false);
        }
        ends(one);
        // Somebody sent with this key elsewhere, and nobody tells how much that one pays.
        if (!TOO_LITTLE.test(lastNo)) break;
        fees = { each: 2n * fees.each, tip: 2n * fees.tip + 1n };
      }
      return refused('chain_refused', 'the network turned it down');
    };
    try {
      if (Number(BigInt(await rpc('eth_chainId', []))) !== tx.chainId) return { status: 400, body: { error: 'wrong_chain' } };
      const mined = Number(BigInt(await rpc('eth_getTransactionCount', [w.address, 'latest'])));
      const those = list().filter((one) => one.nonce === tx.nonce);
      if (tx.urgent) return await goAhead(those, mined);
      for (const one of those)
        if (await isKnown(one)) return one.says === says ? wentOut(one, true) : refused('number_used', 'another payment has this number');
      if (tx.nonce < mined) {
        // One that the node had and doesn't show any more lies in an old block. One that it never had lost its number to something else.
        const old = those.filter((one) => !one.isOpen && !one.isOver).at(-1);
        if (old) return old.says === says ? wentOut(old, true) : refused('number_used', 'another payment has this number');
        for (const one of those) ends(one);
      }
      for (const one of list()) {
        const isPast = one.nonce < mined;
        if (one.says !== says || one.nonce === tx.nonce || (isPast && !one.isOpen && !one.isUntold)) continue;
        if (await isKnown(one)) {
          // Also when it is in a block by now: they hear of it before they pay it once more.
          change(one, { isOpen: false, isOver: false, isUntold: false });
          return wentBefore(one, 'the same payment went out before');
        }
        if (isPast) ends(one);
        if (isPast || !one.isOpen) continue;
        // Nobody knows where that one is. So that very one goes in again, and never a second one beside it.
        const others = list().filter((other) => other.nonce === one.nonce && other.hash !== one.hash && !other.isOver);
        const isTaken = (await Promise.all(others.map(isKnown))).includes(true);
        const said = isTaken ? (isLate(one) ? 'no' : 'open') : (await mayGoOut(one.nonce)) ? await handIn(one) : 'open';
        if (said === 'out') change(one, { isOpen: false, isUntold: false });
        if (said !== 'no') return wentBefore(one, 'the same payment may be on its way');
        ends(one);
      }
      // Under one number only one can ever go in. So the very same one goes in again, and once that can't, another one may be signed for it.
      for (const one of tx.nonce < mined ? [] : those.filter((each) => each.says === says && each.raw)) {
        if (!(await mayGoOut())) return one.isOpen ? unknown : kept(why);
        const said = await handIn(one);
        if (said === 'out') return wentOut(one, false);
        if (said === 'open') return unknown;
        ends(one);
      }
      const call = { from: w.address, to: tx.to, data: tx.data, value: tx.value };
      const gas = BigInt(await rpc('eth_estimateGas', [call]));
      const fees = await asks();
      // The last thing before it is signed and sent. No answer is a no, and nothing went out.
      if (!(await mayGoOut())) return kept(why);
      const { one, said } = await signs(gas, fees);
      if (said === 'out') return wentOut(one, false);
      if (said === 'open') return unknown;
      ends(one);
      return refused('chain_refused', 'the network turned it down');
    } catch (err) {
      return list().some((one) => one.says === says && one.isOpen) ? unknown : refused('chain_refused', wordsOf(err));
    }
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
      sent: Object.fromEntries(sent),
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
    // The node itself said so. Without that nobody can say what it did with the question.
    if (body.error) throw Object.assign(new Error(body.error.message ?? JSON.stringify(body.error)), { isAnswer: true });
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
    ...(asks ? { staysHere: asksFirst(asks) } : {}),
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
