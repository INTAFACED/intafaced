import { hashTypedData, hexToBytes, parseTransaction, recoverTransactionAddress, recoverTypedDataAddress } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { describe, expect, it } from 'vitest';
import { callData, recoveryTyped, showKey, signCall, standingTyped, warnTyped, wordOf, type KeeperCall } from './keeper-viem';

const at = (n: number) => `0x${String(n).padStart(40, '0')}`;
const [SAFE, TOKEN, TO] = [at(1), at(2), at(3)];
const TERMS = { token: TOKEN, perDay: 2n, total: 3n, until: 9, payees: [at(8)] };
const START = { daily: at(4), guardians: [], threshold: 0, overrule: 0, heir: null, silence: 0, limits: [] };

describe('what the contract is asked', () => {
  // Catches: a call written here that the compiled contract doesn't have. The names are its own (`contracts/out/AccountKeeper.json`), and it never changes.
  it.each<[KeeperCall, string]>([
    [{ do: 'make', start: START, number: 1n }, '0x6699d46c'],
    [{ do: 'pay', safe: SAFE, token: TOKEN, to: TO, amount: 1n }, '0x4a0ba49d'],
    [{ do: 'pay slowly', safe: SAFE, token: TOKEN, to: TO, amount: 1n }, '0x7732c1fb'],
    [{ do: 'limit', safe: SAFE, token: TOKEN, perDay: 2n, perPayee: 1n }, '0x2375a677'],
    [{ do: 'cap', safe: SAFE, token: TOKEN, payee: TO, perDay: 2n }, '0xd9cb5e6e'],
    [{ do: 'daily', safe: SAFE, daily: null }, '0x7dddc697'],
    [{ do: 'guardians', safe: SAFE, guardians: [at(7), at(5), at(6)], threshold: 2, overrule: 3 }, '0x9299957e'],
    [{ do: 'heir', safe: SAFE, heir: at(8), silence: 9 }, '0x3212ba33'],
    [{ do: 'owner', safe: SAFE, owner: TO }, '0x299a7bcc'],
    [{ do: 'leave', safe: SAFE, to: TO }, '0x8ec750bb'],
    [{ do: 'alive', safe: SAFE }, '0xeff08672'],
    [{ do: 'stop', safe: SAFE, deadline: 5, signatures: [{ signer: at(6), signature: '0x01' }] }, '0x9c93f914'],
    [{ do: 'stop all', safe: SAFE }, '0xfcabadd6'],
    [{ do: 'allow', safe: SAFE, who: TO, terms: TERMS }, '0x2b35c920'],
    [{ do: 'daily with', safe: SAFE, daily: TO, terms: TERMS }, '0x25a186eb'],
    [{ do: 'take', safe: SAFE, start: START }, '0x823de05b'],
    [{ do: 'accept', safe: SAFE }, '0x9f005920'],
    [{ do: 'inherit', safe: SAFE }, '0x00cbe563'],
    [{ do: 'agree', safe: SAFE, id: `0x${'12'.repeat(32)}`, call: '0x7732c1fb', guardian: TO, deadline: 5 }, '0xbaa51d7d'],
    [
      { do: 'recover', safe: SAFE, newOwner: TO, overrules: true, deadline: 5, signatures: [{ signer: at(6), signature: '0x01' }] },
      '0xcf840264',
    ],
  ])('fits it: $0.do', (call, name) => {
    expect(callData(call).slice(0, 10)).toBe(name);
  });

  it('names guardians in the order the contract takes, and each signature beside the one who gave it', () => {
    const words = (call: KeeperCall) => callData(call).slice(10).match(/.{64}/g) ?? [];
    const named = words({ do: 'guardians', safe: SAFE, guardians: [at(7), at(5), at(6)], threshold: 2, overrule: 3 });
    expect(named.slice(5).map(Number)).toEqual([5, 6, 7]);
    const signed = (one: number) => ({ signer: at(one), signature: `0x0${one}` });
    const recover = words({ do: 'recover', safe: SAFE, newOwner: TO, overrules: true, deadline: 5, signatures: [signed(9), signed(4)] });
    expect(recover.slice(7, 9).map(Number)).toEqual([4, 9]);
    expect(recover.join('').indexOf('04'.padEnd(64, '0'))).toBeLessThan(recover.join('').indexOf('09'.padEnd(64, '0')));
  });
});

describe('what is signed', () => {
  it('is one call to our contract, without coins, by the key that was lent', async () => {
    const secret = generatePrivateKey();
    const ready = {
      chainId: 84_532,
      keeper: SAFE,
      data: callData({ do: 'stop', safe: SAFE, deadline: 0, signatures: [] }),
      nonce: 3,
      gas: '90000',
      maxFeePerGas: '7',
      maxPriorityFeePerGas: '1',
    };
    const { signed } = await signCall(hexToBytes(secret), ready);
    const tx = parseTransaction(signed);
    expect(tx).toMatchObject({ chainId: 84_532, to: SAFE, data: ready.data, nonce: 3, gas: 90_000n });
    expect(tx.value ?? 0n).toBe(0n);
    expect(await recoverTransactionAddress({ serializedTransaction: `0x02${signed.slice(4)}` })).toBe(privateKeyToAccount(secret).address);
  });

  const ask = { chainId: 84_532, keeper: SAFE, account: TOKEN, newOwner: TO, overrules: false, claim: '3', deadline: 1_800_000_000 };
  it('is another thing for a guardian with every part of it', () => {
    const all = [
      ask,
      { ...ask, chainId: 1 },
      { ...ask, keeper: TO },
      { ...ask, account: TO },
      { ...ask, newOwner: at(9) },
      { ...ask, overrules: true },
      { ...ask, claim: '4' },
      { ...ask, deadline: 1 },
    ];
    const hashes = all.map((one) => {
      const { domain, message, types } = recoveryTyped(one);
      return hashTypedData({ domain, types: { Recover: types.Recover }, primaryType: 'Recover', message });
    });
    const stands = [
      ask,
      { ...ask, chainId: 1 },
      { ...ask, keeper: TO },
      { ...ask, account: TO },
      { ...ask, claim: '4' },
      { ...ask, deadline: 1 },
    ].map((one) => {
      const { domain, message, types } = standingTyped(one);
      return hashTypedData({ domain, types: { StandWithOwner: types.StandWithOwner }, primaryType: 'StandWithOwner', message });
    });
    expect(new Set([...hashes, ...stands]).size).toBe(all.length + stands.length);
  });

  // Catches: a key that our service never recognises. It works out the same (`svc-protocol`, `keeper/warnings.test.ts`).
  it('shows a key to our service for one person', async () => {
    const of = { chainId: 84_532, keeper: SAFE, person: 'person-1' };
    expect(hashTypedData(warnTyped(of))).toBe('0x4ff3b54b1eec5e9b49ceb041405780c11cb2cccdf1641edd7e9fba49fc1f4164');
    const secret = generatePrivateKey();
    const { key, signature } = await showKey(hexToBytes(secret), of);
    expect(key).toBe(privateKeyToAccount(secret).address);
    expect(await recoverTypedDataAddress({ ...warnTyped(of), signature })).toBe(key);
  });

  // Catches: two people hearing the same letters while one of them has another key before them.
  it('is read out in twelve letters that change with it, and not with how an address is written', () => {
    const word = wordOf(ask);
    expect(word).toMatch(/^[0-9A-HJKMNP-TV-Z]{3}(-[0-9A-HJKMNP-TV-Z]{3}){3}$/);
    expect(wordOf({ ...ask, newOwner: at(9) })).not.toBe(word);
    expect(wordOf({ ...ask, account: at(9) })).not.toBe(word);
    expect(wordOf({ ...ask, overrules: true })).not.toBe(word);
    const mixed = '0xAbCdEfAbCdEfAbCdEfAbCdEfAbCdEfAbCdEfAbCd';
    expect(wordOf({ ...ask, newOwner: mixed })).toBe(wordOf({ ...ask, newOwner: mixed.toLowerCase() }));
  });
});
