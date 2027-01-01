import { expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { circleRoutes } from '../circle-fee.js';
import { circlePermission } from '../circle-deposit.js';
import { HL_TESTNET } from '../network.js';
import { walletOnPage } from './wallet-page.js';

const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet on a page')));
const other = privateKeyToAccount(keccak256(toHex('intafaced TEST another wallet')));
const FEES = JSON.stringify([{ finalityThreshold: 1000, minimumFee: 0, forwardFee: { high: 200000 } }]);

// Catches: a signature of another wallet taken for the owner's, a page without its secret name that answers anyway, or an old answer taken for a new question.
it('asks the wallet on a page nobody else can name, and takes only the owner’s signature', async () => {
  let page = '';
  const wallet = await walletOnPage({ owner: key.address, port: 0, say: (line) => void (page = /http:\S+/.exec(line)?.[0] ?? page) });
  const origin = new URL(page).origin;
  expect((await fetch(`${origin}/ask`)).status).toBe(404);
  expect(await (await fetch(page)).text()).toContain('eth_requestAccounts');
  const route = await circleRoutes(HL_TESTNET, { fetch: async () => ({ ok: true, status: 200, text: async () => FEES }) })();
  if (!route) throw new Error('no route');
  const permission = circlePermission(
    { route, owner: key.address, units: 10_000_000n, key: 'deposit:test:page', validBeforeSec: 2_000_000_000 },
    1,
  );
  const asked = async () => JSON.parse(await (await fetch(`${page}/ask`)).text());
  const by = async (who: typeof key) => {
    const answer = wallet.signPermission(permission, 'Let Circle take 10 USDC from your wallet, once');
    const { owner, ask } = await asked();
    expect([owner, ask.words, ask.chainId]).toEqual([key.address.toLowerCase(), 'Let Circle take 10 USDC from your wallet, once', 421_614]);
    const { domain, types, primaryType, message } = JSON.parse(ask.params[1]);
    expect(types.EIP712Domain).toHaveLength(4);
    const result = await who.signTypedData({ domain, types, primaryType, message });
    const post = (body: unknown) => fetch(`${page}/answer`, { method: 'POST', body: JSON.stringify(body) });
    await post({ id: ask.id - 1, result });
    expect((await asked()).ask?.id).toBe(ask.id);
    await Promise.all([post({ id: ask.id, result }), answer.catch(() => null)]);
    return await answer;
  };
  expect(await by(key)).toMatch(/^0x[0-9a-f]{130}$/);
  await expect(by(other)).rejects.toThrow(/signed by/);
});
