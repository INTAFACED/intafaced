import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type { Principal } from '@intafaced/auth';

const art = new Map([
  ['/api/v1/bank/card-art/dragon', 'card-dragon.webp'],
  ['/api/v1/bank/card-art/tiger', 'card-tiger.webp'],
  ['/api/v1/bank/card-art/wolf', 'card-wolf.webp'],
]);
const maxSize = 1024 * 1024;

async function image(directory: string, file: string) {
  if (!isAbsolute(directory)) return null;
  const handle = await open(join(directory, file), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 16 || stat.size > maxSize) return null;
    const bytes = Buffer.alloc(stat.size);
    const read = await handle.read(bytes, 0, stat.size, 0);
    if (
      read.bytesRead !== stat.size ||
      bytes.toString('latin1', 0, 4) !== 'RIFF' ||
      bytes.readUInt32LE(4) !== stat.size - 8 ||
      bytes.toString('latin1', 8, 12) !== 'WEBP' ||
      !['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('latin1', 12, 16))
    )
      return null;
    return 'data:image/webp;base64,' + bytes.toString('base64');
  } finally {
    await handle.close();
  }
}

/** Local, replaceable finishes. Never accept a path from a caller. */
export async function cardArt(path: string, principal: Pick<Principal, 'userId' | 'sid' | 'kid' | 'scopes'> | null, directory: string) {
  const file = art.get(path);
  if (!file || !principal?.sid || !principal.userId || principal.kid !== undefined || !principal.scopes.includes('bank:read')) return null;
  return { image: await image(directory, file).catch(() => null) };
}
