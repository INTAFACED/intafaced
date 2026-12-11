import { describe, expect, it, vi } from 'vitest';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { readNotice } from './notices-api';
import type { ApiClient } from '../../shared/api';


describe('public notice feed', () => {




  it('reads a notice the service says does not exist as not published, and any other refusal as a failed read', async () => {
    const api = (code: string) => {
      const refuse = async () => ({ ok: false, reason: 'error', message: 'x', code });
      return { query: refuse, call: refuse } as unknown as ApiClient;
    };
    const id = '11111111-1111-4111-8111-111111111111';
    expect(await readNotice(api('notify.notice_not_found'), id)).toEqual({ ok: true, data: null });
    expect(await readNotice(api('notify.unavailable'), id)).toMatchObject({ ok: false });
  });
});

