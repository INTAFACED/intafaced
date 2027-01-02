/** Text files as one zip, not pressed together: a shop's own upload page takes nothing else. https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT */
const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let bit = 0; bit < 8; bit++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function checksum(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = (CRC[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/** Two bytes for each of `small`, four for each of `big`. */
const head = (...parts: readonly (readonly [2 | 4, number])[]): Uint8Array => {
  const view = new DataView(new ArrayBuffer(parts.reduce((sum, [size]) => sum + size, 0)));
  let at = 0;
  for (const [size, value] of parts) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return new Uint8Array(view.buffer);
};
/** Names in UTF-8, and a day that never changes: the same files are the same zip. */
const UTF8 = 0x0800;
const DAY = (47 << 9) | (1 << 5) | 1;

export function zip(files: readonly (readonly [name: string, text: string])[]): Blob {
  const [write, body, list] = [new TextEncoder(), [] as Uint8Array[], [] as Uint8Array[]];
  const sizeOf = (all: readonly Uint8Array[]): number => all.reduce((sum, one) => sum + one.length, 0);
  for (const [path, text] of files) {
    const [name, bytes, from] = [write.encode(path), write.encode(text), sizeOf(body)];
    const facts = [
      [2, UTF8],
      [2, 0],
      [2, 0],
      [2, DAY],
      [4, checksum(bytes)],
      [4, bytes.length],
      [4, bytes.length],
      [2, name.length],
      [2, 0],
    ] as const;
    body.push(head([4, 0x04034b50], [2, 20], ...facts), name, bytes);
    list.push(head([4, 0x02014b50], [2, 20], [2, 20], ...facts, [2, 0], [2, 0], [2, 0], [4, 0], [4, from]), name);
  }
  const end = head([4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, sizeOf(list)], [4, sizeOf(body)], [2, 0]);
  return new Blob([...body, ...list, end] as BlobPart[], { type: 'application/zip' });
}
