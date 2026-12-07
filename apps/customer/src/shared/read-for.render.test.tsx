// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useReadFor } from './read-for';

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

describe('useReadFor', () => {
  it('keeps the answer for the same key while it is read again, and hides it for a new key', async () => {
    const pending: Array<(value: string) => void> = [];
    const shown: Array<string | null> = [];
    function Probe({ who, client }: { who: string | null; client: string }) {
      const answer = useReadFor(who, client, () => new Promise<string>((resolve) => pending.push(resolve)));
      shown.push(answer ? `${answer.key}=${answer.value}` : null);
      return null;
    }
    await act(async () => root.render(<Probe who="a" client="1" />));
    expect(shown.at(-1)).toBeNull();
    await act(async () => pending.shift()!('first'));
    expect(shown.at(-1)).toBe('a=first');
    // A new client reads again; the answer for the same person stays meanwhile.
    await act(async () => root.render(<Probe who="a" client="2" />));
    expect(shown.at(-1)).toBe('a=first');
    await act(async () => pending.shift()!('second'));
    expect(shown.at(-1)).toBe('a=second');
    // Another person: nothing until their own answer.
    await act(async () => root.render(<Probe who="b" client="2" />));
    expect(shown.at(-1)).toBeNull();
    await act(async () => pending.shift()!('theirs'));
    expect(shown.at(-1)).toBe('b=theirs');
    await act(async () => root.render(<Probe who={null} client="2" />));
    expect(shown.at(-1)).toBeNull();
    expect(pending).toEqual([]);
  });
});
