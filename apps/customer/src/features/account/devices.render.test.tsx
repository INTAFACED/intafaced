// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const USER = '12345678-1234-4234-8234-123456789abc';
const now = Date.now();
const ago = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
const session = (n: number, lastUsedAt: string, isCurrent = false) => ({
  id: `${n}${n}${n}${n}${n}${n}${n}${n}-1111-4111-8111-111111111111`,
  familyId: `${n}${n}${n}${n}${n}${n}${n}${n}-2222-4222-8222-222222222222`,
  createdAt: ago(100),
  lastUsedAt,
  device: null,
  userAgent: null,
  ip: null,
  country: null,
  isCurrent,
  revoked: false as const,
});
const api = {
  call: () =>
    Promise.resolve({
      ok: true,
      data: { userId: USER, sessions: [session(1, ago(0), true), session(2, ago(30)), session(3, ago(48))], nextCursor: null },
    }),
};
vi.mock('../session/session', () => ({ useSession: () => ({ userId: USER, api }) }));

import { Devices } from './Devices';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
async function settleUntil(done: () => boolean) {
  for (let turn = 0; turn < 50 && !done(); turn += 1) await act(async () => {});
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

const sharedCss = readFileSync(join(process.cwd(), '../../packages/ui/src/app/components/parts-shared.css'), 'utf8');
const accountCss = readFileSync(join(process.cwd(), '../../packages/ui/src/app/components/parts-account.css'), 'utf8');
const ruleBody = (text: string, selector: string) =>
  new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(text)?.[1] ?? '';

describe('Your devices', () => {
  it('#13679: "Show more" lines its words up with the section text, its press area unchanged', async () => {
    root = createRoot(host);
    act(() => root!.render(<Devices />));
    await settleUntil(() => !!host.querySelector('button[aria-expanded]'));
    const more = host.querySelector<HTMLButtonElement>('button[aria-expanded]');
    expect(more?.textContent).toBe('Show more (2 idle for over a day)');
    expect(more?.className).toContain('app-key--quiet');
    expect(more?.parentElement?.tagName).toBe('SECTION');
    expect(ruleBody(sharedCss, '.app-key--quiet')).toContain('padding: 0 var(--app-sp-3);');
    expect(ruleBody(accountCss, '.app-safe section > .app-key--quiet').trim()).toBe('margin-inline-start: calc(var(--app-sp-3) * -1);');
  });
});
