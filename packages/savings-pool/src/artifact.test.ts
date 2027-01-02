import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hashTypedData } from 'viem';
import { expect, it } from 'vitest';
import { allSavingsPlaces, firstSavingsPlace, planTypedData, practicePoolPlace, savingsPlace, secondSavingsPlace } from './index.js';

const A = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const B = '0x000000000000000000000000000000000000dEaD';

it('the bytecode we use is what the contracts compile to', () => {
  const check = spawnSync(process.execPath, ['scripts/compile.mjs', '--check'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    encoding: 'utf8',
  });
  expect(check.stderr).toBe('');
  expect(check.status).toBe(0);
}, 60_000);

it('an address depends on the dollars, and a pool’s on its borrower and its name too', () => {
  const places = [savingsPlace(A), savingsPlace(B), practicePoolPlace(A, B), practicePoolPlace(B, B), practicePoolPlace(A, A)];
  const all = [...places, practicePoolPlace(A, B, 'another')].map((p) => p.address);
  expect(new Set(all).size).toBe(all.length);
  expect(savingsPlace('0x036cbd53842c5426634e7929541ec2318f3dcf7e').address).toBe(savingsPlace(A).address);
});

// Catches: everybody's savings out of reach, because the contract they signed for is looked for somewhere else. This is where they have it.
it('the contracts before this one stay where they were', () => {
  const beta = '0x000000000000000000000000000000000000d011';
  expect(firstSavingsPlace(beta).address).toBe('0xF0B9E619DA31F929f770C5e379D75a9165fE4eBA');
  expect(secondSavingsPlace(beta).address).toBe('0xdA01f784C352F6DfB7f27dD38101d00610BBe296');
  const all = allSavingsPlaces(A).map((p) => p.address);
  expect(all).toEqual([savingsPlace(A), secondSavingsPlace(A), firstSavingsPlace(A)].map((p) => p.address));
  expect(new Set(all).size).toBe(3);
});

// Catches: a number of the plan that the wallet shows and the signature leaves out.
it('every part of a plan changes what is signed', () => {
  const plan = { person: A, runner: B, pool: A, keep: 1n, most: 2n, number: 3n, endsAt: 4n } as const;
  const others = [
    { ...plan, person: B },
    { ...plan, runner: A },
    { ...plan, pool: B },
    { ...plan, keep: 9n },
    { ...plan, most: 9n },
    { ...plan, number: 9n },
    { ...plan, endsAt: 9n },
  ] as const;
  const said = [plan, ...others].map((p) => hashTypedData(planTypedData({ chainId: 84532, savings: A }, p)));
  expect(new Set(said).size).toBe(said.length);
});
