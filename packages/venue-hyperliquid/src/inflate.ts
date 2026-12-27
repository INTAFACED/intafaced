import { inflateRawSync } from 'node:zlib';

/**
 * Unpacks base64 of raw DEFLATE (RFC 1951). Node sets up a whole decompressor for every call, which costs a small piece more than its
 * own unpacking, so a small one is read here, in memory made once. Whatever this reader does not finish (too large, damaged, cut off)
 * goes to Node from the start: Node alone refuses, in its own words. Above about a thousand letters of base64, Node is the faster one.
 */
const LONGEST_BASE64 = 1024;
const LONGEST_TEXT = 8 * 1024;
const END_OF_BLOCK = 256;
const LONGEST_CODE = 15;
const QUICK_BITS = 9;

/** Four bytes are read and written at once, so each buffer ends in a few spare ones. */
const inputBuffer = Buffer.alloc((LONGEST_BASE64 / 4) * 3 + 16);
const input = new DataView(inputBuffer.buffer, inputBuffer.byteOffset, inputBuffer.length);
const outputBuffer = Buffer.alloc(LONGEST_TEXT + 16);
const output = new DataView(outputBuffer.buffer, outputBuffer.byteOffset, outputBuffer.length);

/** Every index is inside its table, or reads as zero. */
const at = (table: Uint16Array, index: number): number => table[index] ?? 0;

/** For a table this short a loop is cheaper than `fill`. */
function clear(table: Uint16Array): void {
  for (let i = 0; i < table.length; i++) table[i] = 0;
}

/** One set of codes. An entry is `symbol << 4 | length of its code`, everywhere. */
class Codes {
  /** Only the symbols that have a code, in their order: an unused one costs nothing. */
  readonly entries = new Uint16Array(320);
  used = 0;
  readonly count = new Uint16Array(LONGEST_CODE + 1);
  /** The entry by the next bits of the input, as many as `mask` has, or 0 for a longer code and for none. */
  readonly quick = new Uint16Array(1 << QUICK_BITS);
  /** The same table, two entries at a time. */
  readonly pairs = new Int32Array(this.quick.buffer);
  mask = 0;
}
const lengthCodes = new Codes();
const literalCodes = new Codes();
const distanceCodes = new Codes();

const starts = new Uint16Array(LONGEST_CODE + 1);
const sorted = new Uint16Array(320);
const lengthLengths = new Uint16Array(19);
const LENGTH_ORDER = Uint16Array.of(16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15);
const COPY_BASE = Uint16Array.of(
  3,
  4,
  5,
  6,
  7,
  8,
  9,
  10,
  11,
  13,
  15,
  17,
  19,
  23,
  27,
  31,
  35,
  43,
  51,
  59,
  67,
  83,
  99,
  115,
  131,
  163,
  195,
  227,
  258,
);
const COPY_EXTRA = Uint16Array.of(0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0);
const BACK_EXTRA = Uint16Array.from({ length: 30 }, (_, i) => Math.max(0, (i >> 1) - 1));
const BACK_BASE = Uint16Array.from({ length: 30 }, (_, i) => (i < 4 ? i + 1 : ((2 + (i & 1)) << ((i >> 1) - 1)) + 1));
const REVERSED = Uint16Array.from({ length: 1 << QUICK_BITS }, (_, i) => {
  let reversed = 0;
  for (let bit = 0; bit < QUICK_BITS; bit++) reversed |= ((i >> bit) & 1) << (QUICK_BITS - 1 - bit);
  return reversed;
});

/** The place of the next bit of the input, and of its end. What stands behind the end is never part of an answer: `read` refuses it. */
let place = 0;
let endOfInput = 0;
/** Every byte of the text so far, one over the other: below 128 the text is ASCII. */
let seen = 0;

/** At least 25 bits of the input from here on. */
const bitsAt = (bit: number): number => input.getInt32(bit >> 3, true) >>> (bit & 7);
function take(bits: number): number {
  const value = bitsAt(place) & ((1 << bits) - 1);
  place += bits;
  return value;
}

/**
 * Fills the quick table, and is false for codes that Node may refuse: only a lone distance code of one bit, or none at all, may leave some
 * unused. The table grows with the length of the codes: twice as many places hold the same entries twice, then the codes of that length go
 * in. A place that no code fills keeps the zero it began with.
 */
function build(codes: Codes, mayBeLone: boolean): boolean {
  const { entries, count, quick, pairs, used } = codes;
  let left = 1 << LONGEST_CODE;
  let longest = 0;
  let start = 0;
  for (let length = 1; length <= LONGEST_CODE; length++) {
    const n = at(count, length);
    if (n === 0) continue;
    longest = length;
    starts[length] = start;
    start += n;
    left -= n << (LONGEST_CODE - length);
  }
  if (left !== 0 && (left < 0 || !mayBeLone || longest > 1)) return false;
  for (let i = 0; i < used; i++) {
    const entry = at(entries, i);
    const to = at(starts, entry & 15);
    sorted[to] = entry;
    starts[entry & 15] = to + 1;
  }
  const bits = longest > QUICK_BITS ? QUICK_BITS : longest;
  quick[0] = 0;
  let code = 0;
  let next = 0;
  for (let length = 1; length <= bits; length++) {
    const half = 1 << (length - 1);
    if (half === 1) quick[1] = 0;
    else for (let i = 0; i < half >> 1; i++) pairs[(half >> 1) + i] = pairs[i] ?? 0;
    code <<= 1;
    for (const stop = next + at(count, length); next < stop; next++)
      quick[at(REVERSED, code++) >> (QUICK_BITS - length)] = at(sorted, next);
  }
  codes.mask = (1 << bits) - 1;
  return true;
}

/** The entry of the code that `bits` begins with, when the quick table has none, or 0 where no code matches. */
function longCode(codes: Codes, bits: number): number {
  let code = 0;
  let first = 0;
  for (let length = 1; length <= LONGEST_CODE; length++) {
    code |= (bits >>> (length - 1)) & 1;
    const n = at(codes.count, length);
    if (code - n < first) {
      let nth = code - first;
      for (let i = 0; i < codes.used; i++) {
        const entry = at(codes.entries, i);
        if ((entry & 15) === length && nth-- === 0) return entry;
      }
      return 0;
    }
    first = (first + n) << 1;
    code <<= 1;
  }
  return 0;
}

function dynamicCodes(): boolean {
  const literals = take(5) + 257;
  const all = literals + take(5) + 1;
  const given = take(4) + 4;
  if (literals > 286 || all - literals > 30) return false;
  clear(lengthLengths);
  clear(lengthCodes.count);
  let bit = place;
  for (let i = 0; i < given; i += 8) {
    const eight = bitsAt(bit + i * 3);
    for (let j = 0; j < 8 && i + j < given; j++) lengthLengths[at(LENGTH_ORDER, i + j)] = (eight >>> (j * 3)) & 7;
  }
  bit += given * 3;
  let used = 0;
  for (let i = 0; i < 19; i++) {
    const length = at(lengthLengths, i);
    if (length === 0) continue;
    lengthCodes.entries[used++] = (i << 4) | length;
    lengthCodes.count[length] = at(lengthCodes.count, length) + 1;
  }
  lengthCodes.used = used;
  if (!build(lengthCodes, false)) return false;

  const { quick, mask } = lengthCodes;
  let { entries, count } = literalCodes;
  let [offset, until] = [0, literals];
  let ends = false;
  // `length` goes to every symbol from `done` up to `stop`.
  let length = 0;
  let done = 0;
  let stop = 0;
  used = 0;
  clear(count);
  for (;;) {
    if (done >= until) {
      if (until === all) break;
      // The distances follow in the same row, and a repeat may run on into them.
      literalCodes.used = used;
      ({ entries, count } = distanceCodes);
      [offset, until, used] = [literals, all, 0];
      clear(count);
      continue;
    }
    // Only reached with a length above 0, see the end of the loop.
    if (done < stop) {
      if (done === END_OF_BLOCK) ends = true;
      entries[used++] = ((done++ - offset) << 4) | length;
      count[length] = at(count, length) + 1;
      continue;
    }
    if (bit > endOfInput) return false;
    // A length's own code has at most 7 bits, and at most 7 follow it.
    const bits = bitsAt(bit);
    const entry = at(quick, bits & mask);
    bit += entry & 15;
    const what = entry >> 4;
    const more = bits >>> (entry & 15);
    if (what < 16) {
      length = what;
      stop = done + 1;
    } else if (what === 16) {
      if (done === 0) return false;
      stop = done + 3 + (more & 3);
      bit += 2;
    } else {
      length = 0;
      stop = done + (what === 17 ? 3 + (more & 7) : 11 + (more & 127));
      bit += what === 17 ? 3 : 7;
    }
    if (stop > all) return false;
    // Length 0 means no code: those symbols are passed over here and never become an entry, so `build` sees lengths of 1 to 15 only.
    if (length === 0) done = stop;
  }
  distanceCodes.used = used;
  place = bit;
  return ends && build(literalCodes, false) && build(distanceCodes, true);
}

function fixedCodes(): boolean {
  for (let i = 0; i < 288; i++) literalCodes.entries[i] = (i << 4) | (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8);
  for (let i = 0; i < 32; i++) distanceCodes.entries[i] = (i << 4) | 5;
  literalCodes.count.fill(0).set([24, 152, 112], 7);
  distanceCodes.count.fill(0).set([32], 5);
  literalCodes.used = 288;
  distanceCodes.used = 32;
  return build(literalCodes, false) && build(distanceCodes, false);
}

/** Where the text ends after a stored block, or -1. */
function stored(start: number): number {
  place = (place + 7) & ~7;
  const length = take(16);
  if ((length ^ 0xffff) !== take(16)) return -1;
  const from = place >> 3;
  place += length * 8;
  if (place > endOfInput || start + length > LONGEST_TEXT) return -1;
  inputBuffer.copy(outputBuffer, start, from, from + length);
  seen = 255;
  return start + length;
}

/** Where the text ends after a block of codes, or -1. */
function coded(start: number): number {
  const { quick: literalQuick, mask: literalMask } = literalCodes;
  const { quick: distanceQuick, mask: distanceMask } = distanceCodes;
  const last = endOfInput;
  let bit = place;
  let end = start;
  let over = seen;
  while (bit < last) {
    // A length needs at most 20 bits, its extra ones included. A distance can need 28, so its extra ones are read on their own.
    let bits = bitsAt(bit);
    const entry = at(literalQuick, bits & literalMask) || longCode(literalCodes, bits);
    if (entry === 0) return -1;
    bit += entry & 15;
    const what = entry >> 4;
    if (what < END_OF_BLOCK) {
      if (end >= LONGEST_TEXT) return -1;
      over |= what;
      output.setUint8(end++, what);
      // The next letter often stands in the bits already read.
      const second = at(literalQuick, (bits >>> (entry & 15)) & literalMask);
      if ((entry & 15) <= 9 && second !== 0 && second < END_OF_BLOCK << 4 && bit < last && end < LONGEST_TEXT) {
        bit += second & 15;
        over |= second >> 4;
        output.setUint8(end++, second >> 4);
      }
      continue;
    }
    if (what === END_OF_BLOCK) {
      place = bit;
      seen = over;
      return end;
    }
    const which = what - 257;
    if (which > 28) return -1;
    const copyBits = at(COPY_EXTRA, which);
    const stop = end + at(COPY_BASE, which) + ((bits >>> (entry & 15)) & ((1 << copyBits) - 1));
    bit += copyBits;
    if (bit > last) return -1;
    bits = bitsAt(bit);
    const far = at(distanceQuick, bits & distanceMask) || longCode(distanceCodes, bits);
    if (far === 0 || far >> 4 > 29) return -1;
    bit += far & 15;
    if (bit > last) return -1;
    const backBits = at(BACK_EXTRA, far >> 4);
    const back = at(BACK_BASE, far >> 4) + (bitsAt(bit) & ((1 << backBits) - 1));
    bit += backBits;
    if (back > end || stop > LONGEST_TEXT) return -1;
    if (back >= 4) for (; end < stop; end += 4) output.setInt32(end, output.getInt32(end - back));
    else for (; end < stop; end++) output.setUint8(end, output.getUint8(end - back));
    end = stop;
  }
  return -1;
}

/** The length of the text now in `output`, or -1. */
function read(): number {
  place = 0;
  seen = 0;
  let end = 0;
  while (place < endOfInput) {
    const last = take(1) === 1;
    const kind = take(2);
    if (kind === 0) end = stored(end);
    else if (kind === 1) end = fixedCodes() ? coded(end) : -1;
    else end = kind === 2 && dynamicCodes() ? coded(end) : -1;
    if (end < 0 || place > endOfInput) return -1;
    if (last) return end;
  }
  return -1;
}

export function inflateText(base64: string, longest: number): string {
  if (base64.length <= LONGEST_BASE64) {
    endOfInput = inputBuffer.write(base64, 'base64') * 8;
    const end = read();
    // One letter a byte is cheaper to make a string of, and for ASCII it is the same text.
    if (end >= 0 && end <= longest) return outputBuffer.toString(seen < 128 ? 'latin1' : 'utf8', 0, end);
  }
  return inflateRawSync(Buffer.from(base64, 'base64'), { maxOutputLength: longest }).toString('utf8');
}
