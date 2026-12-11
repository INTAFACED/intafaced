export type StudyKind =
  | 'sma'
  | 'ema'
  | 'ichimoku'
  | 'vwap'
  | 'volume'
  | 'volume-delta'
  | 'volume-profile'
  | 'rsi'
  | 'macd'
  | 'stochastic'
  | 'bollinger'
  | 'pivots'
  | 'auto-levels'
  | 'rating'
  | 'htf-sma'
  | 'open-interest'
  | 'funding'
  | 'on-chain';

const CATEGORIES = [
  'trend',
  'oscillators',
  'volume',
  'volatility',
  'levels',
  'analytics',
  'higher-timeframe',
  'derivatives',
  'on-chain',
] as const;
export type Category = (typeof CATEGORIES)[number];

interface InputDef {
  key: string;
  label: string;
  kind: 'period' | 'number' | 'source' | 'interval' | 'weight';
  default: string;
}

export interface StudyDef {
  kind: StudyKind;
  name: string;
  short: string;
  category: Category;
  aliases: readonly string[];
  inputs: readonly InputDef[];
  needs: 'bars' | 'tape' | 'higher' | 'funding' | 'served';
}

export const RATING_SIGNALS = [
  { id: 'sma20', label: 'SMA 20' },
  { id: 'sma50', label: 'SMA 50' },
  { id: 'sma200', label: 'SMA 200' },
  { id: 'ema20', label: 'EMA 20' },
  { id: 'ema50', label: 'EMA 50' },
  { id: 'ema200', label: 'EMA 200' },
  { id: 'rsi14', label: 'RSI 14' },
  { id: 'stoch14', label: 'Stochastic %K 14' },
  { id: 'macd', label: 'MACD 12 26 9' },
] as const;

export const weightKey = (id: string): string => `w${id.charAt(0).toUpperCase()}${id.slice(1)}`;

const period = (key: string, label: string, value: string): InputDef => ({ key, label, kind: 'period', default: value });
const source: InputDef = { key: 'source', label: 'Source', kind: 'source', default: 'close' };

export const STUDIES: readonly StudyDef[] = [
  {
    kind: 'sma',
    name: 'Simple moving average',
    short: 'SMA',
    category: 'trend',
    aliases: ['sma', 'moving average', 'ma'],
    inputs: [period('period', 'Period', '20'), source],
    needs: 'bars',
  },
  {
    kind: 'ema',
    name: 'Exponential moving average',
    short: 'EMA',
    category: 'trend',
    aliases: ['ema', 'moving average'],
    inputs: [period('period', 'Period', '20'), source],
    needs: 'bars',
  },
  {
    kind: 'ichimoku',
    name: 'Ichimoku Cloud',
    short: 'Ichimoku',
    category: 'trend',
    aliases: ['ichimoku', 'cloud', 'kumo', 'tenkan', 'kijun'],
    inputs: [period('tenkan', 'Conversion (Tenkan)', '9'), period('kijun', 'Base (Kijun)', '26'), period('senkou', 'Span B', '52')],
    needs: 'bars',
  },
  {
    kind: 'vwap',
    name: 'Volume-weighted average price',
    short: 'VWAP',
    category: 'volume',
    aliases: ['vwap', 'session vwap'],
    inputs: [],
    needs: 'bars',
  },
  {
    kind: 'volume',
    name: 'Volume',
    short: 'Volume',
    category: 'volume',
    aliases: ['volume', 'vol'],
    inputs: [],
    needs: 'bars',
  },
  {
    kind: 'volume-delta',
    name: 'Volume delta',
    short: 'Delta',
    category: 'volume',
    aliases: ['delta', 'cvd', 'cumulative volume delta', 'buy sell volume', 'order flow'],
    inputs: [],
    needs: 'tape',
  },
  {
    kind: 'volume-profile',
    name: 'Volume profile',
    short: 'Profile',
    category: 'volume',
    aliases: ['profile', 'volume by price', 'poc'],
    inputs: [{ key: 'bins', label: 'Price bins', kind: 'period', default: '24' }],
    needs: 'tape',
  },
  {
    kind: 'rsi',
    name: 'Relative Strength Index',
    short: 'RSI',
    category: 'oscillators',
    aliases: ['rsi', 'relative strength', 'wilder'],
    inputs: [period('period', 'Period', '14')],
    needs: 'bars',
  },
  {
    kind: 'macd',
    name: 'Moving Average Convergence Divergence',
    short: 'MACD',
    category: 'oscillators',
    aliases: ['macd', 'convergence divergence'],
    inputs: [period('fast', 'Fast', '12'), period('slow', 'Slow', '26'), period('signal', 'Signal', '9')],
    needs: 'bars',
  },
  {
    kind: 'stochastic',
    name: 'Stochastic',
    short: 'Stoch',
    category: 'oscillators',
    aliases: ['stochastic', 'stoch', '%k', '%d'],
    inputs: [period('k', '%K period', '14'), period('d', '%D period', '3')],
    needs: 'bars',
  },
  {
    kind: 'bollinger',
    name: 'Bollinger Bands',
    short: 'BB',
    category: 'volatility',
    aliases: ['bollinger', 'bands', 'bb'],
    inputs: [period('period', 'Period', '20'), { key: 'multiplier', label: 'Deviations', kind: 'number', default: '2' }],
    needs: 'bars',
  },
  {
    kind: 'pivots',
    name: 'Pivot points',
    short: 'Pivots',
    category: 'levels',
    aliases: ['pivot', 'pivots', 'floor pivots', 'classic'],
    inputs: [],
    needs: 'bars',
  },
  {
    kind: 'auto-levels',
    name: 'Auto levels',
    short: 'Levels',
    category: 'levels',
    aliases: ['auto', 'levels', 'prior high', 'prior low', 'previous day'],
    inputs: [],
    needs: 'bars',
  },
  {
    kind: 'rating',
    name: 'Technical rating',
    short: 'Rating',
    category: 'analytics',
    aliases: ['rating', 'technical rating', 'summary', 'signals', 'counts'],
    inputs: RATING_SIGNALS.map((s) => ({ key: weightKey(s.id), label: `Weight: ${s.label}`, kind: 'weight' as const, default: '' })),
    needs: 'bars',
  },
  {
    kind: 'htf-sma',
    name: 'Higher-timeframe moving average',
    short: 'HTF SMA',
    category: 'higher-timeframe',
    aliases: ['higher timeframe', 'htf', 'multi timeframe', 'mtf', 'daily', 'hourly'],
    inputs: [{ key: 'interval', label: 'Interval', kind: 'interval', default: '1h' }, period('period', 'Period', '20'), source],
    needs: 'higher',
  },
  {
    kind: 'open-interest',
    name: 'Open interest',
    short: 'Open interest',
    category: 'derivatives',
    aliases: ['open interest', 'oi', 'futures'],
    inputs: [],
    needs: 'served',
  },
  {
    kind: 'funding',
    name: 'Funding rate',
    short: 'Funding',
    category: 'derivatives',
    aliases: ['funding', 'funding rate', 'perpetual'],
    inputs: [],
    needs: 'funding',
  },
  {
    kind: 'on-chain',
    name: 'On-chain series',
    short: 'On-chain',
    category: 'on-chain',
    aliases: ['on chain', 'onchain', 'on-chain', 'network', 'addresses'],
    inputs: [],
    needs: 'served',
  },
];

export const studyDef = (kind: StudyKind): StudyDef => STUDIES.find((s) => s.kind === kind)!;

export const PALETTE = ['ma-1', 'ma-2', 'ma-3', 'lime', 'up', 'down', 'fg', 'fg-2', 'link-2', 'link-3', 'link-4'] as const;
export type PaletteToken = (typeof PALETTE)[number];

export const STUDY_COLOURS: readonly PaletteToken[] = ['ma-1', 'ma-3', 'link-2', 'fg', 'link-3', 'link-4', 'fg-2'];

export const COLOUR_NAMES = {
  'ma-1': 'Amber',
  'link-3': 'Yellow',
  'ma-2': 'Pink',
  'link-4': 'Rose',
  'ma-3': 'Cyan',
  'link-2': 'Violet',
  fg: 'White',
  'fg-2': 'Grey',
  up: 'Up colour',
  down: 'Down colour',
} as const satisfies Partial<Record<PaletteToken, string>>;

const COLOUR_VAR: ReadonlyMap<string, string> = new Map(
  Object.entries({
    'ma-1': '--lit-study-1',
    'ma-2': '--lit-study-2',
    'ma-3': '--lit-study-3',
    lime: '--lit-text-1',
    up: '--market-up',
    down: '--market-down',
    'vol-up': '--market-vol-up',
    'vol-down': '--market-vol-down',
    fg: '--lit-text-1',
    'fg-2': '--lit-text-2',
    'link-2': '--lit-link-2',
    'link-3': '--lit-link-3',
    'link-4': '--lit-link-4',
  } satisfies Record<PaletteToken | 'vol-up' | 'vol-down', string>),
);

export const colourVar = (token: string): string => COLOUR_VAR.get(token) ?? '';

export function searchStudies(query: string): StudyDef[] {
  const q = query.trim().toLowerCase();
  if (q === '') return [...STUDIES];
  return STUDIES.filter((s) => [s.name, s.short, ...s.aliases].some((word) => word.toLowerCase().includes(q)));
}

export function groupByCategory(defs: readonly StudyDef[]): Array<{ category: Category; defs: StudyDef[] }> {
  return CATEGORIES.map((category) => ({ category, defs: defs.filter((d) => d.category === category) })).filter((g) => g.defs.length > 0);
}
