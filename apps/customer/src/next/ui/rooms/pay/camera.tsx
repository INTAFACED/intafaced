/** Reads a code with the camera, here on this device: no picture leaves it. */
import { useEffect, useRef, useState, type JSX } from 'react';

export function Camera({ read }: { read: (value: string) => void }): JSX.Element {
  const video = useRef<HTMLVideoElement>(null),
    [state, say] = useState<'opens' | 'looks' | 'none'>('opens');
  useEffect(() => {
    let closed = false,
      stream: MediaStream | undefined,
      timer: ReturnType<typeof setTimeout>;
    const stop = (): void => {
      closed = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
    const start = async (): Promise<void> => {
      const v = video.current;
      if (!v) return;
      const scanner = await import('jsqr');
      if (closed) return;
      const mine = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      stream = mine;
      if (closed) return stop();
      v.srcObject = mine;
      await v.play();
      say('looks');
      const canvas = document.createElement('canvas'),
        ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('No canvas');
      const frame = (): void => {
        if (closed) return;
        if (v.readyState >= 2 && v.videoWidth > 0) {
          const ratio = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight)),
            width = (canvas.width = Math.round(v.videoWidth * ratio)),
            height = (canvas.height = Math.round(v.videoHeight * ratio));
          ctx.drawImage(v, 0, 0, width, height);
          const code = scanner.default(ctx.getImageData(0, 0, width, height).data, width, height);
          if (code?.data) {
            stop();
            navigator.vibrate?.(12);
            read(code.data);
            return;
          }
        }
        timer = setTimeout(frame, 160);
      };
      frame();
    };
    void start().catch(() => {
      if (!closed) say('none');
      stop();
    });
    return stop;
  }, [read]);
  return (
    <div className="py-camera">
      <video ref={video} muted playsInline hidden={state !== 'looks'} aria-label="What the camera sees" />
      {state === 'looks' ? <i aria-hidden /> : null}
      <p className="rk-note">
        {state === 'none'
          ? 'The camera didn’t open. Allow it in your browser, or paste the link into the line.'
          : state === 'opens'
            ? 'Opening the camera'
            : 'Hold a code in front of it'}
      </p>
    </div>
  );
}
