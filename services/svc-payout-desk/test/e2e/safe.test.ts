import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { localAccount } from '../support/local-chain.js';
import { usdc, World } from '../support/world.js';

/** A firm that pays from a Safe, with Safe's own code. Only on Anvil: the pretend network has no Safe. */
let w: World;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
  await w.start();
});
afterAll(() => w?.stop());

it('a Safe: two of its three owners approve, and the money comes from the Safe', async () => {
  const firm = await w.newFirm('safe');
  const people = w.people(3);
  const asked = await w.asked(firm, people);
  expect(asked.approval).toMatchObject({ needed: 2 });
  expect(asked.approval!.approvers.map((a) => a.role)).toEqual(['owner', 'owner', 'owner']);
  await w.approveAll(firm, asked);
  await w.untilState(firm, asked.id, 'paid');
  const received = await w.received();
  for (const p of people) expect(received.get(p.address)).toEqual([usdc(p.amount)]);
  expect((await w.takenFrom(firm)).length).toBe(1);
});

it('only an owner opens the desk of a Safe', async () => {
  const [wallet, stranger] = [localAccount(1), localAccount(3)];
  const ask = async (body: object) => {
    const r = await w.call('POST', '/v1/sign-in', { body });
    return `${r.status} ${r.body.error?.code}`;
  };
  const safe = await w.chain.newSafe([wallet.address], 1);
  expect(await ask({ wallet: stranger.address, safe })).toBe('403 payout_desk.not_a_safe_owner');
  expect(await ask({ wallet: wallet.address, safe: stranger.address })).toBe('403 payout_desk.not_a_safe_owner');
});
