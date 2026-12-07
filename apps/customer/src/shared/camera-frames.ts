import { useEffect, useRef, type RefObject } from 'react';

/**
 * The device's camera, shown in the `<video>` behind `video` and read frame by frame while `on`
 * (garden/no-effect-in-product): a code scanner. When `on` turns true the camera is asked for (facing away from the
 * person, no sound) and played; then `onFrame` gets the video every `everyMs` until it answers `true` (done), `on` turns
 * false or the room goes, and the camera is let go then. `onFrame` gets `live()` to check after its own awaits. A camera
 * this browser cannot give, or a video that will not play, is `onFailure('unavailable')`; a camera the browser refused
 * is `onFailure(error)`. Nothing is reported once it has stopped. The latest callbacks run. Knows no screen.
 */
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
      // Stopped while the browser was still asking: release the camera it just gave.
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
