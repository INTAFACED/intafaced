/**
 * The device camera reading a QR code, kept in step with a room so the room writes no effect of its own
 * (garden/no-effect-in-product). While `detector` is set, the camera is opened into the `video` element and read every
 * 300 ms; the first code found goes to `onCode` and reading stops. A camera the browser refuses goes to `onDenied`.
 * Setting `detector` to `null` (or leaving the room) stops reading and releases the camera, even one the browser is still
 * being asked for. The latest callbacks run.
 */
import { useEffect, useRef, type RefObject } from 'react';

export interface CodeDetector {
  detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>>;
}
export type CodeDetectorClass = new (options: { formats: string[] }) => CodeDetector;

export function useQrCamera(
  detector: CodeDetectorClass | null,
  video: RefObject<HTMLVideoElement | null>,
  onCode: (raw: string) => void,
  onDenied: () => void,
): void {
  const latest = useRef({ onCode, onDenied });
  latest.current = { onCode, onDenied };
  useEffect(() => {
    if (!detector) return;
    let stream: MediaStream | null = null;
    let stopped = false;
    const reader = new detector({ formats: ['qr_code'] });
    void (async () => {
      try {
        const opened = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        stream = opened;
        // Stopped while the browser was still asking: release the camera it just gave.
        if (stopped || !video.current) return opened.getTracks().forEach((track) => track.stop());
        video.current.srcObject = stream;
        await video.current.play();
        while (!stopped && video.current) {
          const [first] = await reader.detect(video.current);
          if (first?.rawValue) {
            latest.current.onCode(first.rawValue);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
      } catch {
        if (!stopped) latest.current.onDenied();
      }
    })();
    return () => {
      stopped = true;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [detector, video]);
}
