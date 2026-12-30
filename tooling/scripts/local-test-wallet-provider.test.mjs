import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign as signWith } from 'node:crypto';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createTestWalletProvider, loadViemAccounts, NodeSaidNo, serveTestWalletProvider } from './local-test-wallet-provider.mjs';

const ORIGIN = 'http://localhost:3210';
const accounts = await loadViemAccounts();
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
    provider.act('export', { walletId: wallet.walletId, challenge: ch.body.challenge, assertion: assertion(pk, ch.body.challenge) });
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
  const rpc = async (method, params) => {
    if (method === 'eth_chainId') return '0x14a34';
    if (method === 'eth_estimateGas') return '0xc350';
    if (method === 'eth_gasPrice') return '0x3b9aca00';
    if (method === 'eth_maxPriorityFeePerGas') return '0x1';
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
  assert.equal((await viem.recoverTransactionAddress({ serializedTransaction: sentRaw[0] })).toLowerCase(), wallet.address.toLowerCase());
  const again = await send({ transaction });
  assert.deepEqual([again.status, again.body.hash, again.body.again, sentRaw.length], [200, first.body.hash, true, 1]);
  assert.equal((await send({ transaction: { ...transaction, chainId: 1, nonce: 1 } })).body.error, 'wrong_chain');
  assert.equal(sentRaw.length, 1);
});

test('the same number on another network is another transaction, and only a repeat on its own network is the first one', async () => {
  const sentTo = [];
  const node = (chain, hash) => async (method) => {
    if (method === 'eth_chainId') return chain;
    if (method === 'eth_sendRawTransaction') return (sentTo.push(chain), hash);
    return '0xc350';
  };
  const [here, there] = [`0x${'ab'.repeat(32)}`, `0x${'cd'.repeat(32)}`];
  const nodes = { 11155111: node('0xaa36a7', there) };
  const provider = createTestWalletProvider({ origins: [ORIGIN], accounts, rpc: node('0x14a34', here), nodes });
  const pk = passkey();
  const { walletId } = provider.createWallet({ ownerRef: 'p', idempotencyKey: 'wallet:embedded:p', passkey: pk.wire }).body;
  const send = async (chainId) => {
    const payload = { transaction: { chainId, to: `0x${'d0'.repeat(20)}`, data: '0x', value: '0x0', nonce: 0 } };
    const { challenge } = provider.challenge({ walletId, action: 'sendtx', payload }).body;
    return (await provider.act('sendtx', { walletId, payload, challenge, assertion: assertion(pk, challenge) })).body;
  };
  assert.deepEqual([(await send(11155111)).hash, (await send(84532)).hash], [there, here]);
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

// Catches: a page that says "nothing was sent" about what went out: after a lost answer, on another device, and after a restart.
test('it says what it gave to a network, to nobody without the ticket, and a no is certain', async () => {
  const state = { raw: null, sends: async () => `0x${'ab'.repeat(32)}`, gas: async () => '0xc350' };
  let saves = 0;
  const rpc = async (method, params) => {
    if (method === 'eth_chainId') return '0x14a34';
    if (method === 'eth_estimateGas') return state.gas();
    if (method === 'eth_sendRawTransaction') return ((state.raw = saves), state.sends());
    if (method === 'eth_getTransactionByHash') return { hash: params[0] };
    return '0x1';
  };
  const made = (saved) =>
    createTestWalletProvider({ origins: [ORIGIN], accounts, rpc, noPasskey: true, saved, onChange: () => void (saves += 1) });
  let provider = made(null);
  const { walletId } = provider.createWallet({ ownerRef: 'p', idempotencyKey: 'wallet:embedded:p' }).body;
  const { ticket } = provider.ticketFor({ walletId, ownerRef: 'p' }).body;
  const tx = (nonce, over = {}) => ({ chainId: 84532, to: `0x${'d0'.repeat(20)}`, data: '0x', value: '0x0', nonce, ...over });
  const send = (transaction) => provider.act('sendtx', { walletId, payload: { transaction }, ticket });
  const list = () => provider.handedIn({ walletId, chainId: 84532, ticket }).body.handed.map(({ nonce }) => nonce);

  for (const asked of [{}, { walletId }, { walletId, chainId: 84532 }, { walletId, chainId: 84532, ticket: `${ticket}0` }])
    assert.ok(provider.handedIn(asked).status >= 400);
  assert.deepEqual(list(), []);

  state.gas = async () => Promise.reject(new Error('insufficient funds'));
  assert.equal((await send(tx(0))).status, 422);
  assert.deepEqual(list(), [], 'nothing was signed');
  state.gas = async () => '0xc350';

  // The network took it, and its answer is lost.
  const before = saves;
  state.sends = async () => Promise.reject(new Error('timeout'));
  assert.equal((await send(tx(0))).status, 502, 'never a no, because it may be out');
  assert.ok(state.raw > before, 'it is written down before the network gets it');
  assert.deepEqual(list(), [0]);
  assert.ok(
    !JSON.stringify(provider.handedIn({ walletId, chainId: 84532, ticket }).body).includes('raw'),
    'the signed one itself is not told',
  );
  provider = made(JSON.parse(JSON.stringify(provider.snapshot())));
  assert.deepEqual(list(), [0], 'after a restart too');
  assert.equal((await send(tx(0, { value: '0x1' }))).status, 502, 'another one waits as long as nobody can say');
  state.sends = async () => Promise.reject(new NodeSaidNo('already known'));
  assert.deepEqual((await send(tx(0, { value: '0x1' }))).body.error, 'number_used', 'another one is not called sent with its hash');
  assert.equal((await send(tx(0))).body.again, true);

  let answer;
  state.sends = () => new Promise((resolve) => (answer = resolve));
  const [first, second] = [send(tx(1)), send(tx(1))];
  assert.equal((await second).status, 503, 'the same one while it is on its way');
  while (!answer) await new Promise((resolve) => setImmediate(resolve));
  answer(`0x${'cd'.repeat(32)}`);
  assert.equal((await first).status, 200);
  assert.deepEqual([(await send(tx(1))).body.again, list()], [true, [1, 0]]);

  state.sends = async () => `0x${'ef'.repeat(32)}`;
  for (let n = 2; n < 25; n += 1) await send(tx(n));
  assert.equal(list().length, 20);
});

// Catches: a tester's wallet that can't send any more, because the first one under a number was signed and never got to the network.
test('one that never got there gives its number back, one that did keeps it, and the very same one goes in again', async () => {
  const pool = new Map();
  let is = 'silent';
  let used = 0;
  let reads = true;
  const raws = [];
  const rpc = async (method, [given]) => {
    if (method === 'eth_chainId') return '0x14a34';
    if (method === 'eth_getTransactionByHash') return reads ? (pool.get(given) ?? null) : Promise.reject(new Error('timeout'));
    if (method === 'eth_blockNumber') return '0x9';
    if (method === 'eth_getTransactionCount') return given === undefined ? '0x0' : `0x${used}`;
    if (method !== 'eth_sendRawTransaction') return '0xc350';
    raws.push(given);
    if (is === 'silent') throw new Error('timeout');
    if (is !== 'takes') throw new NodeSaidNo(is);
    const hash = `0x${String(raws.length).padStart(64, '0')}`;
    pool.set(hash, { hash });
    return hash;
  };
  const provider = createTestWalletProvider({ origins: [ORIGIN], accounts, rpc, noPasskey: true });
  const { walletId } = provider.createWallet({ ownerRef: 'p', idempotencyKey: 'wallet:embedded:p' }).body;
  const { ticket } = provider.ticketFor({ walletId, ownerRef: 'p' }).body;
  const send = async (value, nonce = 0) => {
    const transaction = { chainId: 84532, to: `0x${'d0'.repeat(20)}`, data: '0x', value, nonce };
    return (await provider.act('sendtx', { walletId, payload: { transaction }, ticket })).status;
  };
  const list = () => provider.handedIn({ walletId, chainId: 84532, ticket }).body.handed.map(({ value }) => value);

  assert.deepEqual([await send('0x1'), await send('0x1'), await send('0x2')], [502, 502, 502]);
  assert.equal(new Set(raws).size, 1, 'nothing else was signed while nobody can say');
  is = 'nonce too low';
  assert.deepEqual([await send('0x1'), await send('0x2'), list()], [502, 423, ['0x1']]);
  is = 'insufficient funds';
  assert.deepEqual([await send('0x2'), list(), new Set(raws).size], [502, [], 2], 'the first was turned down, and then the second');
  is = 'takes';
  assert.deepEqual([await send('0x2'), await send('0x1'), await send('0x2'), list()], [200, 423, 200, ['0x2']]);

  // A network that lost it gets the very same one once more. One that only doesn't answer doesn't.
  const given = raws.length;
  reads = false;
  assert.deepEqual([await send('0x2'), raws.length], [200, given]);
  reads = true;
  pool.clear();
  assert.deepEqual([await send('0x2'), raws.length, new Set(raws.slice(-2)).size], [200, given + 1, 1]);

  // It lost several: with the first one the others come back as well.
  assert.deepEqual([await send('0x3', 1), await send('0x4', 2)], [200, 200]);
  pool.clear();
  assert.deepEqual([await send('0x5'), pool.size], [423, 3]);

  // Another one took its number. That is final only below the newest blocks, and then it is out of the list.
  pool.clear();
  is = 'nonce too low';
  assert.deepEqual([await send('0x2'), list()], [502, ['0x4', '0x3', '0x2']]);
  used = 1;
  assert.deepEqual([await send('0x2'), list()], [409, ['0x4', '0x3']]);
});

// Catches: a payment that arrives after another tab was told that nothing was sent.
test('one that was closed doesn’t go when it arrives late, and a later press for it does', async () => {
  const given = [];
  let wait = null;
  const rpc = async (method, params) => {
    if (method === 'eth_chainId') return '0x14a34';
    if (method === 'eth_estimateGas') await wait;
    if (method !== 'eth_sendRawTransaction') return '0x1';
    given.push(params[0]);
    return `0x${'ab'.repeat(32)}`;
  };
  const made = (saved) => createTestWalletProvider({ origins: [ORIGIN], accounts, rpc, noPasskey: true, saved });
  let provider = made(null);
  const { walletId } = provider.createWallet({ ownerRef: 'p', idempotencyKey: 'wallet:embedded:p' }).body;
  const { ticket } = provider.ticketFor({ walletId, ownerRef: 'p' }).body;
  const what = { to: `0x${'d0'.repeat(20)}`, data: '0x', value: '0x1' };
  const send = (nonce, closed, over = {}) => {
    const transaction = { chainId: 84532, nonce, ...what, ...over };
    return provider.act('sendtx', { walletId, payload: { transaction }, ticket, closed });
  };
  const close = (nonce, transaction, over = {}) => provider.close({ walletId, chainId: 84532, ticket, nonce, transaction, ...over });

  for (const over of [{ ticket: undefined }, { ticket: `${ticket}0` }, { walletId: 'w' }, { nonce: -1 }, { transaction: { value: 'x' } }])
    assert.ok(close(0, what, over).status >= 400);
  assert.deepEqual(close(0, { ...what, to: what.to.toUpperCase().replace('X', 'x'), value: '0x01' }).body, {
    walletId,
    closed: 1,
    handed: [],
  });
  provider = made(JSON.parse(JSON.stringify(provider.snapshot())));
  assert.deepEqual([(await send(0, 0)).body.error, (await send(0, undefined)).body.error, given.length], ['closed', 'closed', 0]);
  assert.equal((await send(0, 0, { value: '0x2' })).status, 200, 'another one under that number');
  assert.equal(close(1, null).body.closed, 2);
  assert.equal((await send(1, 1)).body.error, 'closed', 'everything with that number');
  assert.equal((await send(1, 2)).status, 200, 'pressed after that');
  assert.deepEqual([close(1, what).body.closed, close(1, what).body.handed.length], [2, 2], 'what went is not closed');

  // While it is under way nobody can say either.
  let go;
  wait = new Promise((resolve) => (go = resolve));
  const sent = send(2, 2);
  assert.equal(close(2, what).status, 503);
  go();
  assert.equal((await sent).status, 200);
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
  assert.equal(provider.ticketFor({ walletId: mine.walletId, ownerRef: 'person-2' }).status, 404, 'only its owner gets a ticket');
  const { ticket } = provider.ticketFor({ walletId: mine.walletId, ownerRef: 'person-1' }).body;
  const act = (action, over = {}) => provider.act(action, { walletId: mine.walletId, payload: { message: 'hello' }, ticket, ...over });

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
  const [, until, seal] = ticket.split('.');
  await refused('a ticket rewritten for another wallet', 'sign', {
    walletId: theirs.walletId,
    ticket: `${theirs.walletId}.${until}.${seal}`,
  });
  await refused('a ticket rewritten to last longer', 'sign', { ticket: `${mine.walletId}.${Number(until) + 1}.${seal}` });
  for (const forged of ['', 'x', `${mine.walletId}.${until}`, null]) await refused(`a ticket "${forged}"`, 'sign', { ticket: forged });
  await refused('the key itself', 'export', {});
  await refused('a second passkey', 'recovery', {});
  assert.equal(
    await refused('the real exchange', 'signtyped', { payload: { typedData: { ...TYPED, ...transfer('Mainnet') } } }),
    'mainnet_refused',
  );
  time += 7 * 24 * 60 * 60 * 1000;
  await refused('a ticket that is over', 'sign', {});
});

test('a provider that does not leave the passkey out makes no wallet without one and takes no ticket', async () => {
  const open = createTestWalletProvider({ origins: [ORIGIN], accounts, noPasskey: true });
  const made = open.createWallet({ ownerRef: 'person-1', idempotencyKey: 'wallet:embedded:person-1' }).body;
  const { ticket } = open.ticketFor({ walletId: made.walletId, ownerRef: 'person-1' }).body;
  const strict = createTestWalletProvider({ origins: [ORIGIN], accounts, saved: open.snapshot() });
  assert.equal(strict.createWallet({ ownerRef: 'person-2', idempotencyKey: 'wallet:embedded:person-2' }).status, 400);
  assert.equal(strict.ticketFor({ walletId: made.walletId, ownerRef: 'person-1' }).status, 404);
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
