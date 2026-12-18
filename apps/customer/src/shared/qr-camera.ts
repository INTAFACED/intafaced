import { useEffect, useRef, type RefObject } from 'react';

interface CodeDetector {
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
