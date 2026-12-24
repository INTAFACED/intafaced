export interface Pass {
  name: string;
  everyMs: number;
  maxIdleMs?: number;
  hasWork?: (result: unknown) => boolean;
  run: () => Promise<unknown>;
}

export interface RunningPasses {
  stop: () => void;
  wake: () => void;
}

export function startPasses(passes: readonly Pass[], onError: (err: unknown, name: string) => void): RunningPasses {
  const controls = passes.map((pass) => {
    const baseMs = pass.everyMs;
    const maxIdleMs = pass.hasWork ? Math.max(baseMs, pass.maxIdleMs ?? 30_000) : baseMs;
    let stopped = false;
    let running = false;
    let timer: NodeJS.Timeout | null = null;
    let currentMs = baseMs;
    let idleStreak = 0;
    let wakeQueued = false;

    const schedule = (delayMs: number) => {
      if (stopped) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(tick, delayMs);
      timer.unref();
    };

    const tick = () => {
      timer = null;
      if (stopped || running) return;
      running = true;
      wakeQueued = false;
      pass
        .run()
        .then(
          (result) => {
            const busy = !pass.hasWork || pass.hasWork(result) || wakeQueued;
            if (busy) {
              idleStreak = 0;
              currentMs = baseMs;
            } else {
              idleStreak += 1;
              currentMs = idleStreak >= 2 ? Math.min(currentMs * 2, maxIdleMs) : baseMs;
            }
          },
          (err: unknown) => {
            onError(err, pass.name);
            idleStreak = 0;
            currentMs = baseMs;
          },
        )
        .finally(() => {
          running = false;
          if (!stopped) schedule(wakeQueued ? 0 : currentMs);
        });
    };

    schedule(baseMs);
    return {
      wake() {
        if (stopped || maxIdleMs <= baseMs) return;
        idleStreak = 0;
        const wasBackedOff = currentMs > baseMs;
        currentMs = baseMs;
        if (running) {
          wakeQueued = true;
        } else if (wasBackedOff) {
          schedule(0);
        }
      },
      stop() {
        stopped = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      },
    };
  });
  return {
    stop: () => {
      for (const c of controls) c.stop();
    },
    wake: () => {
      for (const c of controls) c.wake();
    },
  };
}
