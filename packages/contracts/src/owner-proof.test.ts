import { expect, it } from 'vitest';
import { IDENTITY_ACCOUNT_APPEAL_SUBMIT_SIGNED_OUT } from './identity-account-appeal-procedures.js';
import {
  IDENTITY_ACCOUNT_COMPROMISED_START,
  IDENTITY_ACCOUNT_SAFETY_CLEAR_EXTRA_CONTROLS,
  IDENTITY_ACCOUNT_SAFETY_SET_EXTRA_CONTROLS,
} from './identity-account-procedures.js';
import { IDENTITY_AUTH_SELF_FREEZE } from './identity-auth-procedures.js';
import { IDENTITY_MFA_RESET_START } from './identity-mfa-reset-procedures.js';

const passkey = {
  id: 'AQID',
  rawId: 'AQID',
  type: 'public-key',
  response: { clientDataJSON: 'AQID', authenticatorData: 'AQID', signature: 'AQID' },
};

it.each([
  { record: IDENTITY_ACCOUNT_APPEAL_SUBMIT_SIGNED_OUT, own: { identifier: 'someone', text: 'Look again', clientRequestId: 'appeal-1' } },
  { record: IDENTITY_AUTH_SELF_FREEZE, own: { reason: 'temporary' } },
  { record: IDENTITY_ACCOUNT_COMPROMISED_START, own: {} },
  { record: IDENTITY_ACCOUNT_SAFETY_SET_EXTRA_CONTROLS, own: { controls: [], allowance: { amount: '1', assetId: 'USDC' } } },
  { record: IDENTITY_ACCOUNT_SAFETY_CLEAR_EXTRA_CONTROLS, own: {} },
  { record: IDENTITY_MFA_RESET_START, own: { identifier: 'someone' } },
])('$record.name takes the password or a passkey, and one of them is needed', ({ record, own }) => {
  const accepts = (proof: object) => record.input.safeParse({ ...own, ...proof }).success;
  expect(accepts({ passkey })).toBe(true);
  expect(accepts({ password: 'placeholder' })).toBe(true);
  expect(accepts({})).toBe(false);
  expect(accepts({ password: 'placeholder', passkey })).toBe(false);
});
