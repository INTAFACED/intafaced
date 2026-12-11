const DRAIN_STILL_RUNNING = 'indexer drain timed out on shutdown — leaving the database open';
const APP_CLOSE_FAILED = 'indexer shutdown: app.close failed';
const DB_CLOSE_FAILED = 'indexer shutdown: db.close failed';

export async function shutdownIndexer(deps: {
  stopAndDrain: () => Promise<void>;
  closeApp: () => Promise<void>;
  closeDb: () => Promise<void>;
  logError: (err: unknown, message: string) => void;
  exit: (code: number) => void;
}): Promise<void> {
  let drained = false;
  let failed = false;
  try {
    try {
      await deps.stopAndDrain();
      drained = true;
    } catch (err) {
      failed = true;
      logFailure(deps, err, DRAIN_STILL_RUNNING);
    }

    try {
      await deps.closeApp();
    } catch (err) {
      failed = true;
      logFailure(deps, err, APP_CLOSE_FAILED);
    }

    if (drained) {
      try {
        await deps.closeDb();
      } catch (err) {
        failed = true;
        logFailure(deps, err, DB_CLOSE_FAILED);
      }
    }
  } finally {
    deps.exit(failed ? 1 : 0);
  }
}

function logFailure(deps: { logError: (err: unknown, message: string) => void }, err: unknown, message: string): void {
  try {
    deps.logError(err, message);
  } catch {
  }
}
