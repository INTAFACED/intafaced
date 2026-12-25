// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
import type { ApiResult } from '../../../shared/api';
import { takeMailAddress } from '../mail-address';
import { guestLetter } from './guest-letter';

const ACCESS = 'TEST-guest-id.TEST-guest-key';
const open = (hash: string, answer: (input: Record<string, unknown>) => ApiResult<unknown>) => {
  const leave = vi.fn(),
    call = vi.fn(async (_: unknown, input: Record<string, unknown>) => answer(input));
  const at = { origin: 'https://app.example', pathname: '/support/guest/request', search: '', hash };
  const address = takeMailAddress(at, leave);
  if (!address || !('access' in address)) throw new Error('Expected a guest letter');
  return { it: guestLetter(address, () => ({ call }) as never), leave, call };
};
const gone = (): ApiResult<unknown> => ({
  ok: false,
  reason: 'error',
  status: 404,
  code: 'NOT_FOUND',
  message: 'support.guest_link_invalid',
});
beforeEach(() => sessionStorage.clear());

// Catches: the key of a letter that stays in the browser's history, and a reload that then finds no letter.
it('takes the key out of the address and still opens the letter after a reload', async () => {
  const first = open(`#access=${ACCESS}`, gone);
  expect(first.leave).toHaveBeenCalledExactlyOnceWith('/support/guest/request');
  expect(first.it.link).toBe(`https://app.example/support/guest/request#access=${ACCESS}`);
  const again = open('', gone);
  await again.it.read();
  expect(again.call).toHaveBeenCalledWith(expect.anything(), { access: ACCESS, limit: 200 });
});

// Catches: an empty letter, or "try again" for ever, where the link opens nothing any more.
it('says that a link is over, and asks nothing without one', async () => {
  expect(await open(`#access=${ACCESS}`, gone).it.read()).toMatchObject({ gone: { next: { to: '/findPwd?at=locked-out' } } });
  sessionStorage.clear();
  const none = open('', gone);
  expect(await none.it.read()).toHaveProperty('gone');
  expect(none.call).not.toHaveBeenCalled();
});

// Catches: one answer that arrives twice because the line broke after it was sent.
it('sends the same words under the same name until they arrived', async () => {
  let up = false;
  const { it: mine, call } = open(`#access=${ACCESS}`, () =>
    up ? { ok: true, data: {} } : { ok: false, reason: 'uncertain', message: 'no answer' },
  );
  expect(await mine.answer(' I still can’t get in ')).toMatchObject({ result: 'unanswered' });
  up = true;
  expect(await mine.answer('I still can’t get in')).toMatchObject({ result: 'done' });
  await mine.answer('I still can’t get in');
  const names = call.mock.calls.map(([, input]) => input.clientRequestId);
  expect(names[1]).toBe(names[0]);
  expect(names[2]).not.toBe(names[0]);
});
