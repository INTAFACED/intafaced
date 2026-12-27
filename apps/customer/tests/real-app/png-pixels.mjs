import { inflateSync } from 'node:zlib';

/** The colours [red, green, blue] of a browser's picture at these places [x, y]: a PNG of 8 bits a colour, not interlaced. Throws on any other. */
export function pngPixels(png, places) {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const [depth, kind, , , interlaced] = png.subarray(24, 29);
  const size = { 2: 3, 6: 4 }[kind];
  if (depth !== 8 || !size || interlaced) throw new Error(`not a picture this reads: ${depth} bits, colour type ${kind}`);
  const packed = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at))
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') packed.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  const raw = inflateSync(Buffer.concat(packed));
  const line = width * size;
  // Each line says first how it was written: as it is, or as what it differs from the pixel before it, above it, or both.
  const last = Math.max(...places.map(([, y]) => y));
  const out = Buffer.alloc(line * height);
  for (let y = 0; y < height && y <= last; y += 1) {
    const how = raw[y * (line + 1)];
    const from = y * (line + 1) + 1;
    const to = y * line;
    for (let x = 0; x < line; x += 1) {
      const left = x >= size ? out[to + x - size] : 0;
      const up = y > 0 ? out[to + x - line] : 0;
      let guess = 0;
      if (how === 1) guess = left;
      else if (how === 2) guess = up;
      else if (how === 3) guess = (left + up) >> 1;
      else if (how === 4) guess = nearest(left, up, x >= size && y > 0 ? out[to + x - line - size] : 0);
      out[to + x] = raw[from + x] + guess;
    }
  }
  return places.map(([x, y]) => {
    if (x >= width || y >= height) throw new Error(`(${x}, ${y}) is outside a picture of ${width} by ${height}`);
    return Array.from(out.subarray((y * width + x) * size, (y * width + x) * size + 3));
  });
}

/** PNG's third guess (Paeth): whichever of the three lies nearest to left + up - corner. */
function nearest(left, up, corner) {
  const a = Math.abs(up - corner);
  const b = Math.abs(left - corner);
  const c = Math.abs(left + up - 2 * corner);
  return a <= b && a <= c ? left : b <= c ? up : corner;
}
