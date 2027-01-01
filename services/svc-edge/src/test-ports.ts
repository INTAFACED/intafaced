/**
 * Ports for tests that start this service as a process. None of them looks for a free one and lets it go again: until the service has it, or while nobody
 * is meant to be there, the next server of a test beside this one gets that very number, and answers.
 */

/** For `HTTP_PORT`: the system gives the service one as it begins to listen, and it says which. */
export const ANY_PORT = '0';
/** Where the service listens, by what it has written. Null: not yet. */
export function portIn(output: string): number | null {
  const port = /Server listening at http:\/\/127\.0\.0\.1:(\d+)/.exec(output)?.[1];
  return port === undefined ? null : Number(port);
}
/** Nobody is there, and nobody comes: the system hands out no number this low, and no server of a test asks for it. */
export const NOBODY = 'http://127.0.0.1:2';
