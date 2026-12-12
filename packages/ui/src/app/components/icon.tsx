const PATHS = {
  home: 'M4 10.5 12 4l8 6.5V20h-5.5v-5.5h-5V20H4z',
  trade: 'M7 3.5v17M17 3.5v17M5 7.5h4v8H5zM15 6h4v6.5h-4z',
  money: 'M3 5.5h18v14H3zM3 9.5h18M15.5 14.5h2',
  account: 'M12 4.7a3.8 3.8 0 1 1 0 7.6 3.8 3.8 0 0 1 0-7.6zM4.5 20c1.4-3.6 4.4-5.3 7.5-5.3s6.1 1.7 7.5 5.3',
  search: 'M11 4.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zm5 11.5 4 4',
  bell: 'M6.5 16v-5a5.5 5.5 0 0 1 11 0v5l1.5 2h-14zM10 20.5h4',
  deposit: 'M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14',
  withdraw: 'M12 15.5V4.5M7.5 9 12 4.5 16.5 9M5 19.5h14',
  send: 'M6.5 17.5 17.5 6.5M9.5 6.5h8v8',
  receive: 'M17 7 7 17M7 9.5V17h7.5',
  pay: 'M3 6h18v12.5H3zM3 10h18M7 15h3',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6z',
  chev: 'm9.5 6 6 6-6 6',
  back: 'm14.5 6-6 6 6 6',
  close: 'm6.5 6.5 11 11M17.5 6.5l-11 11',
  check: 'm5.5 12.5 4 4 9-9',
  arrow: 'M5 12h14M13.5 6.5 19 12l-5.5 5.5',
  book: 'M5 4.5h9.5A2.5 2.5 0 0 1 17 7v13H7.5A2.5 2.5 0 0 1 5 17.5zM5 17.5A2.5 2.5 0 0 1 7.5 15H17M9 8.5h4.5',
  clock: 'M12 3.2a8.8 8.8 0 1 1 0 17.6 8.8 8.8 0 0 1 0-17.6zM12 7.5V12l3 2',
  chevdown: 'm6 9.5 6 6 6-6',
  alert: 'M12 3.2a8.8 8.8 0 1 1 0 17.6 8.8 8.8 0 0 1 0-17.6zM12 7.5v5.5M12 16v.5',
  filter: 'M4 6.5h16M7 12h10M10 17.5h4',
  lock: 'M6 10.5h12v9.5H6zM8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3',
  key: 'M8 11.5a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM11 12.5 19.5 4M16 7l2.5 2.5M13.5 9.5l2 2',
  shield: 'M12 3.2 5 6v5.2c0 4.4 3 7.9 7 9.6 4-1.7 7-5.2 7-9.6V6zM9 12l2.2 2.2 4-4.2',
  phone: 'M7 3h10v18H7zM11 18h2',
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5a2 2 0 1 1 0 4 2 2 0 0 1 0-4zM9 15a2 2 0 1 1 0 4 2 2 0 0 1 0-4z',
  help: 'M12 3.2a8.8 8.8 0 1 1 0 17.6 8.8 8.8 0 0 1 0-17.6zM9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.6M12 17v.01',
  pulse: 'M3 12h4l2.2-5.5 4.6 11 2.2-5.5h5',
  code: 'M8 8 4 12l4 4M16 8l4 4-4 4M13.5 5l-3 14',
  agent: 'M4.5 8h15v11.5h-15zM12 4.5V8M9.5 13.5v1M14.5 13.5v1',
  fees: 'M18.5 5.5 5.5 18.5M7.5 5.2a2.3 2.3 0 1 1 0 4.6 2.3 2.3 0 0 1 0-4.6zM16.5 14.2a2.3 2.3 0 1 1 0 4.6 2.3 2.3 0 0 1 0-4.6z',
  out: 'M14.5 4.5h4v15h-4M10 8l-4 4 4 4M6 12h10.5',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, small = false }: { name: IconName; small?: boolean }) {
  return (
    <svg className={small ? 'app-ic app-ic--s' : 'app-ic'} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} />
    </svg>
  );
}
