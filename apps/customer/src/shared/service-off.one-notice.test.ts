import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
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

const here = dirname(fileURLToPath(import.meta.url));

function filesNaming(word: string, dir: string): string[] {
  const named = new RegExp(`\\b${word}\\b`);
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => named.test(readFileSync(file, 'utf8')));
}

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

  it('no customer source writes the notice markup itself: data-not-connected comes only from the kit', () => {
    const ownMarkup = filesNaming('data-not-connected', join(here, '..')).filter((file) =>
      /data-not-connected=/.test(readFileSync(file, 'utf8')),
    );
    expect(ownMarkup).toEqual([]);
  });
});
