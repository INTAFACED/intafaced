import { it, expect } from 'vitest';
import { bankAccount } from './account.js';
it('preserves leading zeros for each supported test account format and never guesses an ambiguous country', () => {
  expect(bankAccount('DE09 0000 0000 0000 0000 01')).toEqual({ country: 'DE', bank: '', account: 'DE09000000000000000001' });
  expect(bankAccount('CH09 0000 0000 0000 0000 1')).toEqual({ country: 'CH', bank: '', account: 'CH0900000000000000001' });
  expect(bankAccount('CH10 0000 0000 0000 0000 1')).toBeNull();
  expect(bankAccount('UK 00-00-00 00000001')).toEqual({ country: 'GB', bank: '000000', account: '00000001' });
  expect(bankAccount('US 000000000/0000000001')?.country).toBe('US');
  expect(bankAccount('ID 000/0000000001')?.country).toBe('ID');
  for (const bad of [
    'DE09000000000000000002',
    '000000 00000001',
    'DE09000000000000000001\n',
    'UK 000000 0000',
    'GB 00/00000000',
    'US 000000 0000001',
  ])
    expect(bankAccount(bad)).toBeNull();
});
