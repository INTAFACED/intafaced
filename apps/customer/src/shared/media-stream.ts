import { useEffect } from 'react';

/**
 * A camera or microphone stream kept in step with the room holding it (garden/no-effect-in-product): its tracks are
 * stopped when the room replaces it (a new stream, or `null` when the room closes the camera) and when the room goes,
 * so the device's light goes off.
 */
export function useStreamRelease(stream: { getTracks(): { stop(): void }[] } | null): void {
  useEffect(() => () => stream?.getTracks().forEach((track) => track.stop()), [stream]);
}
