import { useEffect, useRef, useState } from 'react';
export function Camera({ read }: { read: (value: string) => void }) {
  const video = useRef<HTMLVideoElement>(null),
    [error, fail] = useState(false);
  useEffect(() => {
    let closed = false,
      stream: MediaStream | undefined,
      timer: ReturnType<typeof setTimeout>;
    function stop() {
      closed = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    }
    async function start() {
      const v = video.current;
      if (!v) return;
      const scanner = await import('jsqr');
      if (closed) return;
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (closed) {
        stop();
        return;
      }
      v.srcObject = stream;
      await v.play();
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Camera unavailable');
      function frame() {
        if (closed || !v || !ctx) return;
        if (v.readyState >= 2 && v.videoWidth > 0) {
          const ratio = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight));
          const width = (canvas.width = Math.round(v.videoWidth * ratio)),
            height = (canvas.height = Math.round(v.videoHeight * ratio));
          ctx.drawImage(v, 0, 0, width, height);
          const code = scanner.default(ctx.getImageData(0, 0, width, height).data, width, height);
          if (code?.data) {
            stop();
            read(code.data);
            return;
          }
        }
        timer = setTimeout(frame, 160);
      }
      frame();
    }
    void start().catch(() => {
      if (!closed) fail(true);
      stop();
    });
    return stop;
  }, [read]);
  return error ? (
    <p>Camera unavailable. Paste the code below.</p>
  ) : (
    <video ref={video} muted playsInline aria-label="Point at the shop code" />
  );
}
