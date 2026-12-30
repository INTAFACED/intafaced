import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign as signWith } from 'node:crypto';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { createTestWalletProvider, loadViemAccounts, serveTestWalletProvider } from './local-test-wallet-provider.mjs';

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
