// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useJournalRestore } from './journal-restore';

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

describe('useJournalRestore', () => {
  it('restores once per key, draws again when it ends, and ignores one that ends after the key moved on', async () => {
    const asked: string[] = [];
    const finish = new Map<string, () => void>();
    const journal = {
      restore: (key: string) => {
        asked.push(key);
        return new Promise<void>((resolve) => finish.set(key, resolve));
      },
    };
    let draws = 0;
    function Probe({ id, on }: { id: string; on: boolean }) {
      useJournalRestore(on ? journal : null, id);
      draws += 1;
      return null;
    }
    await act(async () => root.render(<Probe id="a" on />));
    await act(async () => root.render(<Probe id="a" on />));
    expect(asked).toEqual(['a']);
    const before = draws;
    await act(async () => finish.get('a')!());
    expect(draws).toBe(before + 1);
    await act(async () => root.render(<Probe id="b" on />));
    await act(async () => root.render(<Probe id="c" on />));
    const settled = draws;
    await act(async () => finish.get('b')!());
    expect(draws).toBe(settled);
    await act(async () => root.render(<Probe id="d" on={false} />));
    expect(asked).toEqual(['a', 'b', 'c']);
  });
});
