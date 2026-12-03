/**
 * The redesign's icons (its desk's own symbols), drawn in place in the text's colour. `size` is the box it draws at, in
 * CSS pixels at the desk's 14 px root: 14 in a tab or a panel's head, 18 in the top bar.
 */
const SHAPES = {
  grid: {
    box: '0 0 16 16',
    shape: (
      <>
        <rect x="1.5" y="1.5" width="5.4" height="5.4" rx="1" />
        <rect x="9.1" y="1.5" width="5.4" height="5.4" rx="1" />
        <rect x="1.5" y="9.1" width="5.4" height="5.4" rx="1" />
        <rect x="9.1" y="9.1" width="5.4" height="5.4" rx="1" />
      </>
    ),
  },
  layout: {
    box: '0 0 16 16',
    shape: (
      <>
        <rect x="1.8" y="2.4" width="12.4" height="11.2" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <path d="M9.4 2.8v10.4" fill="none" stroke="currentColor" strokeWidth="1.3" />
      </>
    ),
  },
  list: {
    box: '0 0 16 16',
    shape: (
      <>
        <circle cx="2.4" cy="3.8" r="1.1" />
        <rect x="5.2" y="3.1" width="9.2" height="1.5" rx=".75" />
        <circle cx="2.4" cy="8" r="1.1" />
        <rect x="5.2" y="7.3" width="9.2" height="1.5" rx=".75" />
        <circle cx="2.4" cy="12.2" r="1.1" />
        <rect x="5.2" y="11.5" width="9.2" height="1.5" rx=".75" />
      </>
    ),
  },
  scan: {
    box: '0 0 16 16',
    shape: (
      <>
        <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <circle cx="8" cy="8" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.1" opacity=".75" />
        <circle cx="8" cy="8" r="1.15" />
        <path d="M8 8 12.6 3.4" fill="none" stroke="currentColor" strokeWidth="1.1" />
      </>
    ),
  },
  plus: {
    box: '0 0 16 16',
    shape: (
      <>
        <path d="M8 2.2v11.6M2.2 8h11.6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </>
    ),
  },
  market: {
    box: '0 0 16 16',
    shape: (
      <>
        <path
          d="M1.6 10.4 4.6 6l2.8 2.3L10.2 3.6l2.2 2"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M13.1 8.2v4.6M10.9 8.2v4.6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </>
    ),
  },
  bell: {
    box: '0 0 16 16',
    shape: (
      <>
        <path
          d="M8 1.7a4.2 4.2 0 0 0-4.2 4.2v2.6L2.2 11h11.6l-1.6-2.5V5.9A4.2 4.2 0 0 0 8 1.7Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <path d="M6.5 13a1.6 1.6 0 0 0 3 0" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
      </>
    ),
  },
  sparkle: {
    box: '0 0 16 16',
    shape: (
      <>
        <path d="M8 1.2 9.45 5.6 13.8 7 9.45 8.4 8 12.8 6.55 8.4 2.2 7l4.35-1.4L8 1.2Z" />
        <path d="M12.6 10.8l.55 1.65L14.8 13l-1.65.55L12.6 15.2l-.55-1.65L10.4 13l1.65-.55.55-1.65Z" />
      </>
    ),
  },
  gear: {
    box: '0 0 16 16',
    shape: (
      <>
        <circle cx="8" cy="8" r="2.4" fill="none" stroke="currentColor" strokeWidth="1.25" />
        <path
          d="M8 1.2v2.1M8 12.7v2.1M1.2 8h2.1M12.7 8h2.1M3.2 3.2l1.5 1.5M11.3 11.3l1.5 1.5M12.8 3.2l-1.5 1.5M4.7 11.3l-1.5 1.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
      </>
    ),
  },
  fullscreen: {
    box: '0 0 16 16',
    shape: (
      <>
        <path
          d="M2.2 6V2.2H6M10 2.2h3.8V6M13.8 10v3.8H10M6 13.8H2.2V10"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </>
    ),
  },
  pencil: {
    box: '0 0 16 16',
    shape: (
      <>
        <path
          d="m2.2 13.8.8-3.5 7.2-7.2 2.7 2.7-7.2 7.2-3.5.8Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <path d="m9.4 3.9 2.7 2.7" fill="none" stroke="currentColor" strokeWidth="1.25" />
      </>
    ),
  },
  kebab: {
    box: '0 0 16 16',
    shape: (
      <>
        <circle cx="8" cy="3.2" r="1.25" />
        <circle cx="8" cy="8" r="1.25" />
        <circle cx="8" cy="12.8" r="1.25" />
      </>
    ),
  },
  chevron: {
    box: '0 0 16 16',
    shape: (
      <>
        <path
          d="m4.4 6.2 3.6 3.6 3.6-3.6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </>
    ),
  },
  search: {
    box: '0 0 16 16',
    shape: (
      <>
        <circle cx="6.9" cy="6.9" r="4.4" fill="none" stroke="currentColor" strokeWidth="1.35" />
        <path d="M10.3 10.3 14 14" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
      </>
    ),
  },
  triangle: {
    box: '0 0 10 7',
    shape: (
      <>
        <path d="M5 .8 9.4 6.4H.6L5 .8Z" />
      </>
    ),
  },
  person: {
    box: '0 0 16 16',
    shape: (
      <>
        <circle cx="8" cy="5.4" r="2.7" fill="currentColor" />
        <path d="M2.5 14.2c.4-3 2.6-4.7 5.5-4.7s5.1 1.7 5.5 4.7Z" fill="currentColor" />
      </>
    ),
  },
};

export type DeskIconName = keyof typeof SHAPES;

export function DeskIcon({ name, size = 14 }: { name: DeskIconName; size?: 14 | 16 | 18 }) {
  const { box, shape } = SHAPES[name];
  return (
    <svg className={name === 'triangle' ? 'triangle' : `icon icon-${size}`} viewBox={box} aria-hidden="true">
      {shape}
    </svg>
  );
}
