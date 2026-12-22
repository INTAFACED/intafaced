import { afterEach, describe, expect, it, vi } from 'vitest';
import { ledgerDoor } from './ledger-door.mjs';

// intafaced#13562: J-derivatives-26 #6 read the ledger door with the token minted for the file's first read, minutes
// after it had expired (401 token.expired). Each read now sends a token minted for it; the sign-in is opened once.
describe('ledgerDoor', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('signs in once and sends a freshly minted token on every read', async () => {
    const sent = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init) => {
        sent.push([url, init.headers.authorization]);
        return new Response('{"ok":true}', { status: 200 });
      }),
    );
    let minted = 0;
    const open = vi.fn(async () => ({ url: 'http://ledger.test', token: async () => `t${++minted}` }));
    const read = ledgerDoor(open);
    expect(await read('/operator/trace?businessKey=a')).toEqual({ ok: true });
    expect(await read('/operator/trace?businessKey=b')).toEqual({ ok: true });
    expect(open).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([
      ['http://ledger.test/operator/trace?businessKey=a', 'Bearer t1'],
      ['http://ledger.test/operator/trace?businessKey=b', 'Bearer t2'],
    ]);
  });

  it('a refusal still fails the read, with what the door said', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"code":"token.expired"}', { status: 401 })),
    );
    const read = ledgerDoor(async () => ({ url: 'http://ledger.test', token: async () => 't' }));
    await expect(read('/x')).rejects.toThrow(/token\.expired/);
  });
});
