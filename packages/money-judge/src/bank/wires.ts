import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { isRecord } from '@intafaced/contracts/guards';

/** What our services sign for each other, and what the test issuer signs. The keys are made for one day and thrown away. */
export const keys = () => ({ edge: randomBytes(32).toString('hex'), inside: randomBytes(32).toString('hex'), issuer: randomBytes(32) });
export type Keys = ReturnType<typeof keys>;

const mac = (key: string | Buffer, text: string): string => createHmac('sha256', key).update(text).digest('hex');
const seconds = (): number => Math.floor(Date.now() / 1000);

/** A signed-in person, as the front door tells it to a service. */
export function asPerson({ edge }: Keys, user: string): Record<string, string> {
  const said = JSON.stringify({
    sub: user,
    scopes: ['bank:read', 'bank:write'],
    // oxlint-disable-next-line garden/no-made-up-principal -- it signs for the made people of one day, with a key that only that day's bank knows
    tier: 'full',
    mfa: true,
    sid: '99999999-9999-4999-8999-999999999999',
    userId: user,
    expiresAt: '2099-01-01T00:00:00.000Z',
  });
  return {
    'x-intafaced-principal': said,
    'x-intafaced-principal-sig': mac(edge, `${said}\nregion=DE`),
    'x-intafaced-region': 'DE',
  };
}
export function asService({ inside }: Keys, service: string, body: string): Record<string, string> {
  const [at, digest] = [String(seconds()), createHash('sha256').update(body).digest('hex')];
  const part = (text: string): string => `${text.length}:${text}\n`;
  return {
    'x-intafaced-service': service,
    'x-intafaced-service-ts': at,
    'x-intafaced-service-body': digest,
    'x-intafaced-service-sig': mac(inside, `intafaced-s2s-v2\n${part(service)}${part(at)}${part(digest)}`),
  };
}
export function asShop({ issuer }: Keys, body: string): Record<string, string> {
  const at = seconds();
  return { 'issuer-signature': `t=${at},v1=${mac(issuer, `${at}.${body}`)}` };
}

export interface Said {
  readonly status: number;
  readonly text: string;
}
/** Null: the line breaks, and nobody hears an answer. */
export type Answers = (asked: { readonly path: string; readonly body: string; readonly request: IncomingMessage }) => Promise<Said | null>;
export interface Door {
  readonly url: string;
  close(): Promise<void>;
}
export async function door(answers: Answers): Promise<Door> {
  const server: Server = createServer((request, response) => {
    void (async () => {
      let body = '';
      for await (const part of request) body += String(part);
      const said = await answers({ path: request.url ?? '/', body, request });
      if (said === null) return void response.destroy();
      response.writeHead(said.status, { 'content-type': 'application/json' }).end(said.text);
    })().catch(() => void response.destroy());
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const at = server.address();
  if (at === null || typeof at === 'string') throw new Error('this door has no port');
  return {
    url: `http://127.0.0.1:${at.port}`,
    close: () => (server.closeAllConnections(), new Promise((done) => server.close(() => done()))),
  };
}
export const yes = (what: unknown): Said => ({ status: 200, text: JSON.stringify(what) });
export const at = (value: unknown, ...path: readonly string[]): unknown =>
  path.reduce<unknown>((now, key) => (isRecord(now) ? now[key] : undefined), value);
export const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
