// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestSessionProvider } from '../features/session';
import NotFound from './NotFound';
import { SessionNotice } from './SessionNotice';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('V2 Bioluminescent Solid state cards for NotFound and SessionNotice (project-state decision PR #4930, project-state decision PR #4936)', () => {
  // Catches: NotFound or SessionNotice regressing back to legacy .tb-note shells instead of V2 APP StateCard and Notice primitives.
  it('renders NotFound and SessionNotice on @intafaced/ui/app (project-state decision PR #4930, project-state decision PR #4936)', async () => {
    act(() => root.render(<NotFound path="/missing" />));
    expect(host.querySelector('[data-system="app"] .app-panel .app-statecard')).not.toBeNull();

    await act(async () =>
      root.render(
        <TestSessionProvider value={{ userId: null, session: null, notice: 'idle' }}>
          <SessionNotice />
        </TestSessionProvider>,
      ),
    );
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(host.querySelector('[data-system="app"] .app-notice')).not.toBeNull();
    expect(host.querySelector('.tb-note')).toBeNull();
  });
});
