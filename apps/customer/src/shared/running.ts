import { useEffect } from 'react';

export type Startable = { start(): unknown; stop(): void };

export function useRunning(service: Startable): void {
  useEffect(() => {
    void service.start();
    return () => service.stop();
  }, [service]);
}
