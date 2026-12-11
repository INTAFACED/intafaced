import { encodeErrorResult, parseAbi } from 'viem';
import { describe, expect, it } from 'vitest';
import { revertReasonFromData } from './revert-reason.js';

const abi = parseAbi([
  'error Error(string message)',
  'error Panic(uint256 code)',
  'error InsufficientOut()',
  'error SomethingElse(uint256 x)',
]);

describe('revertReasonFromData', () => {



  it('names a Panic or Error whose payload is missing or cut short, never as a custom error', () => {
    const panic = encodeErrorResult({ abi, errorName: 'Panic', args: [0x11n] });
    const error = encodeErrorResult({ abi, errorName: 'Error', args: ['too little'] });
    expect(revertReasonFromData(panic.slice(0, 10))).toBe('Panic with no readable code');
    expect(revertReasonFromData(panic.slice(0, 42))).toBe('Panic with no readable code');
    expect(revertReasonFromData(error.slice(0, 10))).toBe('Error with an unreadable message');
    expect(revertReasonFromData(error.slice(0, 74))).toBe('Error with an unreadable message');
  });


});



