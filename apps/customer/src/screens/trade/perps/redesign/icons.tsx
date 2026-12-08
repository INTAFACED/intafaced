/** The redesign's own marks (its `i-*` symbols), drawn in place. */
const PATHS = {
  search: (
    <>
      <circle cx="6.9" cy="6.9" r="4.4" fill="none" stroke="currentColor" strokeWidth="1.35" />
      <path d="M10.3 10.3 14 14" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </>
  ),
  drawing: (
    <>
      <path d="m2 14 1-3.8 7.6-7.6 2.8 2.8L5.8 13 2 14Z" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="m9.6 3.6 2.8 2.8" fill="none" stroke="currentColor" strokeWidth="1.2" />
    </>
  ),
  indicators: (
    <path
      d="M2.4 2.4v11.2h11.2M5 10.2l2.4-3.4 2.4 1.8 3.4-4.8"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  compare: (
    <path
      d="M2 5.4h9.4M8.8 2.8l2.6 2.6-2.6 2.6M14 10.6H4.6M7.2 8l-2.6 2.6L7.2 13.2"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  book: (
    <>
      <rect x="2.3" y="2.8" width="11.4" height="10.4" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.25" />
      <path d="M9.8 2.8v10.4" fill="none" stroke="currentColor" strokeWidth="1.25" />
    </>
  ),
  gear: (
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
  info: (
    <>
      <circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.25" />
      <path d="M8 7.2v4M8 4.8v.4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </>
  ),
  interval: (
    <path
      d="m5 6.1 3-3 3 3M11 9.9l-3 3-3-3"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  star: (
    <path
      d="m8 2 1.8 3.8 4.1.5-3 2.9.8 4.1L8 11.3l-3.7 2 .8-4.1-3-2.9 4.1-.5z"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.25"
      strokeLinejoin="round"
    />
  ),
  expand: (
    <path
      d="M2.4 6V2.4H6M10 2.4h3.6V6M13.6 10v3.6H10M6 13.6H2.4V10"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  lock: (
    <>
      <rect x="3" y="7" width="10" height="7" rx="1.8" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M5.2 7V5.1a2.8 2.8 0 0 1 5.6 0V7" fill="none" stroke="currentColor" strokeWidth="1.3" />
    </>
  ),
} as const;

export function RdIcon({ name, size = 16 }: { name: keyof typeof PATHS; size?: 12 | 14 | 16 }) {
  return (
    <svg className={`icon icon-${size}`} viewBox="0 0 16 16" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

/** The change's triangle; it points down with the price. */
export function RdTriangle() {
  return (
    <svg className="triangle" viewBox="0 0 10 7" width="8" height="6" aria-hidden="true">
      <path d="M5 .8 9.4 6.4H.6L5 .8Z" />
    </svg>
  );
}

/** The line marks of the redesign's chart menus, 16 units square. */
const MARKS = {
  plus: ['M8 2.6v10.8M2.6 8h10.8'],
  folder: ['M1.8 3.4h4.4l1.4 1.7h6.6v7.5H1.8V3.4Z'],
  share: ['M8 10V2.4M5.2 5 8 2.2 10.8 5M3 8.6v4.8h10V8.6'],
  remove: ['m4 4 8 8M12 4l-8 8'],
  chevron: ['m6.3 4.6 3.4 3.4-3.4 3.4'],
  lines: ['m3.4 12.2 8.4-8.4', 'M3.1 11.8a.7.7 0 1 0 0 1.4.7.7 0 0 0 0-1.4'],
  shapes: ['M3.2 3.4h9.6a1 1 0 0 1 1 1v7.2a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1V4.4a1 1 0 0 1 1-1Z'],
  advanced: ['M2 4h12M2 7.4h3.8M9.4 7.4H14M2 10.8h5.4M10.6 10.8H14M2 14.2h12', 'M6.2 5.6 8.2 8.2 6 11'],
  annotations: ['M2.2 3.6h11.6v8H8l-3.2 2.4v-2.4H2.2v-8Z'],
  continuous: ['m2.2 13.8.8-3.3 7-7 2.5 2.5-7 7-3.3.8Z', 'm9.2 4.1 2.5 2.5'],
  snap: ['M3.2 2.6v5.2a4.8 4.8 0 0 0 9.6 0V2.6', 'M3.2 6h2.8M10 6h2.8'],
} as const;

export function RdMark({ name, size = 15, className }: { name: keyof typeof MARKS; size?: number; className?: string }) {
  return (
    <span className={className ? `lo-ico ${className}` : 'lo-ico'} aria-hidden="true">
      <svg
        viewBox="0 0 16 16"
        width={size}
        height={size}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {MARKS[name].map((d) => (
          <path key={d} d={d} />
        ))}
      </svg>
    </span>
  );
}
