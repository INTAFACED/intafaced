import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { keccak256 } from 'viem';
import { expect, it } from 'vitest';
import { PAYOUT_DESK } from './artifact.js';
import { FINGERPRINTS } from './network.js';

/**
 * The contract that stands on Base Sepolia was made from exactly these bytes and can never be changed. Other bytes here would be another
 * contract, and the service would refuse to start with the one that is there. `npm run contract:check` asks the network itself.
 */
it('the compiled contract is byte for byte the one that is on the network', () => {
  expect({ runtime: keccak256(PAYOUT_DESK.runtimeCode), creation: keccak256(PAYOUT_DESK.creationCode) }).toEqual(FINGERPRINTS);
  // And the source beside it is still the one it was compiled from.
  const source = readFileSync(new URL('../../contracts/PayoutDesk.sol', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  expect(createHash('sha256').update(source).digest('hex')).toBe(PAYOUT_DESK.sourceHash);
});
