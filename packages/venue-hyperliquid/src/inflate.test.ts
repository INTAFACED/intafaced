import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { inflateText } from './inflate.js';

const nodes = (base64: string): string => inflateRawSync(Buffer.from(base64, 'base64'), { maxOutputLength: 1 << 20 }).toString('utf8');
const answer = (read: (base64: string) => string, base64: string): string => {
  try {
    return `text ${read(base64)}`;
  } catch (error) {
    return `refused ${String(error)}`;
  }
};

const change = { c: 'BTC', t: 1798346214577, r: [[3], []], l: [[{ p: '49190.0', s: '0.27072' }], [{ p: '49191.0', s: '1.5' }]] };
const PIECES = [
  deflateRawSync(JSON.stringify(change)),
  deflateRawSync(JSON.stringify([change, { ...change, c: 'HYPE' }]), { strategy: 0, level: 9 }),
  deflateRawSync('0123456789abcdef'.repeat(9) + 'é€😀', { strategy: 2 }),
  deflateRawSync('stored', { level: 0 }),
];

// Catches: a damaged or cut-off price change read as a price instead of refused, or a sound one read as another price; the reader is our own
// arithmetic on bits, so types and schemas see only a string, and the stream's tests send it only sound pieces.
it('gives the text Node gives, and refuses what Node refuses in the same words', () => {
  for (const piece of PIECES) {
    for (let at = 0; at < piece.length; at++) {
      const broken = [piece.subarray(0, at)];
      for (let bit = 0; bit < 8; bit++) {
        const flipped = Buffer.from(piece);
        flipped[at] = (flipped[at] ?? 0) ^ (1 << bit);
        broken.push(flipped);
      }
      for (const each of broken)
        expect(answer((b) => inflateText(b, 1 << 20), each.toString('base64'))).toBe(answer(nodes, each.toString('base64')));
    }
    expect(inflateText(piece.toString('base64'), 1 << 20)).toBe(nodes(piece.toString('base64')));
  }
  // A repeat of code lengths that begins where the distance codes begin.
  const repeat =
    'Tc29CgJBDATgd5k6LCTRXHY7yyvOWjhS2VqIWqjHvrsR/Ll/+DKZBUc03B/PNo37cdodQLih8VBdNyaqshXCCW2eF5zzVKVIdRCuGQYuyui0IvsQixZPC/oXletX1UuGVVPtZ+LFDD2CcHkP5wuJ6C8=';
  expect(() => inflateText(repeat, 1 << 20)).toThrow('invalid distance too far back');
  // Larger unpacked than the caller allows, and larger than this reader's own memory.
  const long = deflateRawSync('a'.repeat(100_000)).toString('base64');
  expect(() => inflateText(long, 99_999)).toThrow('Cannot create a Buffer larger than 99999 bytes');
  expect(inflateText(long, 100_000)).toBe('a'.repeat(100_000));
});
