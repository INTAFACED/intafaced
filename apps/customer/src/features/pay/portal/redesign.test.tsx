import { renderToString } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';
import { Chip, PortalLoading } from './components';
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

describe('Pay redesign boundary', () => {
  it('retains status words and explanations independently of colour', () => {
    const out = renderToString(<Chip kind="payment" value="captured" />);
    expect(out).toContain('class="pp-chip pp-chip--');
    expect(out).toContain('Paid');
    expect(out).toContain('title=');
  });
  it('announces loading', () => {
    expect(renderToString(<PortalLoading label="Loading TEST payments" />)).toContain('aria-busy="true"');
  });
});
