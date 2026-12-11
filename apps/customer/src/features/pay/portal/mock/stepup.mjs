import { NOT_MINE, ok, refuse } from './shared.mjs';

export const TEST_TOTP_CODE = '000000';
const STEP_UP_TOKEN_PREFIX = 'TEST-stepup.';
const TEN_MINUTES = 600_000;

const MONEY_CALL_SCOPE = {
  'payment.refund': 'pay:refund',
  'settlement.payout': 'pay:payout',
  'merchantControl.approvals.request': 'pay:payout',
  'merchantControl.approvals.cancel': 'pay:payout',
  'conversion.execute': 'pay:payout',
};

export function createStepUpMock(ctx, { mode = 'ok' } = {}) {
  const minted = [];
  const spent = new Set();
  let challenge = null;
  let issued = 0;
  const begun = new Map();
  const approvals = new Map();
  const encode = (value) => Buffer.from(value).toString('base64url');
  return {
    minted,
    isStepUpToken: (bearer) => typeof bearer === 'string' && bearer.startsWith(STEP_UP_TOKEN_PREFIX),
    expireAll() {
      for (const m of minted) m.expiresAt = 0;
    },
    refusalFor(procedure, bearer) {
      const scope = MONEY_CALL_SCOPE[procedure];
      if (!scope) return null;
      const token = minted.find((m) => m.token === bearer);
      if (!token || !token.scopes.includes(scope)) return { status: 403, code: 'pay.scope_missing', message: `Missing scope ${scope}` };
      if (token.expiresAt <= Date.now()) return { status: 401, code: '', message: 'Token expired' };
      return null;
    },
    spendDestinationApproval(id, destination) {
      const held = approvals.get(id);
      approvals.delete(id);
      return Boolean(
        held &&
        ['merchantId', 'railId', 'kind', 'ref'].every((k) => held.fields[k] === destination[k]) &&
        held.scope === 'pay.step_up.payoutDestination.set',
      );
    },
    spendReceivingWalletApproval(id, wallet) {
      const held = approvals.get(id);
      approvals.delete(id);
      return Boolean(
        held &&
        ['merchantId', 'family', 'extendedPublicKey'].every((k) => held.fields[k] === wallet[k]) &&
        held.scope === 'pay.step_up.receivingWallet.save',
      );
    },
    async handle(procedure, input, route) {
      if (procedure === 'stepUp.begin') {
        if (mode === 'keys') return refuse(route, 403, '', 'API keys and sub-accounts cannot confirm a payment');
        const challengeId = `00000000-0000-4000-8000-${String(++issued).padStart(12, '0')}`;
        const expiresAt = new Date(Date.now() + 120_000).toISOString();
        const started = {
          scope: input.scope,
          purpose: input.purpose,
          amount: input.amount ?? null,
          target: input.target ?? null,
          fields: input.fields ?? {},
        };
        begun.set(challengeId, started);
        return ok(route, {
          challengeId,
          expiresAt,
          scope: started.scope,
          purpose: started.purpose,
          amount: started.amount,
          target: started.target,
          totp: true,
          webauthn: null,
        });
      }
      if (procedure === 'stepUp.complete') {
        const started = begun.get(input.challengeId);
        begun.delete(input.challengeId);
        if (!started) return refuse(route, 401, 'auth.step_up_expired', 'That confirmation expired');
        if (input.totpCode !== TEST_TOTP_CODE) return refuse(route, 401, 'auth.mfa_invalid', 'Invalid two-factor code');
        const stepUpApprovalId = `00000000-0000-4000-9000-${String(issued).padStart(12, '0')}`;
        approvals.set(stepUpApprovalId, started);
        return ok(route, {
          stepUpApprovalId,
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
          scope: started.scope,
          purpose: started.purpose,
          amount: started.amount,
          target: started.target,
        });
      }
      if (procedure === 'auth.stepUpOptions') {
        challenge = encode(`TEST-challenge-${++issued}`);
        return ok(route, { challenge, timeout: 60000, userVerification: 'preferred', allowCredentials: [] });
      }
      if (procedure !== 'auth.stepUpPay') return NOT_MINE;
      if (mode === 'keys') return refuse(route, 403, '', 'API keys and sub-accounts cannot confirm a payment');
      const scopes = Array.isArray(input.scopes) ? input.scopes : [];
      if (mode === 'role')
        return refuse(
          route,
          403,
          'pay.role_not_allowed',
          `Your role on this merchant does not allow ${scopes.includes('pay:payout') ? 'payout.send' : 'refunds.create'} [pay.role_not_allowed]`,
        );
      const proof = input.factorProof ?? {};
      if ('totpCode' in proof) {
        if (proof.totpCode !== TEST_TOTP_CODE) return refuse(route, 401, 'auth.mfa_invalid', 'Invalid two-factor code');
      } else if ('webauthn' in proof) {
        let asked = null;
        try {
          asked = JSON.parse(Buffer.from(proof.webauthn.response.clientDataJSON, 'base64url').toString('utf8')).challenge;
        } catch {
          asked = null;
        }
        if (!asked || asked !== challenge || spent.has(asked))
          return refuse(route, 401, 'auth.webauthn_invalid', 'Invalid two-factor assertion');
        spent.add(asked);
      } else {
        return refuse(
          route,
          412,
          'auth.step_up_required',
          "Confirm it's you with a passkey or authenticator code. [auth.step_up_required]",
        );
      }
      const expiresAt = Date.now() + TEN_MINUTES;
      const token = `${STEP_UP_TOKEN_PREFIX}${minted.length + 1}`;
      minted.push({ token, scopes, expiresAt, merchantId: input.merchantId });
      return ok(route, {
        accessToken: token,
        expiresAt: new Date(expiresAt).toISOString(),
        scopes: ['pay:read', 'pay:write', ...scopes],
        refreshable: false,
      });
    },
  };
}
