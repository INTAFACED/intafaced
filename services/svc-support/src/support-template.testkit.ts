import { dropLeftDatabases, makeTemplate } from './support-database.testkit.js';

/** Starts the migrations while Vitest is still loading, so that the files with a database find them done or nearly done instead of all waiting for the first one. A run without a database goes on: a file that needs one says so itself. */
export default function setup(): () => Promise<void> {
  const made = makeTemplate().then(
    () => true,
    () => false,
  );
  return async () => {
    if (await made) await dropLeftDatabases();
  };
}
