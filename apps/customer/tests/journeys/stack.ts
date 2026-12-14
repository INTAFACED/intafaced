import { randomBytes } from 'node:crypto';
import { inject } from 'vitest';
import { encodePrincipal, serviceAuthHeadersForBody, signPrincipalHeader } from '@intafaced/contracts';
import { claimsOf, hashOf, identityCall, proveEmail, randomHandle, totpCode, type Claims, type Issued } from './identity';
import { createApiClient } from '../../src/shared/api';
import { createTradeApi } from '../../src/features/trade/trade-api';
import { fundJourneyCustomer } from '../../../../tooling/scripts/journey-fund.mjs';

export { stack } from './env';
import { stack } from './env';

type Session = { userId: string; sid: string; scopes: string[]; tier: string; mfa: boolean; exp: number };

function edgeHeaders(session: Session): Record<string, string> {
  const raw = encodePrincipal({
    sub: session.userId,
    userId: session.userId,
    sid: session.sid,
    scopes: session.scopes,
    tier: session.tier,
    mfa: session.mfa,
    expiresAt: new Date(session.exp * 1000),
  } as never);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, stack.edgeSecret(), stack.region()),
    'x-intafaced-region': stack.region(),
  };
}

type FetchLog = { method: string; path: string; status: number }[];

export function customerFetch(session: Session, opts: { dropResponses?: { n: number } } = {}) {
  const calls: FetchLog = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://customer.invalid');
    const headers: Record<string, string> = { ...(init?.headers as Record<string, string> | undefined), ...edgeHeaders(session) };
    delete headers.authorization;
    const method = init?.method ?? 'GET';
    const response = await fetch(stack.trade() + url.pathname + url.search, { ...init, headers });
    calls.push({ method, path: url.pathname, status: response.status });
    if (method === 'POST' && url.pathname === '/api/v1/orders' && opts.dropResponses && opts.dropResponses.n > 0) {
      opts.dropResponses.n -= 1;
      await response.arrayBuffer();
      throw new TypeError('fetch failed');
    }
    return response;
  }) as typeof fetch;
  return { fetcher, calls };
}

export type Onboarding = 'signed_up' | 'kyc_pending' | 'kyc_approved';

export async function newCustomer(
  opts: Parameters<typeof customerFetch>[1] & { onboarding?: Onboarding; kycTier?: 'basic' | 'full'; emailProved?: boolean } = {},
) {
  const onboarding = opts.onboarding ?? 'kyc_approved';
  const handle = randomHandle('journey');
  const email = `${handle}@example.test`;
  const password = randomBytes(18).toString('base64url');
  const issued = await identityCall<Issued>('auth.register', { handle, email, password, region: stack.region() }, null);
  let claims = claimsOf(issued.accessToken);
  if (opts.emailProved !== false) await proveEmail(email, claims);
  let recordId: string | null = null;
  if (onboarding !== 'signed_up') {
    const record = await identityCall<{ id: string }>(
      'kyc.submit',
      { tier: opts.kycTier ?? 'basic', jurisdiction: stack.region() },
      claims,
    );
    recordId = record.id;
  }
  const customer = {
    userId: issued.userId,
    handle,
    email,
    password,
    recordId,
    async approveKyc() {
      if (!this.recordId) throw new Error('no KYC request filed');
      const [proposer, approver] = inject('operators');
      const fields = { recordId: this.recordId };
      const payloadHash = hashOf('kyc.approve', fields);
      const proposed = await identityCall<{ approvalId: string }>(
        'actionApproval.propose',
        {
          actionType: 'kyc.approve',
          targetService: 'svc-identity',
          targetId: 'kyc.approve',
          expectedVersion: '1',
          payloadHash,
          policyVersion: 'local-test:journey-v1',
        },
        proposer,
      );
      const approved = await identityCall<{ approvalId: string; operationId: string; approverId: string }>(
        'actionApproval.approve',
        { approvalId: proposed.approvalId, expectedPayloadHash: payloadHash },
        approver,
      );
      await identityCall(
        'kyc.approve',
        {
          recordId: this.recordId,
          approvalId: approved.approvalId,
          operationId: approved.operationId,
          confirmOperatorId: approved.approverId,
        },
        proposer,
      );
    },
    async stepUp(): Promise<Claims> {
      const now = Date.now();
      const login = claimsOf((await identityCall<Issued>('auth.login', { identifier: email, password }, null)).accessToken);
      const enrolled = await identityCall<{ secret: string }>('totp.enrol', {}, login);
      await identityCall('totp.confirm', { secret: enrolled.secret, code: totpCode(enrolled.secret, now) }, login);
      const elevated = await identityCall<{ accessToken: string }>(
        'auth.stepUp',
        { totpCode: totpCode(enrolled.secret, now + 30_000) },
        login,
      );
      return claimsOf(elevated.accessToken);
    },
    async signIn() {
      const again = await identityCall<Issued>('auth.login', { identifier: email, password }, null);
      return signedIn(sessionOf(claimsOf(again.accessToken), issued.userId), opts, customer);
    },
  };
  if (onboarding === 'kyc_approved') await customer.approveKyc();
  claims = claimsOf((await identityCall<Issued>('auth.login', { identifier: email, password }, null)).accessToken);
  return signedIn(sessionOf(claims, issued.userId), opts, customer);
}

function sessionOf(claims: Claims, userId: string): Session {
  return { userId, sid: claims.sid, scopes: claims.scopes, tier: claims.tier, mfa: claims.mfa, exp: claims.exp };
}

type Account = {
  userId: string;
  handle: string;
  email: string;
  password: string;
  approveKyc(): Promise<void>;
  stepUp(): Promise<Claims>;
  signIn(): Promise<Customer>;
};

function signedIn(session: Session, opts: Parameters<typeof customerFetch>[1], account: Account) {
  const { fetcher, calls } = customerFetch(session, opts);
  const api = createApiClient({ fetch: fetcher, token: () => 'journey-session' });
  return {
    userId: session.userId,
    session,
    account,
    api,
    trade: createTradeApi(api),
    calls,
    again: (again: Parameters<typeof customerFetch>[1]) => signedIn(session, again, account),
  };
}
export type Customer = Awaited<ReturnType<typeof newCustomer>>;

async function ledgerRead(path: string, body: unknown): Promise<unknown> {
  const raw = JSON.stringify(body);
  const response = await fetch(stack.ledger() + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-trade', stack.internalSecret(), raw) },
    body: raw,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`ledger ${path} ${response.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

export async function fund(userId: string, assetId: string, amount: string): Promise<void> {
  await fundJourneyCustomer({ ledgerUrl: stack.ledger(), internalSecret: stack.internalSecret(), userId, assetId, amount });
}

export async function ledgerAvailable(userId: string, assetId: string): Promise<string> {
  const json = (await ledgerRead('/trpc/balance', { ownerType: 'user', ownerId: userId, assetId, kind: 'available' })) as {
    amount?: string;
  };
  return String(json.amount ?? '0');
}

export async function until<T>(what: string, read: () => Promise<T | undefined>, ms = 20_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`journey: timed out waiting for ${what}`);
    await new Promise((done) => setTimeout(done, 250));
  }
}
