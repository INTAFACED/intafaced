// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useKeptDraft } from './use-kept-draft';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  sessionStorage.clear();
});

describe('useKeptDraft', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  it('writes the draft, waits while paused, and clears it once nothing is left to keep', () => {
    function Probe({ note, paused }: { note: string | null; paused: boolean }) {
      useKeptDraft({ enquiryId: id, userId: 'founder', revision: 3, fields: note === null ? null : { note } }, paused, {
        record: null,
        base: null,
      });
      return null;
    }
    act(() => root.render(<Probe note="hello" paused={false} />));
    const stored = () => Object.keys(sessionStorage).filter((key) => sessionStorage.getItem(key)?.includes(id));
    expect(stored().length).toBeGreaterThan(0);
    act(() => root.render(<Probe note={null} paused />));
    expect(stored().length).toBeGreaterThan(0);
    act(() => root.render(<Probe note={null} paused={false} />));
    expect(stored()).toEqual([]);
  });
});
