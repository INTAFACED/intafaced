import { renderToString } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';
import { Chip, PortalLoading } from './components';
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { Arrives } from './ExtensionTools';

describe('Pay redesign boundary', () => {
  it('retains status words and explanations independently of colour', () => {
    const out = renderToString(<Chip kind="payment" value="captured" />);
    expect(out).toContain('class="pp-chip pp-chip--');
    expect(out).toContain('Paid');
    expect(out).toContain('title=');
  });
  it('announces loading and keeps unbuilt backend copy honest', () => {
    expect(renderToString(<PortalLoading label="Loading TEST payments" />)).toContain('aria-busy="true"');
    const out = renderToString(<Arrives reason="TEST reason shown first">TEST dependency is unavailable</Arrives>);
    expect(out).toContain('TEST reason shown first');
    expect(out).not.toContain('0.00');
  });
});
