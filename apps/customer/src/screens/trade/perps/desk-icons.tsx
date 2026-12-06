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
  news: {
    box: '0 0 16 16',
    shape: (
      <>
        <path d="M2.2 6.2v3.4h2.6l5.4 3V3.2l-5.4 3H2.2Z" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
        <path d="M4.9 9.8 5.7 13h1.5" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M12.5 6a2.6 2.6 0 0 1 0 3.8" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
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
  eye: {
    box: '0 0 16 16',
    shape: (
      <>
        <path
          d="M1.4 8s2.4-4.6 6.6-4.6S14.6 8 14.6 8s-2.4 4.6-6.6 4.6S1.4 8 1.4 8Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <circle cx="8" cy="8" r="2.1" fill="none" stroke="currentColor" strokeWidth="1.25" />
      </>
    ),
  },
  'eye-off': {
    box: '0 0 16 16',
    shape: (
      <>
        <path
          d="M1.4 8s2.4-4.6 6.6-4.6S14.6 8 14.6 8s-2.4 4.6-6.6 4.6S1.4 8 1.4 8Z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        <circle cx="8" cy="8" r="2.1" fill="none" stroke="currentColor" strokeWidth="1.25" />
        <path d="m2.4 13.6 11.2-11.2" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
      </>
    ),
  },
  /** Nothing to act on (the ladder head's Flatten with no position and no order): a circle struck through. */
  'no-value': {
    box: '0 0 16 16',
    shape: (
      <>
        <circle cx="8" cy="8" r="5.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
        <path d="m2.2 13.8 11.6-11.6" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      </>
    ),
  },
  /** Flatten: two arrows closing on a level line. */
  flatten: {
    box: '0 0 16 16',
    shape: (
      <>
        <path d="M2 8h12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        <path
          d="M8 1.6v3.8M5.9 3.4 8 5.4l2.1-2M8 14.4v-3.8M5.9 12.6 8 10.6l2.1 2"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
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
  external: {
    box: '0 0 16 16',
    shape: (
      <path d="M5 11 11 5M6.2 5H11v4.8" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
    ),
  },
  filter: {
    box: '0 0 16 16',
    shape: <path d="M2 3.6h12M4.3 8h7.4M6.6 12.4h2.8" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />,
  },
  clipboard: {
    box: '0 0 24 24',
    shape: (
      <>
        <rect x="5" y="4" width="14" height="18" rx="2.4" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <path d="M9 4V2.8h6V4M9 9.5h6M9 13.5h6M9 17.5h4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </>
    ),
  },
  // The scan title's pair, as the redesign's scanner picture (S03) draws it: two filled points 7 wide and 4 tall, 4 apart.
  upDown: {
    box: '0 0 7 12',
    shape: <path d="M3.5 0 7 4H0L3.5 0ZM0 8h7l-3.5 4L0 8Z" />,
  },
  sortUp: {
    box: '0 0 16 16',
    shape: (
      <path
        d="M8 13V3.4M4.3 7.1 8 3.4l3.7 3.7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    ),
  },
  drag: {
    box: '0 0 16 16',
    shape: (
      <path
        d="M5.6 4.4h.01M10.4 4.4h.01M5.6 8h.01M10.4 8h.01M5.6 11.6h.01M10.4 11.6h.01"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    ),
  },
  close: {
    box: '0 0 16 16',
    shape: <path d="m3.4 3.4 9.2 9.2M12.6 3.4 3.4 12.6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />,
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
