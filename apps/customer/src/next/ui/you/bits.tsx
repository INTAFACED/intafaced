/** The marks and the press of the account room. */
import type { JSX, ReactNode } from 'react';

const PATHS = {
  mail: 'M2.500 4h11v8.500h-11zM2.800 4.500L8 8.900l5.200-4.400',
  word: 'M10.200 2.800a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM8 7.900L3 12.900M4.700 11.200l1.500 1.500',
  finger:
    'M3.200 9.800V8a4.800 4.800 0 0 1 8.200-3.400M12.700 7.100c.1 1.700 0 3.300-.4 4.800M5.600 12.300V8.200a2.400 2.400 0 0 1 4.800 0c0 1.900-.2 3.500-.8 5M8 8.200c0 2.100-.2 3.700-.7 5.300',
  digits: 'M5 2.300h6v11.400H5zM7 5.300h2M7 7.600h2M7 9.900h2',
  laptop: 'M3.700 3.700h8.600v6.300H3.700zM2 12.300h12',
  phone: 'M5 2.300h6v11.400H5zM7.200 11.800h1.600',
  wallet: 'M2.500 4.500h9.500v2M2.500 4.500v8h11v-6h-11M11 9.500h.2',
  cold: 'M8 2.300v11.400M3.100 5.200l9.800 5.600M12.900 5.200l-9.800 5.600M6.400 3.600L8 5.100l1.600-1.500M6.400 12.400L8 10.900l1.600 1.500',
  alarm: 'M8 2.300l5 1.900v3.900c0 2.700-1.900 4.700-5 5.600-3.100-.9-5-2.900-5-5.600V4.200zM8 5.600v3M8 10.500v.2',
  lock: 'M4 7.300h8v6H4zM5.700 7.300V5.200a2.300 2.300 0 0 1 4.600 0v2.100',
  plus: 'M8 3.500v9M3.500 8h9',
  go: 'M6 3.500L10.500 8 6 12.500',
  cross: 'M4 4l8 8M12 4l-8 8',
  check: 'M3 8.500l3.300 3.300L13 5',
  what: 'M6 6.200A2 2 0 1 1 8.700 8c-.5.300-.7.700-.7 1.300M8 11.500v.2',
  out: 'M9.500 3H3.500v10h6M7 8h7M11.500 5.500L14 8l-2.500 2.500',
  key: 'M5.300 5.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5zM7.800 8h6M11.300 8v2.200M13.300 8v1.700',
  person: 'M8 2.800a2.600 2.600 0 1 0 0 5.200 2.600 2.600 0 0 0 0-5.200zM3 13.500c.4-2.600 2.300-4 5-4s4.600 1.400 5 4',
  find: 'M7 2.800a4.200 4.200 0 1 0 0 8.400 4.200 4.200 0 0 0 0-8.400zM10.100 10.100l3.400 3.400',
  drop: 'M8 2.300c2.300 2.700 3.900 4.800 3.900 7a3.900 3.900 0 0 1-7.800 0c0-2.200 1.600-4.300 3.900-7z',
  copy: 'M5.500 5.500h8v8h-8zM10.500 5.500v-3h-8v8h3',
  under: 'M5.500 2.500h5v4h-5zM2 10h4.500v3.500H2zM9.500 10H14v3.500H9.500zM8 6.500v1.700M4.200 10V8.200h7.600V10',
  eye: 'M1.700 8S4 3.700 8 3.700 14.300 8 14.300 8 12 12.300 8 12.300 1.700 8 1.700 8zM8 6.100a1.900 1.900 0 1 0 0 3.800 1.900 1.900 0 0 0 0-3.800z',
  closed: 'M1.700 7S4 10.900 8 10.900 14.300 7 14.300 7M3.900 9.500l-1.200 1.700M8 10.900v2.100M12.100 9.500l1.200 1.700',
  bell: 'M8 2.500a3.600 3.600 0 0 0-3.600 3.600c0 3.300-1.400 4.300-1.400 5h10c0-.7-1.400-1.700-1.400-5A3.600 3.600 0 0 0 8 2.500zM6.700 13.200a1.500 1.500 0 0 0 2.600 0',
  clock: 'M8 2.500a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11zM8 5v3.200l2.200 1.300',
} as const;
export type MarkOf = keyof typeof PATHS;
export const Mark = ({ of }: { of: MarkOf }): JSX.Element => (
  <i className="y-mark" aria-hidden>
    <svg viewBox="0 0 16 16">
      <path d={PATHS[of]} />
    </svg>
  </i>
);
export const Press = ({
  children,
  press,
  off,
  quiet,
  small,
  label,
}: {
  children: ReactNode;
  press(): void;
  off?: boolean;
  quiet?: boolean;
  small?: boolean;
  label?: string;
}): JSX.Element => (
  <button
    type="button"
    className={`press${quiet ? ' quiet' : ''}${small ? ' small' : ''}`}
    aria-disabled={off || undefined}
    aria-label={label}
    onKeyDown={(e) => {
      if (e.repeat && e.key === 'Enter') e.preventDefault();
    }}
    onClick={() => {
      if (!off) press();
    }}
  >
    {children}
  </button>
);
