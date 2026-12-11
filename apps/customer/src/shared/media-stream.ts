import { useEffect } from 'react';

export function useStreamRelease(stream: { getTracks(): { stop(): void }[] } | null): void {
  useEffect(() => () => stream?.getTracks().forEach((track) => track.stop()), [stream]);
}
