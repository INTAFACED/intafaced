import { useEffect } from 'react';

/** Something that runs in the background once started (timers, a channel, a refresh), until it is stopped. */
export type Startable = { start(): unknown; stop(): void };

/**
 * A background service kept running while the room that owns it is on screen (garden/no-effect-in-product): `start()` when
 * the room mounts or `service` is replaced, `stop()` when it goes. A service started twice (React StrictMode mounts twice)
 * must be idempotent.
 */
export function useRunning(service: Startable): void {
  useEffect(() => {
    void service.start();
    return () => service.stop();
  }, [service]);
}
