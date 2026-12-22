const LATEST_MS = 3_000;

const start = (): Promise<unknown> =>
  Promise.race([
    Promise.resolve(document.fonts?.load("1em 'Inter Desk'")).catch(() => undefined),
    new Promise((done) => setTimeout(done, LATEST_MS)),
  ]);

let started: Promise<unknown> | null = null;

export const deskFace = (): Promise<unknown> => (started ??= start());
