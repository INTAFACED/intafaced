// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useRef } from 'react';
import { useQrCamera, type CodeDetectorClass } from './qr-camera';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const stop = vi.fn();
beforeEach(() => {
  stop.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [{ stop }] })) },
  });
  HTMLMediaElement.prototype.play = vi.fn(async () => undefined);
  // The test stream is a plain object, which the DOM's own setter refuses.
  Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { configurable: true, get: () => null, set() {} });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const settle = (check: () => void) => act(() => vi.waitFor(check));

function detectorFinding(raw: string): CodeDetectorClass {
  return class {
    async detect() {
      return [{ rawValue: raw }];
    }
  };
}

function Probe({
  detector,
  onCode,
  onDenied,
}: {
  detector: CodeDetectorClass | null;
  onCode: (raw: string) => void;
  onDenied: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  useQrCamera(detector, video, onCode, onDenied);
  return <video ref={video} />;
}

it('reads the first code the camera sees, and releases the camera when it stops', async () => {
  const onCode = vi.fn();
  const detector = detectorFinding('0xabc');
  const onDenied = vi.fn();
  act(() => root.render(<Probe detector={detector} onCode={onCode} onDenied={onDenied} />));
  await settle(() => expect(onCode).toHaveBeenCalledWith('0xabc'));
  expect(onDenied).not.toHaveBeenCalled();
  act(() => root.render(<Probe detector={null} onCode={onCode} onDenied={() => undefined} />));
  expect(stop).toHaveBeenCalled();
});

it('says the camera was refused when the browser refuses it, and opens nothing with no detector', async () => {
  const onDenied = vi.fn();
  act(() => root.render(<Probe detector={null} onCode={() => undefined} onDenied={onDenied} />));
  expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('NotAllowedError'));
  act(() => root.render(<Probe detector={detectorFinding('x')} onCode={() => undefined} onDenied={onDenied} />));
  await settle(() => expect(onDenied).toHaveBeenCalledTimes(1));
});
