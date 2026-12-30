import { randomUUID } from 'node:crypto';
import { createServer, request, type IncomingHttpHeaders, type OutgoingHttpHeaders } from 'node:http';
import {
  EDGE_PRINCIPAL_HEADER,
  EDGE_SIGNATURE_HEADER,
  encodeForwardedPrincipal,
  generateEdgePrincipalKeyPair,
  signPrincipalHeaderEd25519,
} from '@intafaced/contracts/edge';

const LIFETIME = 60;
const REGION = 'XX';
const COOKIE = 'pretend-person';

export interface PretendFrontDoor {
  /** What a service has to be told, so that it believes this front door. */
  readonly settings: {
    readonly EDGE_PRINCIPAL_PUBLIC_KEY: string;
    readonly EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: string;
    readonly EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: string;
  };
  /** The account of a pretend person: the same name is the same account as long as this front door lives. */
  account(name: string): string;
  /** What the front door puts on a request of this person. */
  says(name: string): Record<string, string>;
  /** Stands before `target`, on this computer only. `/pretend/sign-in?as=anna` signs in, `/pretend/sign-out` out. */
  open(target: string, port?: number): Promise<{ readonly url: string; close(): Promise<void> }>;
}

/** INTAFACED's front door for tests and for trying things out: its key is made anew each time, and it never leaves this computer. */
export function pretendFrontDoor(): PretendFrontDoor {
  const key = generateEdgePrincipalKeyPair();
  const accounts = new Map<string, string>();
  const account = (name: string): string => {
    if (!/^[a-z][a-z0-9-]{0,30}$/.test(name)) throw new Error(`"${name}" is no name for a pretend person`);
    const known = accounts.get(name) ?? randomUUID();
    accounts.set(name, known);
    return known;
  };
  const says = (name: string): Record<string, string> => {
    const id = account(name);
    const raw = encodeForwardedPrincipal(
      {
        sub: id,
        userId: id,
        sid: randomUUID(),
        scopes: ['identity:read'],
        tier: 'none',
        mfa: true,
        expiresAt: new Date(Date.now() + 900_000),
      },
      LIFETIME,
    );
    return {
      [EDGE_PRINCIPAL_HEADER]: raw,
      [EDGE_SIGNATURE_HEADER]: signPrincipalHeaderEd25519(raw, key.privateKey, REGION),
      'x-intafaced-region': REGION,
    };
  };

  /** Whatever a caller says about who they are stays outside, as at the real one. */
  const passedOn = (headers: IncomingHttpHeaders, name: string | undefined): OutgoingHttpHeaders => {
    const { authorization: _, cookie, ...rest } = headers;
    const kept = (cookie ?? '').split(/; */).filter((c) => c !== '' && !c.startsWith(`${COOKIE}=`));
    return {
      ...Object.fromEntries(Object.entries(rest).filter(([h]) => !h.startsWith('x-intafaced-') && h !== 'x-forwarded-for')),
      ...(kept.length === 0 ? {} : { cookie: kept.join('; ') }),
      ...(name === undefined ? {} : says(name)),
    };
  };

  const open: PretendFrontDoor['open'] = async (target, port = 0) => {
    const to = new URL(target);
    if (!['127.0.0.1', 'localhost'].includes(to.hostname)) throw new Error('the pretend front door only stands before this computer');
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://door');
      const signIn = url.pathname === '/pretend/sign-in' ? (url.searchParams.get('as') ?? '') : null;
      if (signIn !== null || url.pathname === '/pretend/sign-out') {
        try {
          if (signIn !== null) account(signIn);
        } catch (err) {
          return void res.writeHead(400, { 'content-type': 'text/plain' }).end(err instanceof Error ? err.message : 'no');
        }
        const cookie = `${COOKIE}=${signIn ?? ''}; Path=/; HttpOnly; SameSite=Strict${signIn === null ? '; Max-Age=0' : ''}`;
        return void res.writeHead(303, { 'set-cookie': cookie, location: '/' }).end();
      }
      const said = new RegExp(`(?:^|; *)${COOKIE}=([a-z][a-z0-9-]{0,30})(?:;|$)`).exec(req.headers.cookie ?? '')?.[1];
      const on = request(
        { hostname: to.hostname, port: to.port, method: req.method, path: req.url, headers: passedOn(req.headers, said) },
        (answer) => {
          res.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(res);
        },
      );
      on.on('error', () =>
        res.headersSent ? res.destroy() : res.writeHead(502, { 'content-type': 'text/plain' }).end('The service is not there.'),
      );
      res.on('close', () => on.destroy());
      req.pipe(on);
    });
    await new Promise<void>((done, fail) => server.once('error', fail).listen(port, '127.0.0.1', done));
    const at = server.address();
    if (at === null || typeof at === 'string') throw new Error('the pretend front door has no port');
    return {
      url: `http://127.0.0.1:${at.port}`,
      close: () =>
        new Promise<void>((done) => {
          server.close(() => done());
          server.closeAllConnections();
        }),
    };
  };

  return {
    settings: {
      EDGE_PRINCIPAL_PUBLIC_KEY: key.publicKey,
      EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: String(LIFETIME),
      EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: '5',
    },
    account,
    says,
    open,
  };
}
