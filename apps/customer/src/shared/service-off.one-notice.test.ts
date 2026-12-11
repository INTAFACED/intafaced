import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import * as kit from '@intafaced/ui/lit/templates';

vi.mock('@intafaced/ui/lit/templates', async (original) => {
  const real = await original<typeof import('@intafaced/ui/lit/templates')>();
  return { ...real, ServiceOffNotice: vi.fn(real.ServiceOffNotice) };
});
vi.mock('./preferences', async (original) => {
  const real = await original<typeof import('./preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { ServiceOffNotice } from './service-off';



describe("the one service-off notice is the kit's (HM-shell-03)", () => {
  it('packages/ui declares and exports ServiceOffNotice from its templates', () => {
    expect(kit.ServiceOffNotice, 'the templates entry does not export ServiceOffNotice').toBeTypeOf('function');
    const html = renderToString(createElement(kit.ServiceOffNotice, { code: 'vendor.push', sentence: 'TEST sentence.' }));
    expect(html).toContain('data-not-connected="vendor.push"');
  });

  it("the customer's shared notice draws the kit's", () => {
    vi.mocked(kit.ServiceOffNotice).mockClear();
    const html = renderToString(createElement(ServiceOffNotice, { code: 'vendor.push', action: 'Registering this device' }));
    expect(vi.mocked(kit.ServiceOffNotice)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(kit.ServiceOffNotice).mock.calls[0]![0]).toMatchObject({ code: 'vendor.push' });
    expect(html).toContain('data-not-connected="vendor.push"');
  });

});
