// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useStreamRelease } from './media-stream';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
let mounted = false;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  mounted = true;
});
afterEach(() => {
  if (mounted) act(() => root.unmount());
  host.remove();
});
function unmount() {
  act(() => root.unmount());
  mounted = false;
}

function fakeStream() {
  const stop = vi.fn();
  return { stream: { getTracks: () => [{ stop }, { stop }] }, stop };
}

it('stops every track of a stream when it is replaced or closed, and of the last one when the room goes', () => {
  function Probe({ stream }: { stream: ReturnType<typeof fakeStream>['stream'] | null }) {
    useStreamRelease(stream);
    return null;
  }
  const one = fakeStream();
  const two = fakeStream();
  act(() => root.render(<Probe stream={one.stream} />));
  act(() => root.render(<Probe stream={one.stream} />));
  expect(one.stop).not.toHaveBeenCalled();
  act(() => root.render(<Probe stream={two.stream} />));
  expect(one.stop).toHaveBeenCalledTimes(2);
  act(() => root.render(<Probe stream={null} />));
  expect(two.stop).toHaveBeenCalledTimes(2);
  const three = fakeStream();
  act(() => root.render(<Probe stream={three.stream} />));
  unmount();
  expect(three.stop).toHaveBeenCalledTimes(2);
});
