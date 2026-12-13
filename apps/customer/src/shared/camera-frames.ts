import { useEffect, useRef, type RefObject } from 'react';

export function useCameraFrames(
  video: RefObject<HTMLVideoElement | null>,
  on: boolean,
  {
    everyMs,
    onFrame,
    onFailure,
  }: {
    everyMs: number;
    onFrame: (frame: HTMLVideoElement, live: () => boolean) => Promise<boolean | void>;
    onFailure: (error: 'unavailable' | unknown) => void;
  },
): void {
  const latest = useRef({ onFrame, onFailure });
  latest.current = { onFrame, onFailure };
  useEffect(() => {
    if (!on) return;
    let stream: MediaStream | null = null;
    let stopped = false;
    const live = () => !stopped;
    const fail = (error: unknown) => {
      if (!stopped) latest.current.onFailure(error);
    };
    void (async () => {
      if (typeof navigator.mediaDevices?.getUserMedia !== 'function') return fail('unavailable');
      let opened: MediaStream;
      try {
        opened = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      } catch (err) {
        return fail(err);
      }
      stream = opened;
      if (stopped || !video.current) return opened.getTracks().forEach((track) => track.stop());
      try {
        video.current.srcObject = opened;
        await video.current.play();
      } catch {
        return fail('unavailable');
      }
      while (!stopped && video.current) {
        if (await latest.current.onFrame(video.current, live)) return;
        if (stopped) return;
        await new Promise((resolve) => setTimeout(resolve, everyMs));
      }
    })();
    return () => {
      stopped = true;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [on, video, everyMs]);
}
