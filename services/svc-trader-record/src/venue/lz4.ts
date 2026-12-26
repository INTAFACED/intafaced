import { sure } from '@intafaced/feature-kit';
/** Most a file may unpack to. The largest app's day is far below it. */
const LIMIT = 512 * 1024 * 1024;

/**
 * Unpacks an LZ4 frame, the format of the venue's daily files. Node has no LZ4, and this is all of it that we need. Checksums are
 * skipped: a damaged file gives rows that match no trade, and only a match counts for anything.
 */
export function unpackLz4(frame: Buffer): Buffer {
  const bad = (): never => {
    throw new Error('not a whole LZ4 frame');
  };
  if (frame.length < 7 || frame.readUInt32LE(0) !== 0x184d2204) bad();
  const flags = sure(frame[4]);
  const [hasBlockChecksum, hasSize, hasDictionary] = [(flags & 0x10) !== 0, (flags & 0x08) !== 0, (flags & 0x01) !== 0];
  let at = 6 + (hasSize ? 8 : 0) + (hasDictionary ? 4 : 0) + 1;
  let out = Buffer.allocUnsafe(Math.max(frame.length * 6, 1 << 16));
  let end = 0;
  const need = (more: number): void => {
    if (end + more <= out.length) return;
    if (end + more > LIMIT) bad();
    const bigger = Buffer.allocUnsafe(Math.min(LIMIT, Math.max(out.length * 2, end + more)));
    out.copy(bigger, 0, 0, end);
    out = bigger;
  };
  for (;;) {
    if (at + 4 > frame.length) bad();
    const header = frame.readUInt32LE(at);
    at += 4;
    if (header === 0) return out.subarray(0, end);
    const size = header & 0x7fffffff;
    const stop = at + size;
    if (stop > frame.length) bad();
    if (header >>> 31 === 1) {
      need(size);
      frame.copy(out, end, at, stop);
      end += size;
      at = stop;
    }
    while (at < stop) {
      const token = sure(frame[at++]);
      const length = (from: number): number => {
        let total = from;
        if (from === 15)
          for (let more = 255; more === 255; total += more) {
            if (at >= stop) bad();
            more = sure(frame[at++]);
          }
        return total;
      };
      const literals = length(token >> 4);
      if (at + literals > stop) bad();
      need(literals);
      frame.copy(out, end, at, at + literals);
      at += literals;
      end += literals;
      if (at >= stop) break;
      const offset = frame.readUInt16LE(at);
      at += 2;
      const match = length(token & 15) + 4;
      if (offset === 0 || offset > end) bad();
      need(match);
      // Byte by byte when the copy runs into what it writes.
      if (offset >= match) out.copy(out, end, end - offset, end - offset + match);
      else for (let i = 0; i < match; i++) out[end + i] = sure(out[end + i - offset]);
      end += match;
    }
    at = stop + (hasBlockChecksum ? 4 : 0);
  }
}
