import { expect, it } from 'vitest';
import { isContractCode } from './wallet-code.js';

const ACTIVATED = '0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b';
// Catches: "this address is a contract, the money is lost" about somebody's ordinary MetaMask, and a wallet lent to a thief's code passing as one.
it('takes an activated MetaMask for the ordinary wallet it is, and nothing else with code', () => {
  for (const code of ['0x', '0x0', ACTIVATED, ACTIVATED.toUpperCase().replace('0X', '0x')]) expect(isContractCode(code), code).toBe(false);
  for (const code of ['0x6080', `0xef0100${'ab'.repeat(20)}`, `${ACTIVATED}00`]) expect(isContractCode(code), code).toBe(true);
});
