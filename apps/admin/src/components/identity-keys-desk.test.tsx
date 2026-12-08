import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IdentityKeysDeskView } from './identity-keys-desk';
import type { KeysDeskView } from '@/lib/identity-ops/keys-browser';

const ok = (over: Partial<{ activeKeyId: string; previousKeyIds: string[]; availableKeyIds: string[] }> = {}): KeysDeskView => ({
  asOf: '2026-10-20T10:00:00.000Z',
  state: {
    kind: 'ok',
    data: { activeKeyId: 'legacy', previousKeyIds: [], activatedAt: null, availableKeyIds: ['legacy', 'k2'], ...over },
  },
});
const render = (view: KeysDeskView | null) =>
  renderToStaticMarkup(<IdentityKeysDeskView view={view} loading={false} userId="u1" onRefresh={() => undefined} />);

describe('identity keys desk', () => {
  it('says why rotation is off when the host has no other key, and why removal is off with no previous key', () => {
    const html = render(ok({ availableKeyIds: ['legacy'] }));
    expect(html).toContain('nothing to rotate to');
    expect(html).toContain('disabled');
  });

  it('a failed read says why and offers no form; no read at all shows no state', () => {
    const failed = render({
      asOf: '2026-10-20T10:00:00.000Z',
      state: { kind: 'failed', message: 'svc-identity did not answer.', code: null, notBuilt: false, forbidden: false },
    });
    expect(failed).toContain('svc-identity did not answer.');
    expect(failed).not.toContain('request-form');
    expect(render(null)).toContain('could not be read');
  });
});
