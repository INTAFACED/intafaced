import file from '@intafaced/ui/lit/fonts/desk-inter.woff2';

const DESK_FACE = 'Inter Desk';
const LATEST_MS = 3_000;

function start(): Promise<unknown> {
  if (typeof FontFace === 'undefined' || !document.fonts) return Promise.resolve();
  const face = new FontFace(DESK_FACE, `url(${file})`, { weight: '100 900', display: 'block' });
  document.fonts.add(face);
  const late = new Promise((done) => setTimeout(done, LATEST_MS));
  return Promise.race([face.load().catch(() => undefined), late]);
}

let started: Promise<unknown> | null = null;

export const deskFace = (): Promise<unknown> => (started ??= start());
