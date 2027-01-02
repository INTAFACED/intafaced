import { expect, it } from 'vitest';
import { idFrom, nonceOf, ownId } from './numbers.js';

// Catches: another way to the numbers than the one that payments which are signed already went. Those couldn't be found or stopped any more.
it('gives what is stored already the ids and numbers it has', () => {
  const own = ownId('11111111-2222-4333-8444-555555555555', '6F1C2F0A-8a51-4a57-9d6e-0d4a4c1e7b21');
  const second = idFrom(own, 2);
  expect([own, nonceOf(own), second, nonceOf(second)]).toEqual([
    'b367fa3f-d40f-8907-89f5-ef39a1e50b32',
    '0x9e49468eb914ed2f8cd6a9179f9d2f44006e815a15acf93e0afbc8b50e00ee48',
    'e68c3a8c-caff-8c5b-847a-1aee9127f491',
    '0xa8127633485c972f858be6888b7f3fb7622ae1154f339010cbdd42dd2229189e',
  ]);
});
