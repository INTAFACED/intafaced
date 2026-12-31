import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';

export interface PretendIdentity {
  readonly url: string;
  freeze(userId: string): void;
  thaw(userId: string): void;
  /** `silent`: it takes the question and never answers. `broken`: it answers, and nothing that helps. */
  is(how: 'fine' | 'silent' | 'broken'): void;
  close(): Promise<void>;
}

/** Whoever knows if somebody froze everything of theirs, for tests. It knows everybody, and answers only a service of ours. */
export async function pretendIdentity(secret: string): Promise<PretendIdentity> {
  const frozen = new Map<string, string>();
  let how: Parameters<PretendIdentity['is']>[0] = 'fine';
  const server = createServer((req, res) => {
    const userId = /^\/internal\/self-freeze\/([0-9a-f-]{36})$/i.exec(req.url ?? '')?.[1];
    const answer = (status: number, body: object) =>
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (how === 'silent') return;
    if (how === 'broken') return void answer(503, { error: 'not now' });
    // What a question without a body has signed is that there is none.
    const asking = verifyServiceRequest(Object.assign(req, { body: '' }), { legacySecret: secret });
    if (asking.service === null || userId === undefined) return void answer(asking.service === null ? 401 : 404, { error: 'no' });
    const since = frozen.get(userId.toLowerCase()) ?? null;
    answer(200, { userId, frozen: since !== null, since });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    freeze: (userId) => void frozen.set(userId.toLowerCase(), new Date().toISOString()),
    thaw: (userId) => void frozen.delete(userId.toLowerCase()),
    is: (now) => void (how = now),
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}
