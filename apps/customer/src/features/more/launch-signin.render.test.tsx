// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = { userId: null as string | null, restoreFailed: false };

import { Launch, type LaunchTab } from './LaunchAvailability';
import { TestSessionProvider } from '../session';

const page = (tab: LaunchTab) => {
  history.replaceState(null, '', '/launch');
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(
      <TestSessionProvider value={{ ...state, retryRestore: () => undefined, api: {} }}>
        <Launch tab={tab} />
      </TestSessionProvider>,
    ),
  );
  const html = host.innerHTML;
  act(() => root.unmount());
  host.remove();
  return html;
};
const PRIVATE: [LaunchTab, string][] = [
  ['Journey', '/launch/new'],
  ['Check', '/launch/check'],
  ['Participation', '/uc/innovation/myorders'],
];

describe('signed-out /launch (J-more-catalogue-01 #6, J-more-catalogue-11)', () => {
  beforeEach(() => Object.assign(state, { userId: null, restoreFailed: false }));

  it('shows the shared sign-in panel above the public catalogue', () => {
    const html = page('Catalogue');
    expect(html).toContain('Sign in to continue');
    expect(html).toContain('Anyone can read the launches and their terms.');
    expect(html).toContain('redirect=%2Flaunch"');
  });

  it('puts the sign-in panel in place of each private section, returning to its own address', () => {
    for (const [tab, path] of PRIVATE) {
      const html = page(tab);
      expect(html, tab).toContain('Sign in to continue');
      expect(html, tab).toContain(`redirect=${encodeURIComponent(path)}"`);
    }
  });

  it('keeps Requirements open signed out: it shows no account data', () => {
    expect(page('Requirements')).not.toContain('Sign in to continue');
  });

  it('never says "signed out" when the boot refresh could not answer', () => {
    state.restoreFailed = true;
    for (const [tab] of PRIVATE) {
      const html = page(tab);
      expect(html, tab).toContain('We could not check your sign-in');
      expect(html, tab).not.toContain('Sign in to continue');
    }
    expect(page('Catalogue')).not.toContain('Sign in to continue');
  });

  it('shows a signed-in account no sign-in panel', () => {
    state.userId = 'u-1';
    for (const tab of ['Catalogue', 'Journey', 'Check', 'Participation'] as const)
      expect(page(tab), tab).not.toContain('Sign in to continue');
  });
});
