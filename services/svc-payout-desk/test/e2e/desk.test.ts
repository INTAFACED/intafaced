import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { getAddress } from 'viem';
import type { Delivery, KeyInfo } from '@intafaced/payout-desk-contract';
import { localAccount } from '../support/local-chain.js';
import { codeOf, World } from '../support/world.js';

/** Who may do what: other firms, stolen keys, and a signature that is used for something else. */
let w: World;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
  await w.start();
});
// Most tests here share one server. One that failed in the middle must not leave its own to the others.
afterEach(async ({ task }) => {
  if (task.result?.state !== 'fail') return;
  await w.tidy();
  await w.start();
});
afterAll(() => w?.stop());
const refusal = async (reply: ReturnType<World['call']>) => {
  const { status, body } = await reply;
  return `${status} ${body.error?.code.replace('payout_desk.', '')}`;
};

describe('who may do what', () => {
  // Catches: one firm changes the payout of another one (project-state#5738); types allow the query without its firm, and no ordinary
  // test asks for a payout with somebody else's key.
  it('a firm sees and changes only its own payouts', async () => {
    const [mine, theirs] = [await w.newFirm(), await w.newFirm()];
    const payout = await w.create(mine, w.people(1));
    const { key } = theirs;
    const id = `/v1/payouts/${payout.id}`;
    expect(await refusal(w.call('GET', id, { key }))).toBe('404 payout_not_found');
    expect(await refusal(w.call('GET', `${id}/statement`, { key }))).toBe('404 payout_not_found');
    expect(await refusal(w.call('GET', `${id}/transaction`, { key }))).toBe('404 payout_not_found');
    const list = { lines: w.people(1) };
    expect(await refusal(w.call('POST', `${id}/list`, { key, body: { version: 1, list } }))).toBe('404 payout_not_found');
    expect(await refusal(w.call('POST', `${id}/request`, { key, body: { version: 1, acceptWarnings: 0 } }))).toBe('404 payout_not_found');
    expect(await refusal(w.call('POST', `${id}/withdraw`, { key }))).toBe('404 payout_not_found');
    expect(await refusal(w.call('GET', id))).toBe('401 key_invalid');
    expect((await w.ok('GET', '/v1/payouts', { key })).payouts).toEqual([]);
    const receipt = codeOf((await w.request(mine, payout)).lines[0]!.receiptUrl!);
    expect(await refusal(w.call('GET', `/v1/receipts/${receipt}x`))).toBe('404 receipt_not_found');
  });

  // Catches: a stolen key shuts the firm's other keys (project-state#5738); no ordinary test calls these doors with a key instead of the
  // wallet.
  it('one key is shut or one webhook removed, with the wallet; a stolen key can only shut itself and silences nobody', async () => {
    const [firm, stranger] = [await w.newFirm(), await w.newFirm()];
    const newKey = async (scope: string) =>
      (await w.ok('POST', '/v1/keys', { key: firm.key, body: { scope, revokeOthers: false } })).apiKey as string;
    const [stolen, server, adds] = [await newKey('full'), await newKey('full'), await newKey('prepare')];
    const works = async (key: string) => (await w.call('GET', '/v1/firm', { key })).status === 200;
    const { keys } = await w.ok<{ keys: KeyInfo[] }>('GET', '/v1/keys', { key: firm.key });
    const of = (key: string) => keys.find((k) => k.ending === key.slice(-4))!;
    expect(keys.map((k) => k.scope).sort()).toEqual(['full', 'full', 'prepare', 'session']);
    expect([of(firm.key).own, of(server).own]).toEqual([true, false]);
    // What is listed is not a key, and says no more of one than its end.
    for (const key of [stolen, server, adds, firm.key]) expect(JSON.stringify(keys)).not.toContain(key.slice(-6));

    const [hook] = (await w.ok<{ webhooks: Array<{ id: string; url: string; madeBy: string }> }>('GET', '/v1/webhooks', { key: stolen }))
      .webhooks;
    expect(hook).toMatchObject({ url: firm.hook, madeBy: getAddress(firm.wallet) });
    const shut = (key: string, id: string) => w.call('POST', `/v1/keys/${id}/shut`, { key });
    const remove = (key: string, id = hook!.id) => w.call('POST', `/v1/webhooks/${id}/remove`, { key });
    // Everything a thief would like to do, with a full key.
    expect(await refusal(w.call('GET', '/v1/keys', { key: stolen }))).toBe('403 key_needs_wallet');
    for (const key of [firm.key, server, adds]) expect(await refusal(shut(stolen, of(key).id))).toBe('403 key_needs_wallet');
    expect(await refusal(w.call('POST', '/v1/keys', { key: stolen, body: { scope: 'full', revokeOthers: true } }))).toBe(
      '403 key_needs_wallet',
    );
    expect(await refusal(remove(stolen))).toBe('403 key_needs_wallet');
    expect(await refusal(remove(adds))).toBe('403 key_may_only_prepare');
    expect(await refusal(shut(adds, of(server).id))).toBe('403 key_needs_wallet');
    // Another firm, signed in with its wallet.
    expect(await refusal(shut(stranger.key, of(server).id))).toBe('404 key_not_found');
    expect(await refusal(remove(stranger.key))).toBe('404 webhook_not_found');
    expect(await refusal(shut(firm.key, 'nonsense'))).toBe('404 key_not_found');
    for (const key of [stolen, server, adds, firm.key]) expect(await works(key)).toBe(true);

    // The firm shuts the stolen one, and only that one. Twice is no error.
    for (let i = 0; i < 2; i++) expect((await shut(firm.key, of(stolen).id)).status).toBe(200);
    expect([await works(stolen), await works(server), await works(adds)]).toEqual([false, true, true]);
    // Any key may end itself.
    expect((await shut(adds, 'self')).status).toBe(200);
    expect((await shut(server, of(server).id)).status).toBe(200);
    expect([await works(server), await works(adds), await works(firm.key)]).toEqual([false, false, true]);

    // What waits for a removed address is dropped, and cannot be woken. Added again it is a new one, with a new secret.
    w.firmServer.failures = 1_000;
    const asked = await w.asked(firm, w.people(1));
    await w.approveAll(firm, asked);
    const deliveries = async () => (await w.ok<{ deliveries: Delivery[] }>('GET', '/v1/webhook-deliveries', { key: firm.key })).deliveries;
    await w.until('a try', async () => (await deliveries()).some((d) => d.tries > 0));
    const old = w.firmServer.secrets.get(firm.id);
    expect((await remove(firm.key)).status).toBe(200);
    // One that was on its way when the address was removed still arrives, and is refused.
    await w.until(
      'the last try to end',
      async () => (await w.sql`SELECT 1 FROM webhook_deliveries WHERE endpoint_id = ${hook!.id} AND finished_at IS NULL`).length === 0,
    );
    w.firmServer.failures = 0;
    await w.untilFinal(firm, asked.id);
    // All of it is due at once. What another firm is told later arrives, so whatever is still sent for the removed one would have as well.
    await w.sql`UPDATE webhook_outbox SET state = 'pending', tries_left = 3, next_try_at = now() WHERE endpoint_id = ${hook!.id}`;
    const theirs = await w.asked(stranger, w.people(1));
    await w.approveAll(stranger, theirs);
    await w.until('another firm to be told', async () => w.events(stranger, 'payout.paid')[0]);
    const left = await deliveries();
    expect(new Set(left.map((d) => d.state))).toEqual(new Set(['dropped']));
    expect(w.events(firm)).toEqual([]);
    expect(await refusal(w.call('POST', `/v1/webhook-deliveries/${left[0]!.id}/resend`, { key: firm.key }))).toBe('404 delivery_not_found');
    const again = await w.ok('POST', '/v1/webhooks', { key: firm.key, body: { url: firm.hook } });
    expect(again.id).not.toBe(hook!.id);
    expect(again.secret).not.toBe(old);
    expect((await w.ok('GET', '/v1/webhooks', { key: firm.key })).webhooks.map((x: { id: string }) => x.id)).toEqual([again.id]);
  });

  // Catches: a sign-in that somebody has seen works a second time (project-state#5738); no ordinary test sends the same one twice.
  it('a sign-in works once, and only for its own wallet', async () => {
    const [wallet, stranger] = [localAccount(1), localAccount(3)];
    const { message } = await w.ok('POST', '/v1/sign-in', { body: { wallet: wallet.address } });
    const open = (signature: string) => w.call('POST', '/v1/firms', { body: { name: 'x', message, signature } });
    expect(await refusal(open(await stranger.signMessage({ message })))).toBe('401 sign_in_invalid');
    const signature = await wallet.signMessage({ message });
    expect((await open(signature)).status).toBe(200);
    expect(await refusal(open(signature))).toBe('401 sign_in_invalid');
  });

  // Catches: a signature given for the settings signs somebody in (project-state#5738); no ordinary test uses one for the other.
  it('a signature that signs in cannot change settings, and one for settings sets exactly those and cannot sign in', async () => {
    const firm = await w.newFirm('two');
    await w.settings(firm, { secondApprover: firm.signers[1]!.address, maxPerPerson: '50' });
    const settings = { name: 'x', secondApprover: null, maxPerPerson: null, maxPerPayout: null };
    const signIn = await w.signIn(firm.signers[0]!);
    const stolen = await w.call('POST', '/v1/firm/settings', { body: { ...signIn, ...settings } });
    expect(stolen.body.error?.code).toBe('payout_desk.sign_in_invalid');
    const wallet = firm.signers[0]!;
    const change = { ...settings, name: 'New name', secondApprover: firm.signers[1]!.address, maxPerPayout: '70' };
    const { message } = await w.ok('POST', '/v1/sign-in', { body: { wallet: wallet.address, settings: change } });
    for (const part of ['Change the settings', firm.signers[1]!.address, '70 USDC', 'no limit of its own', '"New name"'])
      expect(message).toContain(part);
    const proof = { message, signature: await wallet.signMessage({ message }) };
    expect((await w.call('POST', '/v1/firms', { body: { name: 'x', ...proof } })).body.error?.code).toBe('payout_desk.sign_in_invalid');
    // What the request adds to it does not count.
    expect(await w.ok('POST', '/v1/firm/settings', { body: { ...proof, ...settings } })).toMatchObject(change);
  });
});
