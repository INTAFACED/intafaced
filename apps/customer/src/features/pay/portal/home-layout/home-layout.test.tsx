import { renderToString } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';
import { groups } from './groups';
import { activeGroup, LayoutNavigation } from './Navigation';
import { ExactMoneyContext, MoneyDisplay, portalAmount } from '../presentation';
vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
describe('permanent Home-style portal', () => {
  it('renders only the active secondary row, and hides platform-only pages outside a platform', () => {
    for (const group of groups)
      for (const [path] of group.items) {
        expect(activeGroup(path)).toBe(group);
        const out = renderToString(<LayoutNavigation here={path} />);
        for (const [href, , options] of group.items) {
          if (options?.when) expect(out, href).not.toContain(`href="${href}"`);
          else expect(out, href).toContain(`href="${href}"`);
        }
        expect(out).not.toContain('layout=');
        expect(out).not.toContain('<details');
      }
  });
});
describe('asset display precision', () => {
  it.each(['USD', 'USDT'])('formats %s through bigint with carry and no Number round trip', (asset) => {
    expect(portalAmount('9007199254740993.123456789123456789', asset)).toBe('9,007,199,254,740,993.12');
    expect(portalAmount('999.999', asset)).toBe('1,000.00');
    expect(portalAmount('0', asset)).toBe('0.00');
    // One formatter (ui/format.ts): a non-zero amount below one cent keeps its digits, it is never shown as zero.
    expect(portalAmount('0.000000000000000001', asset)).toBe('0.000000000000000001');
  });
  it('offers exact precision only in detail/statement context', () => {
    const money = <MoneyDisplay value="1.123456789" asset="USDT" />;
    expect(renderToString(money)).not.toContain('Show exact');
    const out = renderToString(<ExactMoneyContext.Provider value>{money}</ExactMoneyContext.Provider>);
    expect(out).toContain('Show exact');
    expect(out).toContain('1.12');
    expect(out).not.toContain('1.123456789');
  });
});
