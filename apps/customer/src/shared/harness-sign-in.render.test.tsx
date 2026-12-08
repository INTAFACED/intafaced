// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HARNESS_USER_ID, useHarnessSignIn, type HarnessSession } from './harness-sign-in';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('useHarnessSignIn', () => {
  it('commits the labelled fake session once, and the page then draws signed in', () => {
    const commits: HarnessSession[] = [];
    function Page() {
      const [session, setSession] = useState<HarnessSession | null>(null);
      useHarnessSignIn((next) => {
        commits.push(next);
        setSession(next);
      });
      return <p>{session ? `in as ${session.userId}` : 'out'}</p>;
    }
    act(() => root.render(<Page />));
    act(() => root.render(<Page />));
    expect(commits).toHaveLength(1);
    expect(commits[0]).toMatchObject({ accessToken: 'harness-token', userId: HARNESS_USER_ID });
    expect(Date.parse(commits[0]!.expiresAt)).toBeGreaterThan(Date.now());
    expect(host.textContent).toBe(`in as ${HARNESS_USER_ID}`);
  });

  it('commits nothing on a page asked to stay signed out', () => {
    const commits: HarnessSession[] = [];
    function Page() {
      useHarnessSignIn((next) => commits.push(next), true);
      return null;
    }
    act(() => root.render(<Page />));
    expect(commits).toEqual([]);
  });
});
