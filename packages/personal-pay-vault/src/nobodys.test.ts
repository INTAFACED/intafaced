import { readdirSync, readFileSync } from 'node:fs';
import { firstSavingsPlace, savingsPlace, secondSavingsPlace } from '@intafaced/savings-pool';
import { getAddress, getCreate2Address, keccak256, toHex, zeroAddress, type Address, type Hex } from 'viem';
import { expect, it } from 'vitest';
import { DEPLOYER } from './deployer.js';
import { isNobodys, OUR_CONTRACTS, STANDS } from './nobodys.js';
import { PRACTICE_HOUSE } from './pay-once.js';

const token: Address = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
/** These stand in the folders and hold no place of their own that a service could know. */
const NO_PLACE = [
  // Libraries: their code is part of the contracts that use them.
  'SignedBy',
  'AnyDay',
  // One for each borrower, and only on a practice network.
  'PracticePool',
];

// Catches: a new contract of ours that somebody can still be paid at, where the money would stay for good.
it('knows every contract of ours', () => {
  const files = ['../contracts', '../../savings-pool/contracts'].flatMap((folder) => readdirSync(new URL(folder, import.meta.url)));
  const names = files.filter((file) => file.endsWith('.sol')).map((file) => file.slice(0, -'.sol'.length));
  expect(names.filter((name) => !NO_PLACE.includes(name)).sort()).toEqual(Object.keys(OUR_CONTRACTS).sort());
});

it('says so of each of them in any letters, and of nobody’s wallet', () => {
  const house: Address = '0x00000000000000000000000000000000000a11ce';
  for (const d of [{ token }, { token, house }]) {
    const ours = Object.values(OUR_CONTRACTS).flatMap((at) => at(d));
    expect(new Set(ours).size).toBe(9);
    for (const one of [zeroAddress, token, ...ours])
      for (const typed of [one, one.toLowerCase(), getAddress(one)]) expect(isNobodys(typed, d), one).toBe(true);
  }
  expect(isNobodys('0xCb3f40773645d791c9702f5E7721f1119801e542', { token })).toBe(false);
  // Where our part goes in practice. It is a hash, so nobody holds its key either.
  expect(isNobodys(PRACTICE_HOUSE, { token })).toBe(true);
});

// Catches: a savings contract that got a successor and fell off the list, while people can still be paid at it.
it.each([
  ['the one of today', savingsPlace],
  ['the second', secondSavingsPlace],
  ['the first', firstSavingsPlace],
])('knows each savings contract: %s', (_, place) => {
  expect(isNobodys(place(token).address, { token })).toBe(true);
});

// Catches: a savings contract that got a successor and fell off the list, while people can still be paid at it.
it.each([
  ['the one of today', savingsPlace],
  ['the second', secondSavingsPlace],
  ['the first', firstSavingsPlace],
])('knows each savings contract: %s', (_, place) => {
  expect(isNobodys(place(token).address, { token })).toBe(true);
});

const root = new URL('../../../', import.meta.url);
const textOf = (file: string): string => readFileSync(new URL(file, root), 'utf8');
// Catches: a contract that another part of the repository has put up, and that nobody added here.
it('knows what the other parts have put on a network', () => {
  const records = 'services/svc-protocol/deployments/';
  const deployed = readdirSync(new URL(records, root)).flatMap(
    (file) => (JSON.parse(textOf(records + file)) as { contracts?: { address: string }[] }).contracts ?? [],
  );
  const orders = /\bours: \{([^}]*)\}/.exec(textOf('packages/onchain-desk-contract/src/network.ts'))?.[1] ?? '';
  const desk = [...textOf('tooling/beta/beta-rooms-list.mjs').matchAll(/PAYOUT_DESK_CONTRACT: '(0x\w{40})'/g)].map((m) => m[1] ?? '');
  const code = (JSON.parse(textOf('services/svc-payout-desk/contracts/PayoutDesk.json')) as { creationCode: string }).creationCode;
  const byCode = ['0x000000000000000000000000000000000000d011', token].map((dollar) =>
    getCreate2Address({
      from: DEPLOYER,
      salt: keccak256(toHex('intafaced/payout-desk/v1')),
      bytecodeHash: keccak256(code.replaceAll(token.slice(2).toLowerCase(), dollar.slice(2).toLowerCase()) as Hex),
    }),
  );
  const inOrders = orders.match(/0x[0-9a-fA-F]{40}/g) ?? [];
  // The example for a local chain names an address that stands for no contract.
  const all = [...deployed.map((one) => one.address).filter((one) => BigInt(one) > 1n), ...inOrders, ...desk, ...byCode];
  expect([deployed.length > 10, inOrders.length, desk.length]).toEqual([true, 2, 1]);
  expect(all.filter((one) => !isNobodys(one, { token }))).toEqual([]);
});
