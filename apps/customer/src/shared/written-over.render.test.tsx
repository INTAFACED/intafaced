// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useWrittenOver } from './written-over';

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

describe('useWrittenOver', () => {
  it('shows a write over the read until a new read lands, and a write after that read over it', () => {
    let write: (next: string) => void = () => {};
    const shown: string[] = [];
    function Probe({ read }: { read: { value: string } }) {
      const [value, setValue] = useWrittenOver(read, read.value);
      write = setValue;
      shown.push(value);
      return null;
    }
    const first = { value: 'read 1' };
    act(() => root.render(<Probe read={first} />));
    const fromFirst = write;
    act(() => fromFirst('written'));
    expect(shown.at(-1)).toBe('written');
    act(() => root.render(<Probe read={first} />));
    expect(shown.at(-1)).toBe('written');
    const second = { value: 'read 2' };
    act(() => root.render(<Probe read={second} />));
    expect(shown.at(-1)).toBe('read 2');
    act(() => fromFirst('late'));
    expect(shown.at(-1)).toBe('late');
    act(() => root.render(<Probe read={{ value: 'read 3' }} />));
    expect(shown.at(-1)).toBe('read 3');
  });
});
