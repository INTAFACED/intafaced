// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDeviceStored } from './device-stored';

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
  vi.useRealTimers();
  localStorage.clear();
});

describe('useDeviceStored', () => {
  it('reads per key, writes back after every change, and reports a refused write', () => {
    localStorage.setItem('k:a', '["x"]');
    let set: ((update: string[] | ((current: string[]) => string[])) => void) | undefined;
    const shown: string[][] = [];
    const failures: string[] = [];
    function Probe({ id }: { id: string }) {
      const [value, setValue] = useDeviceStored<string[]>(
        `k:${id}`,
        () => JSON.parse(localStorage.getItem(`k:${id}`) ?? '[]') as string[],
        () => failures.push(id),
      );
      set = setValue;
      shown.push(value);
      return null;
    }
    act(() => root.render(<Probe id="a" />));
    act(() => set!((current) => [...current, 'y']));
    expect(localStorage.getItem('k:a')).toBe('["x","y"]');
    act(() => root.render(<Probe id="b" />));
    expect(shown.at(-1)).toEqual([]);
    expect(localStorage.getItem('k:b')).toBe('[]');
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    act(() => set!(['z']));
    write.mockRestore();
    expect(failures).toEqual(['b']);
    expect(shown.at(-1)).toEqual(['z']);
  });
});
