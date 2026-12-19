import type { TypeRole } from '../../lit/contracts.js';

type Hex = `#${string}`;
type Rgb = `rgb(${number}, ${number}, ${number})`;
type Rgba = `rgba(${number}, ${number}, ${number}, ${number})`;
type Px = `${number}px`;
type Pct = `${number}%`;
type Named<K extends string, V> = Readonly<Record<K, V>>;
type Fall = { readonly reach: Pct; readonly fall: Pct | Px; readonly stops: readonly (readonly [strength: number, at: number])[] };
type Glass = { readonly tint: Rgba; readonly blur: Px; readonly saturate: Pct; readonly shadow: string };
type Track = 'strip' | 'deck' | 'liquidity' | 'book' | 'ticket';

export interface DeskValues {
  readonly planes: Named<'canvas' | 'panel' | 'well' | 'seam', Hex>;
  readonly lift: Named<'hover' | 'control' | 'chosen' | 'thumb' | 'line' | 'edge' | 'wellEdge' | 'key', Rgba>;
  readonly text: Named<'strong' | 'body' | 'quiet' | 'faint' | 'onLight', Hex>;
  readonly palette: Named<'text' | 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple' | 'magenta', Hex>;
  readonly warn: Hex;
  readonly notice: Named<'fill' | 'ink', Hex>;
  readonly bars: Named<'level' | 'balance' | 'exposure', Pct>;
  readonly glow: Named<'win' | 'loss' | 'stale', Rgb> & { readonly height: Px; readonly behind: Fall; readonly over: Fall };
  readonly glass: Named<'box' | 'drawer', Glass> & Named<'topEdge' | 'rim' | 'outline' | 'panel' | 'head' | 'scrim', Rgba>;
  readonly type: Named<'body' | 'small' | 'last' | 'badge' | 'sheet' | 'sheetTitle', Px> &
    Named<'figure' | 'label' | 'strong', number> & {
      readonly line: Named<'small' | 'body' | 'sheetTitle' | 'last', Px>;
      readonly lastTracking: string;
      readonly features: string;
    };
  readonly size: Named<
    | 'topBar'
    | 'foot'
    | 'head'
    | 'columns'
    | 'row'
    | 'bookRow'
    | 'tapeRow'
    | 'midRow'
    | 'control'
    | 'review'
    | 'rowKey'
    | 'check'
    | 'coin'
    | 'key'
    | 'avatar'
    | 'search'
    | 'searchHalf'
    | 'searchLaptop'
    | 'chart'
    | 'chartHead'
    | 'sheet'
    | 'sheetKey',
    Px
  >;
  readonly radius: Named<'zone' | 'key' | 'control' | 'review' | 'bar' | 'float' | 'drawer' | 'box' | 'sheet' | 'sheetKey', Px>;
  readonly gap: Named<'zone' | 'seam' | 'pad' | 'stack' | 'chips' | 'tabs' | 'strip' | 'tight', Px>;
  readonly track: { readonly wide: Named<Track | 'tape' | 'positions', Px>; readonly laptop: Named<Track, Px> };
  readonly zone: Named<'core' | 'scanner' | 'drawer' | 'drawerInset', Px>;
  readonly touch: {
    readonly type: Readonly<Record<TypeRole, readonly [size: string, line: string, weight: number, tracking: string]>>;
    readonly size: Named<'topBar' | 'row' | 'head' | 'control' | 'press' | 'pad' | 'section' | 'item', Px>;
    readonly dock: string;
  };
  readonly rim: Named<'rest' | 'active', Rgba>;
  readonly motion: Named<'quick' | 'base' | 'slow', `${number}ms`> & Named<'ease' | 'spring', string>;
  readonly breaks: Named<'full' | 'half', number>;
}

export const deskValues = {
  planes: {
    canvas: '#08090c',
    panel: '#15161b',
    well: '#0d0e13',
    seam: '#090a0d',
  },
  lift: {
    hover: 'rgba(255, 255, 255, 0.035)',
    control: 'rgba(255, 255, 255, 0.055)',
    chosen: 'rgba(255, 255, 255, 0.09)',
    thumb: 'rgba(255, 255, 255, 0.1)',
    line: 'rgba(255, 255, 255, 0.068)',
    edge: 'rgba(255, 255, 255, 0.028)',
    wellEdge: 'rgba(0, 0, 0, 0.35)',
    key: 'rgba(255, 255, 255, 0.08)',
  },
  text: {
    strong: '#f2f2f4',
    body: '#d6d8df',
    quiet: '#adafb8',
    faint: '#858791',
    onLight: '#0b0c0e',
  },
  palette: {
    text: '#ffffff',
    red: '#ff6363',
    orange: '#ff9217',
    yellow: '#ffc531',
    green: '#59d499',
    blue: '#56c2ff',
    purple: '#a485ff',
    magenta: '#cf2f98',
  },
  warn: '#e3b55f',
  notice: {
    fill: '#2a2416',
    ink: '#f0d6a4',
  },
  bars: {
    level: '11%',
    balance: '70%',
    exposure: '65%',
  },
  glow: {
    win: 'rgb(64, 150, 128)',
    loss: 'rgb(112, 120, 136)',
    stale: 'rgb(190, 140, 60)',
    height: '320px',
    behind: {
      reach: '42%',
      fall: '100%',
      stops: [
        [0.38, 0],
        [0.11, 45],
        [0, 100],
      ],
    },
    over: {
      reach: '50%',
      fall: '300px',
      stops: [
        [0.16, 0],
        [0.1, 35],
        [0.04, 72],
        [0, 100],
      ],
    },
  },
  glass: {
    box: {
      tint: 'rgba(19, 19, 19, 0.76)',
      blur: '30px',
      saturate: '140%',
      shadow: '0 24px 70px -8px rgba(0, 0, 0, 0.6)',
    },
    drawer: {
      tint: 'rgba(22, 23, 28, 0.84)',
      blur: '34px',
      saturate: '150%',
      shadow: '0 30px 90px -10px rgba(0, 0, 0, 0.7)',
    },
    topEdge: 'rgba(255, 255, 255, 0.16)',
    rim: 'rgba(255, 255, 255, 0.08)',
    outline: 'rgba(0, 0, 0, 0.55)',
    panel: 'rgba(255, 255, 255, 0.028)',
    head: 'rgba(28, 29, 35, 0.96)',
    scrim: 'rgba(4, 5, 7, 0.28)',
  },
  type: {
    body: '12px',
    small: '11px',
    last: '16px',
    badge: '10px',
    lastTracking: '-0.015em',
    figure: 450,
    label: 500,
    strong: 600,
    features: '"tnum" 1, "ss03" 1, "calt" 1, "kern" 1, "liga" 1',
    sheet: '13px',
    sheetTitle: '15px',
    line: {
      small: '14px',
      body: '15px',
      sheetTitle: '19px',
      last: '20px',
    },
  },
  size: {
    topBar: '32px',
    foot: '22px',
    head: '28px',
    columns: '20px',
    row: '22px',
    bookRow: '16px',
    tapeRow: '14px',
    midRow: '26px',
    control: '24px',
    review: '32px',
    rowKey: '18px',
    check: '17px',
    coin: '14px',
    key: '16px',
    avatar: '22px',
    search: '420px',
    searchHalf: '300px',
    searchLaptop: '200px',
    chart: '120px',
    chartHead: '26px',
    sheet: '440px',
    sheetKey: '34px',
  },
  radius: {
    zone: '2px',
    key: '3px',
    control: '4px',
    review: '5px',
    bar: '6px',
    float: '12px',
    drawer: '18px',
    box: '22px',
    sheet: '18px',
    sheetKey: '9px',
  },
  gap: {
    zone: '12px',
    seam: '1px',
    pad: '10px',
    stack: '7px',
    chips: '4px',
    tabs: '12px',
    strip: '22px',
    tight: '6px',
  },
  track: {
    wide: {
      strip: '40px',
      deck: '330px',
      liquidity: '64px',
      book: '260px',
      ticket: '300px',
      tape: '220px',
      positions: '1400px',
    },
    laptop: {
      strip: '36px',
      deck: '236px',
      liquidity: '48px',
      book: '240px',
      ticket: '280px',
    },
  },
  zone: {
    core: '2560px',
    scanner: '540px',
    drawer: '1268px',
    drawerInset: '8px',
  },
  breaks: {
    full: 3600,
    half: 2200,
  },
  touch: {
    type: {
      hero: ['28px', '34px', 500, '-0.01em'],
      figure: ['22px', '27px', 500, '-0.01em'],
      title: ['22px', '27px', 500, '-0.01em'],
      heading: ['17px', '22px', 500, '-0.006em'],
      body: ['13px', '20px', 400, '0'],
      label: ['12px', '16px', 500, '0'],
      micro: ['11px', '15px', 500, '0'],
      pane: ['1.3125rem', '1.6875rem', 400, '-0.00625rem'],
      caption: ['0.65625rem', '0.875rem', 600, '0.03125rem'],
      readout: ['0.71875rem', '1.3125rem', 400, '0'],
      notice: ['0.9375rem', '1.25rem', 400, '0'],
      menu: ['0.875rem', '1.25rem', 400, '0'],
    },
    dock: '4.8125rem',
    size: { topBar: '56px', row: '36px', head: '30px', control: '32px', press: '44px', pad: '12px', section: '12px', item: '8px' },
  },
  rim: { rest: 'rgba(242, 242, 244, 0.42)', active: 'rgba(242, 242, 244, 0.6)' },
  motion: { quick: '120ms', base: '160ms', slow: '600ms', ease: 'ease-out', spring: 'cubic-bezier(0.34, 1.4, 0.64, 1)' },
} as const satisfies DeskValues;
