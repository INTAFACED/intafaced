// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useBlobUrlLifetime } from './object-url';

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
  vi.restoreAllMocks();
});

describe('useBlobUrlLifetime', () => {
  it('revokes a blob URL when it is replaced and when the room goes, and leaves other URLs alone', () => {
    const revoked: string[] = [];
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void revoked.push(url));
    function Probe({ url }: { url: string | null }) {
      useBlobUrlLifetime(url);
      return null;
    }
    act(() => root.render(<Probe url="blob:one" />));
    act(() => root.render(<Probe url="blob:one" />));
    expect(revoked).toEqual([]);
    act(() => root.render(<Probe url="blob:two" />));
    expect(revoked).toEqual(['blob:one']);
    act(() => root.render(<Probe url="data:image/png;base64,AA" />));
    act(() => root.render(<Probe url={null} />));
    expect(revoked).toEqual(['blob:one', 'blob:two']);
    act(() => root.render(<Probe url="blob:three" />));
    act(() => root.render(<></>));
    expect(revoked).toEqual(['blob:one', 'blob:two', 'blob:three']);
  });
});
