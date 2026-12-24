export interface Pass {
  name: string;
  everyMs: number;
  run: () => Promise<unknown>;
}

export interface RunningPasses {
  stop: () => void;
}

export function startPasses(passes: readonly Pass[], onError: (err: unknown, name: string) => void): RunningPasses {
  const timers = passes.map((pass) => {
    let running = false;
    const timer = setInterval(() => {
      if (running) return;
      running = true;
      pass
        .run()
        .catch((err: unknown) => onError(err, pass.name))
        .finally(() => {
          running = false;
        });
    }, pass.everyMs);
    timer.unref();
    return timer;
  });
  return {
    stop: () => {
      for (const timer of timers) clearInterval(timer);
    },
  };
}
