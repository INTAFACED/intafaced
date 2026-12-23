import { describe, expect, it } from 'vitest';
import { decodeCbor } from './cbor.js';

function bytes(hex: string): Uint8Array {
  const clean = hex.replace(/\s+/g, '');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

describe('decodeCbor definite-length maps', () => {
  it('throws when one integer is a number-sized argument and again a 64-bit argument', () => {
    const numberThenUint64 = bytes('a2 01 02 1b 0000000000000001 03');
    expect(() => decodeCbor(numberThenUint64)).toThrow(/duplicate map key/);

    const uint64ThenNumber = bytes('a2 1b 0000000000000001 03 01 02');
    expect(() => decodeCbor(uint64ThenNumber)).toThrow(/duplicate map key/);

    const negativePair = bytes('a2 20 02 3b 0000000000000000 03');
    expect(() => decodeCbor(negativePair)).toThrow(/duplicate map key/);
  });
});

describe('decodeCbor text strings', () => {
  it('rejects distinct ill-formed text keys before they collapse to one string', () => {
    expect(() => decodeCbor(bytes('a2 61 80 01 61 ff 02'))).toThrow(/ill-formed UTF-8/);
  });
});

function nestedOneElementArrays(depth: number): Uint8Array {
  const out = new Uint8Array(depth + 1);
  out.fill(0x81);
  out[depth] = 0x00;
  return out;
}

function nestedOneEntryMaps(depth: number): Uint8Array {
  const out = new Uint8Array(depth * 2 + 1);
  for (let i = 0; i < depth; i++) {
    out[i * 2] = 0xa1;
    out[i * 2 + 1] = 0x00;
  }
  out[depth * 2] = 0x00;
  return out;
}

describe('decodeCbor nesting depth', () => {
  it('rejects a nested one-element array deep enough to overflow the stack', () => {
    let caught: unknown;
    try {
      decodeCbor(nestedOneElementArrays(100_000));
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(RangeError);
    expect((caught as Error).message).toMatch(/nesting too deep/);
  });

  it('rejects a nested one-entry map deep enough to overflow the stack', () => {
    let caught: unknown;
    try {
      decodeCbor(nestedOneEntryMaps(100_000));
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(RangeError);
    expect((caught as Error).message).toMatch(/nesting too deep/);
  });
});
