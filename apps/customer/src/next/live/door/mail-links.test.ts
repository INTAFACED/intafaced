import { expect, it, vi } from 'vitest';
import type { ApiResult } from '../../../shared/api';
import { takeMailLink } from './mail-links';

const link = (href: string, answer?: unknown) => {
  const url = new URL(href, 'https://app.example'),
    leave = vi.fn(),
    call = vi.fn(async () => answer as ApiResult<unknown>);
  return { it: takeMailLink(url, leave, () => ({ call }) as never), leave, call };
};
const no = (code: string, reason = 'refused') => ({ ok: false, reason, code, message: code });

// Catches: an address confirmed or an account frozen by a mail program that only looks at the link, and a token that stays in the history.
it('does nothing before the press, takes the token out of the address and sends exactly it', async () => {
  const mail = link('/confirm-email?token=TEST-a', { ok: true, data: { confirmed: true } }),
    freeze = link('/freeze/confirm#token=TEST-b', {
      ok: true,
      data: { frozen: true, firstUse: true, frozenNow: true, since: '2026-12-25T00:00:00Z' },
    });
  expect([mail.leave.mock.calls, freeze.leave.mock.calls]).toEqual([[['/confirm-email']], [['/freeze/confirm']]]);
  expect(mail.call).not.toHaveBeenCalled();
  expect(freeze.call).not.toHaveBeenCalled();
  expect(await mail.it!.press()).toMatchObject({ title: 'Your email address is confirmed' });
  expect(await freeze.it!.press()).toMatchObject({ title: 'Your account is frozen', next: { to: '/login' } });
  expect(mail.call).toHaveBeenCalledWith(expect.anything(), { token: 'TEST-a' });
  expect(freeze.call).toHaveBeenCalledWith(expect.anything(), { token: 'TEST-b' });
  expect(freeze.leave).toHaveBeenLastCalledWith('/login');
});

// Catches: somebody who believes their account is frozen when it isn't, or that nothing happened when nobody knows.
it('says frozen only when it is, and that nobody knows when no answer came', async () => {
  const opened = link('/freeze/confirm#token=x', {
    ok: true,
    data: { frozen: true, firstUse: false, frozenNow: false, since: '2026-12-25T00:00:00Z' },
  });
  expect(await opened.it!.press()).toMatchObject({ title: 'Your account is not frozen now' });
  expect(await link('/freeze/confirm#token=x', no('identity.freeze_link_invalid')).it!.press()).toMatchObject({
    title: 'This link doesn’t work',
  });
  expect(await link('/freeze/confirm#token=x', no('', 'uncertain')).it!.press()).toMatchObject({
    again: expect.stringContaining('may have happened'),
  });
  expect(await link('/confirm-email?token=x', no('auth.email_confirm_used')).it!.press()).toMatchObject({
    title: 'This link doesn’t work any more',
  });
  expect(link('/freeze/confirm').it!.dead).not.toBeNull();
  expect(link('/home').it).toBeNull();
});
