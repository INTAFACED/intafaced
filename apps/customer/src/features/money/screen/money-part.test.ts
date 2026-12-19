import { describe, expect, it } from 'vitest';
import { moveOpensAt, movePart } from './money-part';

describe('where Move money opens (beta blueprint folds, issue 15059)', () => {
  // Catches: /bank/ramps/new (alias /money/move?at=partner) opening Move money at its form, so Add money (J-bank-02,
  // J-wallet-01 #3, J-dex-protocol-05 #4) is not on the screen its address names.
  it('opens at Add money for at=partner, and at Supported assets for at=assets', () => {
    expect(moveOpensAt(movePart('?at=partner'), false)).toBe('partner');
    expect(moveOpensAt(movePart('?request=r-1&at=partner'), false)).toBe('partner');
    expect(moveOpensAt(movePart('?at=assets'), false)).toBe('assets');
    expect(moveOpensAt(movePart(''), false)).toBe('form');
  });

  // Catches: the Add money part drawn over Move money while Add money is switched off on the build, a hidden room reached by its old address.
  it('opens at the form while Add money is switched off', () => {
    expect(moveOpensAt(movePart('?at=partner'), true)).toBe('form');
    expect(moveOpensAt(movePart('?at=assets'), true)).toBe('assets');
  });
});
