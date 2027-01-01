import { expect, it, vi } from 'vitest';
import type { ApiResult } from '../../../shared/api';
import { takeByMail } from './by-mail';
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
    again: expect.stringContaining('may have gone through'),
  });
  expect(await link('/confirm-email?token=x', no('auth.email_confirm_used')).it!.press()).toMatchObject({
    title: 'This link is no longer valid',
  });
  expect(link('/freeze/confirm').it!.dead).not.toBeNull();
  expect(link('/home').it).toBeNull();
});

// Catches: "Stop these updates" that stops nothing, a page that says so when nobody knows, and a letter that Support never gets because its link opens
// a page that isn't there: for somebody who is locked out it is the last way in.
it('does what the links of Support and of the status mails say', async () => {
  const state = (now: string) => ({ ok: true, data: { state: now } });
  for (const [href, answer, says] of [
    ['/status/confirm?token=TEST-c', state('active'), { title: 'Service status emails are on' }],
    ['/status/unsubscribe?token=TEST-c', state('unsubscribed'), { title: 'Service status emails are off' }],
    ['/status/manage?token=TEST-c', state('unsubscribed'), { title: 'Service status emails are off' }],
    ['/status/unsubscribe?token=TEST-c', no('status.subscription_link_invalid'), { title: 'This link is no longer valid' }],
    ['/status/unsubscribe?token=TEST-c', no('', 'uncertain'), { again: expect.stringContaining('may have gone through') }],
    ['/support/guest/verify#token=TEST-c', { ok: true, data: { access: 'id.key' } }, { opens: '/support/guest/request#access=id.key' }],
    ['/support/guest/verify#token=TEST-c', no('support.guest_link_expired'), { next: { to: '/findPwd?at=locked-out' } }],
  ] as const) {
    const mail = link(href, answer);
    expect(mail.leave.mock.calls).toEqual([[new URL(href, 'https://app.example').pathname]]);
    expect(mail.call).not.toHaveBeenCalled();
    expect(await mail.it!.press()).toMatchObject(says);
    expect(mail.call).toHaveBeenCalledExactlyOnceWith(expect.anything(), { token: 'TEST-c' });
  }
  for (const href of ['/status/unsubscribe', '/support/guest/verify']) expect(link(href).it!.dead).not.toBeNull();
});

// Catches: a token that stays in the address while the page for it is still on its way, and one that is lost to that page.
it('takes the token out before the page is here, and hands it on', async () => {
  for (const href of ['/freeze/confirm/#token=TEST-c', '/confirm-email?token=TEST-c']) {
    const leave = vi.fn(),
      call = vi.fn(async () => no('identity.freeze_link_invalid')),
      from = takeByMail(new URL(href, 'https://app.example'), leave);
    expect(leave.mock.calls).toEqual([[href.replace(/\/?[?#].*/, '')]]);
    await takeMailLink(from!, leave, () => ({ call }) as never)!.press();
    expect(call.mock.calls).toEqual([[expect.anything(), { token: 'TEST-c' }]]);
  }
  expect(takeByMail(new URL('https://app.example/home?token=TEST-c'), vi.fn())).toBeNull();
});
