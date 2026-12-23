/** The mark, the coins and the line icons of this room. */
import { useSyncExternalStore } from 'react';

const MARK =
  'M142.9 166.4 433.4 70.5 523.4 170.4 588 301.6 382.6 251.3 238.1 206.5 369.5 231.3 448.6 198.1 143.4 166.6ZM483.4 11.6 756.7 149.2 749.6 283.5 702.5 421.9 592.9 241.2 522.3 107.3 597.7 217.7 677.1 250.2 483.6 12.1Z';
/** One pair of blades, turned four times. */
export const Mark = ({ size = 23 }: { size?: number }) => (
  <svg className="mark" role="img" aria-label="INTAFACED" width={size} height={size} viewBox="0 0 1000 1000" fill="currentColor">
    {[0, 90, 180, 270].map((turn) => (
      <path key={turn} d={MARK} transform={`rotate(${turn} 500 500)`} />
    ))}
  </svg>
);

const LINES = {
  wallet: 'M20 8V6H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h15V8ZM3 8V6l13-3v3m4 5h-5v4h5',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 5v2',
  enter: 'M20 5v10H4m6-6-6 6 6 6',
  left: 'M15 5l-7 7 7 7',
  bell: 'M4 17c2-2 2-4 2-7a6 6 0 0 1 12 0c0 3 0 5 2 7H4M10 20q2 2 4 0',
  loud: 'M4 17c2-2 2-4 2-7a6 6 0 0 1 12 0c0 3 0 5 2 7H4M10 20q2 2 4 0M5 3Q2 5 2 9M19 3q3 2 3 6',
  stack: 'm12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
  stop: 'M4 12h16M12 4v4M12 16v4',
  down: 'M6 9l6 6 6-6',
  right: 'M9 5l7 7-7 7',
  close: 'M6 6l12 12M6 18 18 6',
  check: 'M5 12l4 4L19 6',
  copy: 'M9 9h11v11H9zM15 9V4H4v11h5',
  info: 'M12 3a9 9 0 1 0 .01 0M12 11v5M12 7.5v.01',
  clock: 'M12 3a9 9 0 1 0 .01 0M12 7v5l3 2',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12M12 9a3 3 0 1 0 .01 0',
  moon: 'M20 14A8 8 0 1 1 10 4a7 7 0 0 0 10 10',
  search: 'M10.5 4a6.5 6.5 0 1 0 .01 0M15.5 15.5 21 21',
  out: 'M9 5H5v14h14v-4M13 4h7v7M20 4l-9 9',
} as const;
export type Line = keyof typeof LINES;
export const Icon = ({ of, size = 16 }: { of: Line; size?: number }) => (
  <svg
    aria-hidden="true"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d={LINES[of]} />
  </svg>
);

let coins: Readonly<Record<string, string>> | null = null;
let coming: Promise<void> | null = null;
const ears = new Set<() => void>();
function onCoins(ear: () => void): () => void {
  ears.add(ear);
  coming ??= import('./coins').then(
    ({ COINS }) => {
      coins = COINS;
      for (const each of ears) each();
    },
    () => {}, // Its letter stands there already.
  );
  return () => ears.delete(ear);
}
/** The exchange trades some coins by the thousand and calls them kPEPE. */
const pictureOf = (name: string): string | undefined => coins?.[name] ?? coins?.[name.replace(/^k(?=[A-Z]{3})/, '')];
/** Drawn for a white page, and hard to see on anything else. */
const ON_WHITE = new Set(['ADA', 'LTC', 'TIA', 'TRX', 'UNI']);

export function Coin({ name, size = 17 }: { name: string; size?: number }) {
  useSyncExternalStore(onCoins, () => coins);
  const picture = pictureOf(name);
  const style = { width: size, height: size, fontSize: size * 0.55 };
  return (
    <i className={`coin ${ON_WHITE.has(name) ? 'light' : ''}`} aria-hidden="true" style={style}>
      {picture ? <img src={picture} alt="" /> : name[0]?.toUpperCase()}
    </i>
  );
}
