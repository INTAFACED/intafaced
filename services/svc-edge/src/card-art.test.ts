import { resolve } from './routes.js';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { cardArt } from './card-art.js';

const user = { sid: 'session', userId: 'reader', scopes: ['bank:read'] };
const path = '/api/v1/bank/card-art/dragon';
it('requires a signed in bank reader, never an API key', async () => {
  expect(resolve(path)?.upstream.module).toBe('bank');
  for (const principal of [null, { ...user, kid: 'api' }, { ...user, scopes: [] }, { ...user, sid: '' }])
    expect(await cardArt(path, principal, '')).toBeNull();
});
it('reads only a named finish and falls back if absent, changed, oversized or linked', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'finishes-'));
  try {
    for (const other of [path + '?query', path + '/../wolf', path + '.webp', path.replace('dragon', 'steel')])
      expect(await cardArt(other, user, dir)).toBeNull();
    for (const folder of [dir, '', '.']) expect(await cardArt(path, user, folder)).toEqual({ image: null });
    const file = join(dir, 'card-dragon.webp');
    const bytes = Buffer.from('RIFF\x08\0\0\0WEBPVP8X');
    await writeFile(file, bytes);
    expect(await cardArt(path, user, dir)).toEqual({ image: 'data:image/webp;base64,' + bytes.toString('base64') });
    await symlink(file, join(dir, 'card-wolf.webp'));
    expect(await cardArt('/api/v1/bank/card-art/wolf', user, dir)).toEqual({ image: null });
    for (const data of [Buffer.alloc(16), Buffer.alloc(1024 * 1024 + 1)]) {
      await writeFile(file, data);
      expect(await cardArt(path, user, dir)).toEqual({ image: null });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
