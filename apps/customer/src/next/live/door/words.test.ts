import { expect, it } from 'vitest';
import { failed, type Failed } from '../you/parts';
import { no } from './words';

const refusal = (extra: Partial<Failed>): Failed => ({ ok: false, reason: 'error', message: 'x', ...extra });

// Catches: "try again" to somebody whose password was turned down for a reason they could act on, or two reasons told in the same words.
it('names each reason a password or its code is turned down, at the door and in the account', () => {
  const reasons: [string, RegExp, RegExp][] = [
    ['auth.reset_proof_invalid', /newest mail/, /newest mail/],
    ['auth.password_policy', /at least 12 characters, up to 72 bytes/, /at least 12 characters, up to 72 bytes/],
    ['auth.password_breached', /list of stolen passwords\. Choose another/, /list of stolen passwords\. Choose another/],
    ['auth.password_unchanged', /the password you have already/, /the password you have already/],
    ['identity.security_locked', /locked/, /locked/],
  ];
  for (const [code, atTheDoor, inTheAccount] of reasons) {
    expect(no(refusal({ code })), code).toMatchObject({ result: 'refused', code, words: expect.stringMatching(atTheDoor) });
    expect(failed(refusal({ code })), code).toMatchObject({ result: 'refused', code, words: expect.stringMatching(inTheAccount) });
  }
  expect(no(refusal({ code: 'auth.reset_unwired', status: 412 }))).toMatchObject({ words: expect.stringMatching(/Nothing was sent/) });
});

it('says how long the wait is after too many tries', () => {
  const tooMany = refusal({ code: 'auth.too_many_attempts', status: 429, retryAfterSeconds: 120 });
  expect(no(tooMany)).toMatchObject({ result: 'refused', words: 'Too many tries. Try again in 2 minutes.', until: expect.any(Number) });
  expect(failed(tooMany)).toMatchObject({ result: 'refused', words: expect.stringMatching(/^Too many tries/), until: expect.any(Number) });
});

// Catches: a lost answer told as a no, although the change may stand.
it('never takes a lost answer for a refusal', () => {
  const lost = refusal({ reason: 'uncertain', status: 502 });
  expect(no(lost)).toMatchObject({ words: expect.stringMatching(/^No answer came/) });
  expect(failed(lost)).toMatchObject({ result: 'unanswered' });
});
