import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { type BusinessPayApi } from '../../pay-api';
import { LinksView } from './Links';
import { linkRowSchema } from './schemas';

// TEST data only: no real merchant, link or token.
const userId = '11111111-1111-4111-8111-111111111111';
const merchantId = '22222222-2222-4222-8222-222222222222';
const linkId = '33333333-3333-4333-8333-333333333333';
const row = {
  id: linkId,
  prefix: 'TEST-prefix',
  label: 'TEST older link',
  amount: null,
  currency: null,
  active: true,
  expiresAt: '2099-10-16T00:00:00Z',
  maxUses: null,
  uses: 0,
  createdAt: '2026-01-16T00:00:00Z',
  // As svc-pay answers for a link minted before its checkout credential was stored.
  token: null,
  checkoutUrl: null,
};

describe('the check button for a held deactivate', () => {
  // The held attempt is `pending` while this tab's own request is in flight and `uncertain` once its answer is lost.
  const render = (held: 'pending' | 'uncertain' | null) => {
    const pay = {
      access: () => null,
      authority: { userId, merchantId, scopes: ['pay:read', 'pay:write'] },
      guard: { status: () => held },
    } as unknown as BusinessPayApi;
    return renderToString(
      <LinksView
        resource={{ status: 'ready', data: [linkRowSchema.parse(row)] }}
        retry={() => {}}
        loadedAt="2026-10-16T00:00:00Z"
        limit={200}
        more={() => {}}
        pay={pay}
        merchantId={merchantId}
        linkId={linkId}
      />,
    );
  };
  it('does not show it while the request is still in flight in this tab, and still blocks a second deactivate', () => {
    const out = render('pending');
    expect(out).not.toContain('Check this link');
    expect(out).not.toContain('may or may not be off yet');
    expect(out).toMatch(/<button[^>]*disabled[^>]*>Deactivate/);
  });
});
