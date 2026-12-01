// @vitest-environment happy-dom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCameraFrames } from './camera-frames';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const stops: string[] = [];
const devices = (getUserMedia: unknown) =>
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
beforeEach(() => {
  vi.useFakeTimers();
  stops.length = 0;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  // The test's stream is a plain object: the video takes it as it is.
  Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { set() {}, get: () => null, configurable: true });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function Probe({ on, frames, failures }: { on: boolean; frames: Array<HTMLVideoElement>; failures: unknown[] }) {
  const video = useRef<HTMLVideoElement>(null);
  useCameraFrames(video, on, {
    everyMs: 1,
    onFrame: async (frame) => {
      frames.push(frame);
      return frames.length >= 2;
    },
    onFailure: (error) => failures.push(error),
  });
  return <video ref={video} />;
}
const flush = () => act(async () => vi.advanceTimersByTimeAsync(20));

describe('useCameraFrames', () => {
  it('asks for the camera only while on, reads frames until done, and lets the camera go when turned off', async () => {
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: () => stops.push('track') }] }));
    devices(getUserMedia);
    const frames: HTMLVideoElement[] = [];
    const failures: unknown[] = [];
    await act(async () => root.render(<Probe on={false} frames={frames} failures={failures} />));
    expect(getUserMedia).not.toHaveBeenCalled();
    await act(async () => root.render(<Probe on frames={frames} failures={failures} />));
    await flush();
    expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: 'environment' }, audio: false });
    expect(failures).toEqual([]);
    expect(frames).toHaveLength(2);
    expect(frames[0]).toBe(host.querySelector('video'));
    await act(async () => root.render(<Probe on={false} frames={frames} failures={failures} />));
    expect(stops).toEqual(['track']);
    expect(failures).toEqual([]);
  });

  it('reports a camera the browser cannot give, and a refusal, as failures', async () => {
    const frames: HTMLVideoElement[] = [];
    const failures: unknown[] = [];
    devices(undefined);
    await act(async () => root.render(<Probe on frames={frames} failures={failures} />));
    await flush();
    const refused = new Error('NotAllowedError');
    devices(vi.fn(async () => Promise.reject(refused)));
    await act(async () => root.render(<Probe on={false} frames={frames} failures={failures} />));
    await act(async () => root.render(<Probe on frames={frames} failures={failures} />));
    await flush();
    expect(failures).toEqual(['unavailable', refused]);
    expect(frames).toEqual([]);
  });
});
