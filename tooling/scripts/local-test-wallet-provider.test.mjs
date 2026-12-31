import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign as signWith } from 'node:crypto';
import http from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { asksFirst, createTestWalletProvider, loadViemAccounts, serveTestWalletProvider } from './local-test-wallet-provider.mjs';

const ORIGIN = 'http://localhost:3210';
const accounts = await loadViemAccounts();
const SESSION = '5e551011-0000-4000-8000-000000000001';
/** What the page does before each act: it asks, signed in, for a ticket for exactly this one. */
const wanted = (act, payload) => ({
  sessionId: SESSION,
  act,
  hash: createHash('sha256')
    .update(JSON.stringify([act, payload ?? null]))
    .digest('base64url'),
});
const ticketFor = (provider, { walletId, ownerRef }, act, payload) =>
  provider.ticketFor({ walletId, ownerRef, ...wanted(act, payload) }).body.ticket;
const { parseTransaction: parse } = await import(
  pathToFileURL(createRequire(new URL('../../services/svc-protocol/package.json', import.meta.url)).resolve('viem')).href
);
const sha256 = (d) => createHash('sha256').update(d).digest();

function passkey(id = 'cred-a') {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return {
    privateKey,
    wire: {
      credentialId: Buffer.from(id).toString('base64url'),
      publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
      algorithm: -7,
    },
  };
}

function assertion(pk, challenge, { origin = ORIGIN, rpId = new URL(origin).hostname, flags = 0x05, type = 'webauthn.get', signer } = {}) {
  const clientDataJSON = Buffer.from(JSON.stringify({ type, challenge, origin }));
  const authData = Buffer.concat([sha256(rpId), Buffer.from([flags]), Buffer.from([0, 0, 0, 1])]);
  const signature = signWith('sha256', Buffer.concat([authData, sha256(clientDataJSON)]), {
    key: signer ?? pk.privateKey,
    dsaEncoding: 'der',
  });
  return {
    credentialId: pk.wire.credentialId,
    clientDataJSON: clientDataJSON.toString('base64url'),
    authenticatorData: authData.toString('base64url'),
    signature: signature.toString('base64url'),
  };
}

function setup() {
  const provider = createTestWalletProvider({ origins: [ORIGIN], accounts });
  const pk = passkey();
  const made = provider.createWallet({ ownerRef: 'person-1', idempotencyKey: 'wallet:embedded:person-1', passkey: pk.wire });
  assert.equal(made.status, 200);
  return { provider, pk, wallet: made.body };
}

async function signWithPasskey(provider, wallet, pk, message, opts = {}) {
  const ch = provider.challenge({ walletId: wallet.walletId, action: 'sign', payload: { message } });
  assert.equal(ch.status, 200);
  return provider.act('sign', {
    walletId: wallet.walletId,
    payload: { message: opts.signedMessage ?? message },
    challenge: ch.body.challenge,
    assertion: assertion(pk, ch.body.challenge, opts),
  });
}

test('export answers the key once (J-dex-protocol-08 #9): a later request, or a second challenge issued before it, gets no key', async () => {
  const { provider, pk, wallet } = setup();
  const exportWith = (ch) =>
    provider.act('export', {
      walletId: wallet.walletId,
      challenge: ch.body.challenge,
      assertion: assertion(pk, ch.body.challenge),
      ticket: ticketFor(provider, wallet, 'export'),
    });
  const first = provider.challenge({ walletId: wallet.walletId, action: 'export' });
  const raced = provider.challenge({ walletId: wallet.walletId, action: 'export' });
  assert.equal(raced.status, 200);
  const shown = await exportWith(first);
  assert.equal(shown.status, 200);
  assert.equal(accounts.privateKeyToAccount(shown.body.privateKey).address, wallet.address);
  const late = await exportWith(raced);
  assert.equal(late.status, 410);
  assert.equal(late.body.error, 'export_spent');
  assert.equal(late.body.privateKey, undefined);
  assert.match(late.body.exportedAt, /^\d{4}-\d{2}-\d{2}T/);
  const again = provider.challenge({ walletId: wallet.walletId, action: 'export' });
  assert.equal(again.status, 410);
  assert.equal(again.body.error, 'export_spent');
  assert.equal(again.body.challenge, undefined);
  assert.equal(JSON.stringify(again.body).includes(shown.body.privateKey.slice(2)), false);
  assert.equal((await signWithPasskey(provider, wallet, pk, 'still mine')).status, 200);
});

test('signs a venue action’s EIP-712 typed data only after a passkey assertion for that exact payload (J-wallet-22 #8)', async () => {
  const { provider, pk, wallet } = setup();
  const req = createRequire(new URL('../../services/svc-protocol/package.json', import.meta.url));
  const { recoverTypedDataAddress } = await import(pathToFileURL(req.resolve('viem')).href);
  const typedData = {
    domain: { name: 'INTAFACED TEST venue simulator', version: '1', chainId: 1337000 },
    types: {
      Action: [
        { name: 'kind', type: 'string' },
        { name: 'payload', type: 'string' },
      ],
    },
    primaryType: 'Action',
    message: { kind: 'approve_agent', payload: '{"agentAddress":"0x00000000000000000000000000000000000000a1"}' },
  };
  const ch = provider.challenge({ walletId: wallet.walletId, action: 'signtyped', payload: { typedData } });
  assert.equal(ch.status, 200);
  const signed = await provider.act('signtyped', {
    walletId: wallet.walletId,
    payload: { typedData },
    challenge: ch.body.challenge,
    assertion: assertion(pk, ch.body.challenge),
  });
  assert.equal(signed.status, 200);
  assert.equal(
    (await recoverTypedDataAddress({ ...typedData, signature: signed.body.signature })).toLowerCase(),
    wallet.address.toLowerCase(),
  );

  const other = {
    ...typedData,
    message: { ...typedData.message, payload: '{"agentAddress":"0x00000000000000000000000000000000000000b2"}' },
  };
  const ch2 = provider.challenge({ walletId: wallet.walletId, action: 'signtyped', payload: { typedData } });
  const swapped = await provider.act('signtyped', {
    walletId: wallet.walletId,
    payload: { typedData: other },
    challenge: ch2.body.challenge,
    assertion: assertion(pk, ch2.body.challenge),
  });
  assert.equal(swapped.body.error, 'challenge_invalid');
  const ch3 = provider.challenge({ walletId: wallet.walletId, action: 'sign', payload: { typedData } });
  const crossed = await provider.act('signtyped', {
    walletId: wallet.walletId,
    payload: { typedData },
    challenge: ch3.body.challenge,
    assertion: assertion(pk, ch3.body.challenge),
  });
  assert.equal(crossed.body.error, 'challenge_invalid');
  const ch4 = provider.challenge({ walletId: wallet.walletId, action: 'signtyped', payload: { typedData } });
  const unverified = await provider.act('signtyped', {
    walletId: wallet.walletId,
    payload: { typedData },
    challenge: ch4.body.challenge,
    assertion: assertion(pk, ch4.body.challenge, { flags: 0x01 }),
  });
  assert.equal(unverified.status, 403);
});

test('#11353: a read goes to the node of the chain it names, and to no other', async () => {
  const node = (id) => async () => id;
  const provider = createTestWalletProvider({ origins: [ORIGIN], accounts, rpc: node('0x14a34'), nodes: { 421614: node('0x66eee') } });
  const read = async (chainId) => (await provider.read({ method: 'eth_chainId', params: [], chainId })).body.result;
  assert.equal(await read(421614), '0x66eee');
  assert.equal(await read(84532), '0x14a34');
});

test('J-wallet-24 #4: a transaction is signed and sent only after the passkey, once per nonce, and is the wallet’s own', async () => {
  const sentRaw = [];
  let has = '0xde0b6b3a7640000';
  const rpc = async (method, params) => {
    if (method === 'eth_chainId') return '0x14a34';
    if (method === 'eth_getBalance') return has;
    if (method === 'eth_estimateGas') return '0xc350';
    if (method === 'eth_gasPrice') return '0x3b9aca00';
    if (method === 'eth_maxPriorityFeePerGas') return '0x1';
    if (method === 'eth_getTransactionCount') return '0x0';
    if (method === 'eth_getTransactionByHash') return { hash: params[0] };
    if (method === 'eth_sendRawTransaction') return (sentRaw.push(params[0]), `0x${'ab'.repeat(32)}`);
    throw new Error(`unexpected ${method}`);
  };
  const provider = createTestWalletProvider({ origins: [ORIGIN], accounts, rpc });
  const pk = passkey();
  const wallet = provider.createWallet({ ownerRef: 'p', idempotencyKey: 'wallet:embedded:p', passkey: pk.wire }).body;
  const transaction = { chainId: 84532, to: `0x${'d0'.repeat(20)}`, data: '0xa9059cbb', value: '0x0', nonce: 0 };
  const send = async (payload, opts = {}) => {
    const ch = provider.challenge({ walletId: wallet.walletId, action: 'sendtx', payload });
    return provider.act('sendtx', {
      walletId: wallet.walletId,
      payload: opts.sentPayload ?? payload,
      challenge: ch.body.challenge,
      assertion: assertion(opts.pk ?? pk, ch.body.challenge),
    });
  };
  assert.equal((await send({ transaction }, { pk: passkey('cred-x') })).status, 403);
  assert.equal((await send({ transaction }, { sentPayload: { transaction: { ...transaction, to: `0x${'ee'.repeat(20)}` } } })).status, 403);
  assert.equal(sentRaw.length, 0);
  const first = await send({ transaction });
  assert.equal(first.status, 200);
  assert.equal(first.body.again, false);
  assert.equal(sentRaw.length, 1);
  const req = createRequire(new URL('../../services/svc-protocol/package.json', import.meta.url));
  const viem = await import(pathToFileURL(req.resolve('viem')).href);
  const parsed = viem.parseTransaction(sentRaw[0]);
  assert.equal(parsed.chainId, 84532);
  assert.equal(parsed.nonce, 0);
  // Catches: a stop that is undone because something else went into the block before it and made it dearer.
  assert.equal(parsed.gas, 75_000n);
  assert.equal((await viem.recoverTransactionAddress({ serializedTransaction: sentRaw[0] })).toLowerCase(), wallet.address.toLowerCase());
  const again = await send({ transaction });
  assert.deepEqual([again.status, again.body.hash, again.body.again, sentRaw.length], [200, first.body.hash, true, 1]);
  assert.equal((await send({ transaction: { ...transaction, chainId: 1, nonce: 1 } })).body.error, 'wrong_chain');
  assert.equal(sentRaw.length, 1);
  // Catches: a wallet with just enough for the fee that can send nothing any more.
  has = `0x${(50_000n * parsed.maxFeePerGas).toString(16)}`;
  assert.equal((await send({ transaction: { ...transaction, data: '0x', nonce: 1 } })).status, 200);
  assert.equal(viem.parseTransaction(sentRaw[1]).gas, 50_000n);
});

// Catches: money, a right or the key itself out of a wallet that signs by itself, although its person's account is paused.
test('a wallet asks before it signs anything at all, and signs nothing without a clear yes', async () => {
  const secret = 'a-secret-of-this-test-and-of-nothing-else';
  const asked = [];
  let answer = [200, '{"held":null}'];
  const service = http.createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    asked.push({ at: req.url, by: req.headers['x-intafaced-service'], ...JSON.parse(body) });
    if (answer === null) return;
    res.writeHead(answer[0]);
    res.end(answer[1]);
  });
  await new Promise((done) => service.listen(0, '127.0.0.1', done));
  const sentRaw = [];
  const rpc = async (method, params) =>
    method === 'eth_chainId'
      ? '0x14a34'
      : method === 'eth_sendRawTransaction'
        ? (sentRaw.push(params[0]), `0x${'ab'.repeat(32)}`)
        : method === 'eth_getTransactionCount'
          ? '0x0'
          : method === 'eth_getTransactionByHash'
            ? { hash: params[0], maxFeePerGas: '0x1' }
            : '0xc350';
  const url = `http://127.0.0.1:${service.address().port}`;
  const time = 1_700_000_000_000;
  const provider = createTestWalletProvider({
    origins: [ORIGIN],
    accounts,
    rpc,
    noPasskey: true,
    now: () => time,
    // Nothing is built where this runs. Whether the service takes the real signature is asked in its own `signing-door.test.ts`.
    staysHere: asksFirst({ url, secret, timeoutMs: 1_000, signs: (by) => ({ 'x-intafaced-service': by }) }),
  });
  const { walletId, address } = provider.createWallet({ ownerRef: 'p', idempotencyKey: 'wallet:embedded:p' }).body;
  const byTicket = (action, payload) =>
    provider.act(action, { walletId, payload, ticket: ticketFor(provider, { walletId, ownerRef: 'p' }, action, payload) });
  const pk = passkey();
  const withKey = provider.createWallet({ ownerRef: 'q', idempotencyKey: 'wallet:embedded:q', passkey: pk.wire }).body.walletId;
  const byPasskey = (action, payload) => {
    const { challenge } = provider.challenge({ walletId: withKey, action, payload }).body;
    const isKey = action === 'export' || action === 'recovery';
    const ticket = isKey ? ticketFor(provider, { walletId: withKey, ownerRef: 'q' }, action, payload) : undefined;
    return provider.act(action, { walletId: withKey, payload, challenge, assertion: assertion(pk, challenge), ticket });
  };
  const SHOP = `0x${'d0'.repeat(20)}`;
  let nonce = 0;
  const transaction = () => ({ chainId: 84532, to: SHOP, data: '0x1234', value: '0x5', nonce });
  const send = (more = {}) => byTicket('sendtx', { transaction: { ...transaction(), ...more } });
  const types = { TakeBack: [{ name: 'link', type: 'bytes32' }] };
  const typedData = { domain: { name: 'x' }, types, primaryType: 'TakeBack', message: { link: `0x${'1'.repeat(64)}` } };
  /** Every way to have something signed, and what is asked about it. */
  const roads = [
    [() => send({ nonce: ++nonce }), { is: 'transaction', chainId: 84532, from: address, to: SHOP, value: '0x5', data: '0x1234' }],
    [
      () => send({ nonce: ++nonce, urgent: true }),
      { is: 'transaction', chainId: 84532, from: address, to: SHOP, value: '0x5', data: '0x1234' },
    ],
    [() => byTicket('sign', { message: 'hello' }), { is: 'message', bytes: 5 }],
    [
      () => byTicket('signtyped', { typedData }),
      { is: 'typed', from: address, primaryType: 'TakeBack', types, domain: typedData.domain, message: typedData.message },
    ],
    [() => byPasskey('sign', { message: 'für €' }), { is: 'message', bytes: 8 }],
    [() => byPasskey('recovery', { passkey: passkey('another').wire }), { is: 'key' }],
    [() => byPasskey('export'), { is: 'key' }],
  ];
  try {
    for (const no of [
      [200, '{"held":"frozen"}'],
      [200, '{"held":"unanswered"}'],
      [200, '{"held":"over day"}'],
      [200, '{}'],
      [200, 'null'],
      [500, '{"held":null}'],
      null,
    ]) {
      answer = no;
      for (const [sign] of no === null ? roads.slice(0, 1) : roads) {
        const said = await sign();
        const why = ['frozen', 'over day'].find((one) => no?.[1].includes(one)) ?? 'unanswered';
        assert.deepEqual(said, { status: 409, body: { error: 'kept_back', why } });
      }
    }
    answer = [200, '{"held":"old ticket"}'];
    assert.deepEqual(await send(), { status: 409, body: { error: 'kept_back', why: 'old ticket' } });
    assert.equal(sentRaw.length, 0);
    answer = [200, '{"held":null}'];
    for (const [sign, act] of roads) {
      asked.length = 0;
      assert.equal((await sign()).status, 200);
      const [by, person] = [{ at: '/internal/embedded-wallet/stays-here', by: 'local-test-stack' }, act.is === 'key' ? 'q' : null];
      assert.equal(asked.length, 1, 'once, right before');
      const { userId, ticket, ...rest } = asked[0];
      // Its number goes along, so that the same transaction asked for twice counts once.
      assert.deepEqual(rest, { ...by, act: act.is === 'transaction' ? { ...act, nonce } : act });
      assert.deepEqual(ticket, userId === 'p' || act.is === 'key' ? { at: time, sessionId: SESSION } : null);
      if (person) assert.equal(userId, person);
    }
    assert.equal(sentRaw.length, 2);
    // One that is out already is only told again.
    answer = [200, '{"held":"frozen"}'];
    assert.equal((await send()).body.again, true);
    assert.equal(sentRaw.length, 2);
  } finally {
    service.closeAllConnections();
    service.close();
  }
});

test('the same number on another network is another transaction, and only a repeat on its own network is the first one', async () => {
  const sentTo = [];
  const hashes = [];
  const node = (chain) => async (method, params) => {
    if (method === 'eth_chainId') return chain;
    if (method === 'eth_sendRawTransaction') return (sentTo.push(chain), hashes.push(accounts.keccak256(params[0])), hashes.at(-1));
    return '0xc350';
  };
  const nodes = { 11155111: node('0xaa36a7') };
  const provider = createTestWalletProvider({ origins: [ORIGIN], accounts, rpc: node('0x14a34'), nodes });
  const pk = passkey();
  const { walletId } = provider.createWallet({ ownerRef: 'p', idempotencyKey: 'wallet:embedded:p', passkey: pk.wire }).body;
  const send = async (chainId) => {
    const payload = { transaction: { chainId, to: `0x${'d0'.repeat(20)}`, data: '0x', value: '0x0', nonce: 0 } };
    const { challenge } = provider.challenge({ walletId, action: 'sendtx', payload }).body;
    return (await provider.act('sendtx', { walletId, payload, challenge, assertion: assertion(pk, challenge) })).body;
  };
  const [there, here] = [(await send(11155111)).hash, (await send(84532)).hash];
  assert.deepEqual([there, here], hashes);
  assert.notEqual(there, here);
  const again = [await send(11155111), await send(84532)];
  assert.deepEqual(
    again.map((one) => [one.hash, one.again]),
    [
      [there, true],
      [here, true],
    ],
  );
  assert.deepEqual(sentTo, ['0xaa36a7', '0x14a34']);
});

/** A network with a waiting line, that can lose what it took. */
function waitingLine() {
  const pool = new Map();
  let mined = 0;
  const rpc = async (method, params) => {
    if (method === 'eth_chainId') return '0x14a34';
    if (method === 'eth_getTransactionCount') return `0x${mined.toString(16)}`;
    if (method === 'eth_getTransactionByHash') return pool.has(params[0]) ? { hash: params[0] } : null;
    if (method !== 'eth_sendRawTransaction') return `0x${price.toString(16)}`;
    await new Promise((resolve) => setImmediate(resolve));
    const hash = accounts.keccak256(params[0]);
    handed.push(hash);
    if (says === 'nothing') throw new Error('The operation was aborted due to timeout');
    if (says !== 'yes' && says !== 'yes, and nobody hears it') throw Object.assign(new Error(says), { isAnswer: true });
    // What has a number gives it up only to one that pays a tenth more of both.
    const [one, has] = [parse(params[0]), [...pool].find(([, raw]) => parse(raw).nonce === parse(params[0]).nonce)];
    if (has && has[0] !== hash) {
      const old = parse(has[1]);
      const isLess = (fee) => one[fee] * 10n < old[fee] * 11n;
      if (isLess('maxFeePerGas') || isLess('maxPriorityFeePerGas'))
        throw Object.assign(new Error('replacement transaction underpriced'), { isAnswer: true });
      pool.delete(has[0]);
    }
    pool.set(hash, params[0]);
    if (says !== 'yes') throw new Error('The operation was aborted due to timeout');
    return hash;
  };
  /** What it was given, in this order, and what it does with the next ones. */
  const handed = [];
  let says = 'yes';
  let price = 50_000n;
  return {
    asks: (what) => (price = what),
    pool,
    handed,
    rpc,
    does: (what) => (says = what),
    forget: (hash) => pool.delete(hash),
    mine: () => (mined += 1),
  };
}
const paying = (provider, walletId) => (nonce, to, urgent) => {
  const transaction = {
    chainId: 84532,
    to: `0x${to.repeat(20)}`,
    data: '0x',
    value: '0x1',
    nonce,
    ...(urgent === undefined ? {} : { urgent }),
  };
  const ticket = ticketFor(provider, { walletId, ownerRef: 'p' }, 'sendtx', { transaction });
  return provider.act('sendtx', { walletId, ticket, payload: { transaction } });
};
const walletAt = (how) => {
  const provider = createTestWalletProvider({ origins: [ORIGIN], accounts, noPasskey: true, ...how });
  const { walletId } = provider.createWallet({ ownerRef: 'p', idempotencyKey: 'wallet:embedded:p' }).body;
  return { provider, pay: paying(provider, walletId) };
};

// Catches: "sent" with the hash of somebody else's payment, and one that goes in twice because it waits under a later number too.
test('a number is one payment, and the same payment never waits under two numbers', async () => {
  const line = waitingLine();
  const { provider, pay } = walletAt({ rpc: line.rpc });
  // Two devices read the same number at the same moment.
  const both = await Promise.all([pay(0, 'aa'), pay(0, 'bb')]);
  assert.deepEqual(
    both.map((one) => [one.status, one.body.error]),
    [
      [200, undefined],
      [422, 'number_used'],
    ],
  );
  const later = await pay(1, 'bb');
  assert.equal(later.status, 200);
  // The network lost the first one, and still has the second.
  line.forget(both[0].body.hash);
  assert.equal((await pay(0, 'bb')).body.error, 'already_waiting');
  // Started again, it still knows.
  const again = walletAt({ rpc: line.rpc, saved: JSON.parse(JSON.stringify(provider.snapshot())) });
  assert.equal((await again.pay(0, 'bb')).body.error, 'already_waiting');
  // Something else may take the free number, and what waits goes on.
  const other = await again.pay(0, 'cc');
  assert.deepEqual([other.status, other.body.again, line.pool.size], [200, false, 2]);
  line.mine();
  line.mine();
  assert.equal((await again.pay(2, 'bb')).status, 200, 'paid once more because somebody asked for it');
});

// Catches: a wallet that says "sent" for good after the network lost its payments, and never sends anything again.
test('what the network lost can be paid again under the same number', async () => {
  const line = waitingLine();
  const { pay } = walletAt({ rpc: line.rpc });
  const [first, second] = [await pay(0, 'aa'), await pay(1, 'bb')];
  line.forget(first.body.hash);
  line.forget(second.body.hash);
  const anew = await pay(0, 'bb');
  assert.deepEqual([anew.status, anew.body.again, line.pool.size], [200, false, 1]);
  assert.equal((await pay(0, 'bb')).body.again, true);
});

// Catches: one payment that goes out twice, because the node took it and its answer never came. "Nothing was sent" is told, and whoever hears that pays again.
test('a payment whose answer is lost never goes out a second time, and nobody hears that it didn’t go', async () => {
  const again = (provider, line) => walletAt({ rpc: line.rpc, saved: JSON.parse(JSON.stringify(provider.snapshot())) });
  for (const [what, isTaken] of [
    ['yes, and nobody hears it', true],
    ['nothing', false],
  ])
    for (const restarts of [false, true])
      for (const number of [0, 1]) {
        const line = waitingLine();
        // The node says nothing for a while, also not whether it has it.
        let isAway = false;
        line.does(what);
        const rpc = async (method, params) => {
          if (isAway && method !== 'eth_sendRawTransaction') throw new Error('The operation was aborted due to timeout');
          if (method === 'eth_sendRawTransaction' && line.handed.length === 0) isAway = true;
          return line.rpc(method, params);
        };
        const one = walletAt({ rpc });
        const said = await one.pay(0, 'aa');
        assert.deepEqual([said.status, said.body.error], [503, 'not_known']);
        assert.equal((await one.pay(0, 'aa')).status, 503, 'as long as the node says nothing');
        isAway = false;
        line.does('yes');
        const { pay } = restarts ? again(one.provider, line) : { pay: paying(one.provider, [...one.provider.wallets.keys()][0]) };
        const next = await pay(number, 'aa');
        // Under its own number it is the very same one. Under the next one it is told that it is out already.
        assert.deepEqual(
          [next.status, next.body.error],
          number === 0 ? [200, undefined] : [422, 'already_waiting'],
          `${what}, ${restarts}`,
        );
        assert.deepEqual([line.pool.size, new Set(line.handed).size], [1, 1], `${what}, ${restarts}, ${isTaken}`);
        line.mine();
        assert.equal((await pay(1, 'aa')).status, 200, 'and once more when somebody wants that after they heard of the first');
      }
});

// Catches: the same with a node that puts it into a block at once, so that nothing waits any more when it is pressed again.
test('one that went in without a word is told of before the same is paid again, once', async () => {
  const line = waitingLine();
  let isAway = false;
  const { pay } = walletAt({
    rpc: async (method, params) => {
      if (isAway && method === 'eth_getTransactionByHash') throw new Error('The operation was aborted due to timeout');
      return line.rpc(method, params);
    },
  });
  [isAway] = [true, line.does('yes, and nobody hears it')];
  assert.equal((await pay(0, 'aa')).status, 503);
  [isAway] = [false, line.does('yes'), line.mine()];
  assert.equal((await pay(1, 'bb')).status, 200, 'something else goes on');
  const told = await pay(2, 'aa');
  assert.equal(told.body.error, 'already_waiting');
  assert.ok(told.body.agoMs >= 0 && told.body.agoMs < 60_000, 'and when that was');
  assert.equal((await pay(2, 'aa')).status, 200);
  assert.equal(line.pool.size, 3);
});

// Catches: "we don’t know" for good, about one that the node turned away.
test('a clear no of the node is one, and what it says nothing clear about isn’t', async () => {
  let time = Date.UTC(2026, 11, 31);
  const line = waitingLine();
  const { pay } = walletAt({ rpc: line.rpc, now: () => time });
  line.does('insufficient funds for gas * price + value');
  assert.deepEqual((await pay(0, 'aa')).body.error, 'chain_refused');
  line.does('yes');
  assert.equal((await pay(0, 'aa')).status, 200);
  line.mine();

  line.does('nothing');
  assert.equal((await pay(1, 'bb')).status, 503);
  // A first try of it can still be on its way to the node, so a no to the second one says little.
  line.does('max fee per gas less than block base fee');
  assert.equal((await pay(1, 'bb')).status, 503);
  assert.equal((await pay(2, 'bb')).body.error, 'already_waiting');
  time += 3 * 60_000;
  assert.equal((await pay(1, 'bb')).body.error, 'chain_refused');
  line.does('yes');
  assert.equal((await pay(2, 'bb')).status, 200, 'after that it is over');
  assert.equal(line.pool.size, 2);
});

// Catches: a payment that goes out though nobody could write it down first, so that the next start knows nothing of it.
test('what can’t be written down doesn’t go out', async () => {
  const line = waitingLine();
  let isFull = false;
  const { pay } = walletAt({
    rpc: line.rpc,
    onChange: () => {
      if (isFull) throw new Error('no space left');
    },
  });
  isFull = true;
  assert.equal((await pay(0, 'aa')).body.error, 'chain_refused');
  assert.equal(line.handed.length, 0);
  isFull = false;
  assert.equal((await pay(0, 'aa')).status, 200);
});

// Catches: a stop that stands behind a payment that hangs, and a payment that gave way to one and goes out later all the same, or twice.
test('an urgent one takes the place of what hangs, and what gave way is never paid beside it', async () => {
  let time = Date.UTC(2026, 11, 31);
  const line = waitingLine();
  const { provider, pay } = walletAt({ rpc: line.rpc, now: () => time });
  const [hangs, behind] = [await pay(0, 'aa'), await pay(1, 'bb')];
  const stop = await pay(0, 'cc', true);
  assert.deepEqual([stop.status, stop.body.again, line.handed.length], [200, false, 3], 'at the first try');
  assert.deepEqual([...line.pool.keys()].sort(), [stop.body.hash, behind.body.hash].sort(), 'one for each number');
  // Pressed again it is the same one, and on a network that asks for more it pays more, in the same place.
  assert.deepEqual([(await pay(0, 'cc', true)).body.hash, line.pool.size], [stop.body.hash, 2]);
  line.asks(500_000n);
  const dearer = await pay(0, 'cc', true);
  assert.deepEqual([dearer.status, line.pool.size, line.pool.has(stop.body.hash)], [200, 2, false]);
  line.asks(50_000n);
  // What gave way can still be somewhere, so the same isn't signed under another number. Started again, it still knows.
  const again = walletAt({ rpc: line.rpc, now: () => time, saved: JSON.parse(JSON.stringify(provider.snapshot())) });
  for (const one of [pay, again.pay]) assert.equal((await one(2, 'aa')).body.error, 'already_waiting');
  assert.equal((await pay(0, 'aa')).body.error, 'number_used');
  assert.equal(line.pool.has(hangs.body.hash), false);
  line.mine();
  line.mine();
  assert.equal((await pay(2, 'aa')).status, 200, 'once the other one is in, it can be paid');
  assert.equal(line.pool.size, 3);
});

// Catches: a stop that hears "you did this before", or "we don’t know yet", because of one of its own that never came through.
test('an urgent one goes also when the same is out under another number, or nobody answered about it', async () => {
  const line = waitingLine();
  const { pay } = walletAt({ rpc: line.rpc });
  await pay(0, 'aa');
  assert.equal((await pay(1, 'cc', true)).status, 200);
  assert.equal((await pay(0, 'cc', true)).status, 200);
  assert.equal(line.pool.size, 2);
  line.does('nothing');
  assert.equal((await pay(0, 'dd', true)).status, 503);
  line.does('yes');
  assert.equal((await pay(0, 'dd', true)).status, 200);
  assert.equal(line.pool.size, 2);
  // One that is in a block is told as that, also when a block came between the look and the press.
  const last = await pay(0, 'dd', true);
  line.mine();
  assert.equal((await pay(0, 'dd', true)).body.hash, last.body.hash);
  assert.equal((await pay(0, 'ee', true)).body.error, 'number_used');
});

// Catches: a stop that stays out because something was sent with this key elsewhere, and nobody here knows what that one pays.
test('an urgent one finds out what it takes when it can’t be read, and gives up where only money is missing', async () => {
  const line = waitingLine();
  const elsewhere = walletAt({ rpc: line.rpc });
  line.asks(900_000n);
  await elsewhere.pay(0, 'aa');
  line.asks(50_000n);
  const saved = { ...JSON.parse(JSON.stringify(elsewhere.provider.snapshot())), sent: {} };
  const { pay } = walletAt({ rpc: line.rpc, saved });
  const stop = await pay(0, 'cc', true);
  assert.deepEqual([stop.status, [...line.pool.keys()]], [200, [stop.body.hash]]);
  const before = line.handed.length;
  line.does('insufficient funds for gas * price + value');
  assert.equal((await pay(0, 'dd', true)).body.error, 'chain_refused');
  assert.equal(line.handed.length, before + 1);
  // What the node turned away is in nobody's place, so pressing it once more costs no more than the first time.
  assert.equal((await pay(0, 'dd', true)).body.error, 'chain_refused');
  assert.equal(new Set(line.handed.slice(before)).size, 1);
});

// Catches: an urgent call that skips the question whether this person is frozen, or a page that says "urgent" in a way nobody meant.
test('an urgent one is asked about like every other', async () => {
  const line = waitingLine();
  let mayGo = false;
  const { pay } = walletAt({ rpc: line.rpc, staysHere: async () => (mayGo ? null : 'frozen') });
  assert.equal((await pay(0, 'cc', true)).body.error, 'kept_back');
  assert.equal(line.handed.length, 0);
  mayGo = true;
  assert.equal((await pay(0, 'cc', 'yes')).status, 400);
  assert.equal((await pay(0, 'cc', true)).status, 200);
});

// Catches: one payment that counts twice in somebody's day, because its second press is asked about under a number that nobody signs.
test('one that goes in again is asked about under its own number', async () => {
  const line = waitingLine();
  const asked = [];
  const { pay } = walletAt({ rpc: line.rpc, staysHere: async ({ act }) => (asked.push(act.nonce), null) });
  line.does('nothing');
  await pay(0, 'aa');
  line.does('yes');
  assert.equal((await pay(1, 'aa')).body.error, 'already_waiting');
  assert.deepEqual([...new Set(asked)], [0]);
  assert.equal(line.pool.size, 1);
});

const transfer = (net) => ({ message: { hyperliquidChain: net } });
const TYPED = {
  domain: { name: 'HyperliquidSignTransaction', version: '1', chainId: 421614 },
  types: { Approve: [{ name: 'hyperliquidChain', type: 'string' }] },
  primaryType: 'Approve',
};

test('without a passkey a wallet signs only for its owner, and never for the real exchange, a key or a second passkey', async () => {
  let time = Date.parse('2026-12-24T00:00:00.000Z');
  const provider = createTestWalletProvider({ origins: [ORIGIN], accounts, noPasskey: true, now: () => time });
  const wallets = ['person-1', 'person-2'].map(
    (ownerRef) => provider.createWallet({ ownerRef, idempotencyKey: `wallet:embedded:${ownerRef}` }).body,
  );
  const [mine, theirs] = wallets;
  assert.notEqual(mine.address, theirs.address);
  const hello = { message: 'hello' };
  const [me, other] = ['person-1', 'person-2'].map((ownerRef) => ({ walletId: mine.walletId, ownerRef }));
  assert.equal(provider.ticketFor({ ...other, ...wanted('sign', hello) }).status, 404, 'only its owner gets a ticket');
  for (const odd of [{ sessionId: 'nobody' }, { sessionId: undefined }, { hash: 'x.y' }, { hash: undefined }])
    assert.equal(provider.ticketFor({ ...me, ...wanted('sign', hello), ...odd }).status, 400);
  assert.equal(provider.ticketFor({ ...me, ...wanted('everything', hello) }).status, 404);
  const act = (action, over = {}) => {
    const { payload = hello } = over;
    return provider.act(action, { walletId: mine.walletId, payload, ticket: ticketFor(provider, me, action, payload), ...over });
  };

  const signed = await act('sign');
  assert.equal(signed.status, 200);
  assert.equal(signed.body.address, mine.address);
  assert.equal((await act('signtyped', { payload: { typedData: { ...TYPED, ...transfer('Testnet') } } })).status, 200);

  const refused = async (what, action, over) => {
    const answer = await act(action, over);
    assert.equal(answer.status, 403, what);
    assert.equal(answer.body.signature ?? answer.body.privateKey, undefined, what);
    return answer.body.error;
  };
  await refused("another person's wallet", 'sign', { walletId: theirs.walletId });
  const ticket = ticketFor(provider, me, 'sign', hello);
  const parts = ticket.split('.');
  const rewritten = (at, to) => parts.map((part, i) => (i === at ? to : part)).join('.');
  await refused('a ticket rewritten for another wallet', 'sign', { walletId: theirs.walletId, ticket: rewritten(0, theirs.walletId) });
  await refused('a ticket rewritten to last longer', 'sign', { ticket: rewritten(1, String(time + 1)) });
  await refused('a ticket rewritten for another session', 'sign', { ticket: rewritten(2, SESSION.replace('1', '2')) });
  for (const forged of ['', 'x', parts.slice(0, -1).join('.'), null]) await refused(`a ticket "${forged}"`, 'sign', { ticket: forged });
  // Whoever gets hold of one can do nothing else with it, and what it is for only once.
  await refused('a ticket for other words', 'sign', { payload: { message: 'hello!' }, ticket });
  await refused('a ticket for another act', 'signtyped', { payload: { typedData: { ...TYPED, ...transfer('Testnet') } }, ticket });
  assert.equal((await act('sign', { ticket })).status, 200);
  await refused('a ticket that was used', 'sign', { ticket });
  await refused('the key itself', 'export', {});
  await refused('a second passkey', 'recovery', {});
  assert.equal(
    await refused('the real exchange', 'signtyped', { payload: { typedData: { ...TYPED, ...transfer('Mainnet') } } }),
    'mainnet_refused',
  );
  // Also with its passkey.
  const { provider: strict, pk, wallet } = setup();
  const typed = async (net) => {
    const payload = { typedData: { ...TYPED, ...transfer(net) } };
    const { challenge } = strict.challenge({ walletId: wallet.walletId, action: 'signtyped', payload }).body;
    return strict.act('signtyped', { walletId: wallet.walletId, payload, challenge, assertion: assertion(pk, challenge) });
  };
  assert.deepEqual(await typed('Mainnet'), { status: 403, body: { error: 'mainnet_refused' } });
  assert.equal((await typed('Testnet')).status, 200);
  const kept = ticketFor(provider, me, 'sign', hello);
  time += 60_000;
  await refused('a ticket that is over', 'sign', { ticket: kept });
});

// Catches: the key of a wallet given to whoever has its passkey in the hand, although nobody is signed in.
test('the key, and a second passkey, take somebody who is signed in beside the passkey', async () => {
  const { provider, pk, wallet } = setup();
  const by = (action, ticket) => {
    const { challenge } = provider.challenge({ walletId: wallet.walletId, action }).body;
    return provider.act(action, { walletId: wallet.walletId, challenge, assertion: assertion(pk, challenge), ticket });
  };
  for (const action of ['export', 'recovery'])
    for (const none of [undefined, null, '', ticketFor(provider, wallet, action === 'export' ? 'recovery' : 'export')])
      assert.deepEqual(await by(action, none), { status: 403, body: { error: 'ticket_invalid' } });
  assert.equal((await by('export', ticketFor(provider, wallet, 'export'))).status, 200);
});

test('a provider that does not leave the passkey out makes no wallet without one and takes no ticket', async () => {
  const open = createTestWalletProvider({ origins: [ORIGIN], accounts, noPasskey: true });
  const made = open.createWallet({ ownerRef: 'person-1', idempotencyKey: 'wallet:embedded:person-1' }).body;
  const ticket = ticketFor(open, made, 'sign', { message: 'hello' });
  const strict = createTestWalletProvider({ origins: [ORIGIN], accounts, saved: open.snapshot() });
  assert.equal(strict.createWallet({ ownerRef: 'person-2', idempotencyKey: 'wallet:embedded:person-2' }).status, 400);
  assert.equal(strict.ticketFor({ ...made, ...wanted('sign', { message: 'hello' }) }).status, 404);
  assert.equal((await strict.act('sign', { walletId: made.walletId, payload: { message: 'hello' }, ticket })).status, 403);
});

// Catches: covering an outside address or sending anything about the wallet's owner to the exchange.
test('only a wallet made here is eligible for practice network fees', async (t) => {
  const { server, url, provider } = await serveTestWalletProvider({
    host: '127.0.0.1',
    port: 0,
    appEnv: 'test',
    origins: [ORIGIN],
    accounts,
    noPasskey: true,
  });
  t.after(() => server.close());
  const { address } = provider.createWallet({ ownerRef: 'person', idempotencyKey: 'wallet:embedded:person' }).body;
  const ask = (a, headers = {}) =>
    fetch(`${url}/server/test-wallet`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ address: a }),
    });
  assert.deepEqual(await (await ask(address.toLowerCase())).json(), { label: 'TEST', known: true });
  assert.deepEqual(await (await ask(`0x${'ef'.repeat(20)}`)).json(), { label: 'TEST', known: false });
  assert.equal((await ask(address, { origin: ORIGIN })).status, 404);
  assert.equal(provider.wallets.size, 1);
});
