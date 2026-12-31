import fs from 'node:fs';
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

const viem = await import(
  pathToFileURL(createRequire(new URL('../../services/svc-protocol/package.json', import.meta.url)).resolve('viem')).href
);
const FIELDS = {
  type: 'eip1559',
  chainId: 84532,
  nonce: 0,
  to: viem.getAddress(`0x${'d0'.repeat(20)}`),
  value: 7n,
  data: '0xa9059cbb',
  gas: 60_000n,
  maxFeePerGas: 2n * 10n ** 9n,
  maxPriorityFeePerGas: 1n,
};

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
  const url = `http://127.0.0.1:${service.address().port}`;
  const time = 1_700_000_000_000;
  const provider = createTestWalletProvider({
    origins: [ORIGIN],
    accounts,
    rpc: async () => '0x14a34',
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
  const unsigned = viem.serializeTransaction(FIELDS);
  const send = () => byTicket('signtx', { unsigned });
  const types = { TakeBack: [{ name: 'link', type: 'bytes32' }] };
  const typedData = { domain: { name: 'x' }, types, primaryType: 'TakeBack', message: { link: `0x${'1'.repeat(64)}` } };
  /** Every way to have something signed, and what is asked about it. Its number goes along, so the same transaction asked for twice counts once. */
  const roads = [
    [
      send,
      {
        is: 'transaction',
        chainId: 84532,
        from: address,
        to: FIELDS.to.toLowerCase(),
        value: '0x7',
        data: FIELDS.data,
        nonce: FIELDS.nonce,
      },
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
        assert.equal(said.body.signed, undefined);
        const why = ['frozen', 'over day'].find((one) => no?.[1].includes(one)) ?? 'unanswered';
        assert.deepEqual(said, { status: 409, body: { error: 'kept_back', why } });
      }
    }
    answer = [200, '{"held":"old ticket"}'];
    assert.deepEqual(await send(), { status: 409, body: { error: 'kept_back', why: 'old ticket' } });
    answer = [200, '{"held":null}'];
    for (const [sign, act] of roads) {
      asked.length = 0;
      assert.equal((await sign()).status, 200);
      const [by, person] = [{ at: '/internal/embedded-wallet/stays-here', by: 'local-test-stack' }, act.is === 'key' ? 'q' : null];
      assert.equal(asked.length, 1, 'once, right before');
      const { userId, ticket, ...rest } = asked[0];
      assert.deepEqual(rest, { ...by, act });
      assert.deepEqual(ticket, userId === 'p' || act.is === 'key' ? { at: time, sessionId: SESSION } : null);
      if (person) assert.equal(userId, person);
    }
  } finally {
    service.closeAllConnections();
    service.close();
  }
});

test('J-wallet-24 #4: a transaction is signed only after the passkey, is the wallet’s own to the last field, and is sent to nobody', async () => {
  const asked = [];
  const node = (id) => async (method) => (asked.push(method), id);
  const nodes = { 11155111: node('0xaa36a7'), 421614: node('0x1') };
  const provider = createTestWalletProvider({ origins: [ORIGIN], accounts, rpc: null, nodes: { ...nodes, 84532: node('0x14a34') } });
  const pk = passkey();
  const { walletId, address } = provider.createWallet({ ownerRef: 'p', idempotencyKey: 'wallet:embedded:p', passkey: pk.wire }).body;
  const sign = (fields, opts = {}) => {
    const payload = { unsigned: typeof fields === 'string' ? fields : viem.serializeTransaction(fields) };
    const { challenge } = provider.challenge({ walletId, action: 'signtx', payload }).body;
    return provider.act('signtx', {
      walletId,
      payload: opts.given ? { unsigned: viem.serializeTransaction(opts.given) } : payload,
      challenge,
      assertion: assertion(opts.pk ?? pk, challenge),
    });
  };
  assert.equal((await sign(FIELDS, { pk: passkey('cred-x') })).status, 403);
  assert.equal((await sign(FIELDS, { given: { ...FIELDS, value: 8n } })).status, 403);
  for (const fields of [FIELDS, { ...FIELDS, value: 0n, nonce: 5, data: '0x', chainId: 11155111 }]) {
    const { status, body } = await sign(fields);
    assert.deepEqual([status, body.address], [200, address]);
    const { r, s, yParity } = viem.parseTransaction(body.signed);
    assert.equal(body.signed, viem.serializeTransaction(fields, { r, s, yParity }));
    assert.equal(await viem.recoverTransactionAddress({ serializedTransaction: body.signed }), address);
  }
  const signed = (await sign(FIELDS)).body.signed;
  for (const [what, fields, status] of [
    ['a network without a node', { ...FIELDS, chainId: 1 }, 503],
    ['a node that is on another network', { ...FIELDS, chainId: 421614 }, 400],
    ['nothing that can be read', '0x02c0', 400],
    ['one that is signed already', signed, 400],
    ['one that makes a contract', { ...FIELDS, to: undefined }, 400],
  ]) {
    const answer = await sign(fields);
    assert.deepEqual([answer.status, answer.body.signed], [status, undefined], what);
  }
  assert.deepEqual([...new Set(asked)], ['eth_chainId'], 'no node gets anything');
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

// Catches: a stack that starts the wallet without the question whether its person is frozen, and a wallet that signs all the same.
test('without somebody to ask about a freeze it signs nothing, and the stack always names one', async (t) => {
  const { server, provider } = await serveTestWalletProvider({
    host: '127.0.0.1',
    port: 0,
    appEnv: 'test',
    origins: [ORIGIN],
    accounts,
    noPasskey: true,
  });
  t.after(() => server.close());
  const made = provider.createWallet({ ownerRef: 'person', idempotencyKey: 'wallet:embedded:person' }).body;
  const payload = { message: 'hello' };
  const said = await provider.act('sign', { walletId: made.walletId, payload, ticket: ticketFor(provider, made, 'sign', payload) });
  assert.deepEqual([said.status, said.body.why], [409, 'unanswered']);
  const stack = fs.readFileSync(new URL('./local-test-stack.mjs', import.meta.url), 'utf8');
  const starts = stack.match(/stateFile: path\.join\(STATE, 'test-wallet-provider\.json'\)/g) ?? [];
  assert.equal(starts.length, 2);
  assert.equal((stack.match(/^ *asks: walletAsks\(\),$/gm) ?? []).length, starts.length);
});
