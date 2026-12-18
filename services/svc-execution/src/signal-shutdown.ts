export type SignalShutdownSteps = {
  stop: () => Promise<void>;
  close: () => Promise<void>;
  exit: (code: number) => void;
};

export async function finishSignalShutdown(steps: SignalShutdownSteps): Promise<void> {
  let failed = false;
  try {
    await steps.stop();
  } catch {
    failed = true;
  }
  try {
    await steps.close();
  } catch {
    failed = true;
  }
  steps.exit(failed ? 1 : 0);
}
