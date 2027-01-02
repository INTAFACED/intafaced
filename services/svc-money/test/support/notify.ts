import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { NOTIFY_HEARD, NOTIFY_WAY_GONE } from '@intafaced/contracts/notify-ways-procedures';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';

/** Whoever knows when a device or an address of somebody went, for tests. */
export interface PretendNotify {
  readonly url: string;
  /** One of theirs went then. In milliseconds. */
  went(userId: string, at: number): void;
  answers(yes: boolean): void;
  /** Since when they could hear of whatever they were told last, in milliseconds. Null: not yet. Unsaid: as soon as it was handed on. */
  hears(userId: string, since: number | null): void;
  close(): Promise<void>;
}
export async function pretendNotify(secret: string): Promise<PretendNotify> {
  const gone: { readonly userId: string; readonly at: number }[] = [];
  const since = new Map<string, number | null>();
  let isThere = true;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (part: Buffer) => (body += part.toString()));
    req.on('end', () => {
      const answer = (status: number, said: object) =>
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(said));
      const { service } = verifyServiceRequest(Object.assign(req, { body }), { legacySecret: secret });
      if (!isThere || service !== 'svc-money') return void answer(isThere ? 401 : 503, { error: 'no' });
      if (req.url === NOTIFY_HEARD.path) {
        const { userId } = NOTIFY_HEARD.input.parse(JSON.parse(body));
        const at = since.get(userId) ?? (since.has(userId) ? null : 0);
        return void answer(200, { userId, since: at === null ? null : new Date(at).toISOString() });
      }
      if (req.url !== NOTIFY_WAY_GONE.path) return void answer(404, { error: 'no' });
      const { userId, from, to } = NOTIFY_WAY_GONE.input.parse(JSON.parse(body));
      const [first, last] = [Date.parse(from), Date.parse(to)];
      answer(200, { userId, gone: gone.some((one) => one.userId === userId && one.at >= first && one.at <= last) });
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    went: (userId, at) => void gone.push({ userId, at }),
    hears: (userId, at) => void since.set(userId, at),
    answers: (yes) => void (isThere = yes),
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}
