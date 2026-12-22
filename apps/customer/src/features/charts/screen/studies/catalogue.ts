export type StudyKind =
  | 'sma'
  | 'ema'
  | 'wma'
  | 'hull'
  | 'supertrend'
  | 'adx'
  | 'parabolic'
  | 'ichimoku'
  | 'vwap'
  | 'volume'
  | 'volume-delta'
  | 'volume-profile'
  | 'candle-profile'
  | 'obv'
  | 'mfi'
  | 'rsi'
  | 'stochastic-rsi'
  | 'macd'
  | 'stochastic'
  | 'cci'
  | 'bollinger'
  | 'atr'
  | 'keltner'
  | 'donchian'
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
  about?: string;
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
const value = (key: string, label: string, usual: string): InputDef => ({ key, label, kind: 'number', default: usual });
const source: InputDef = { key: 'source', label: 'Source', kind: 'source', default: 'close' };

const PROFILE_COUNT = "An estimate: each visible candle's volume is spread evenly from its low to its high.";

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
    kind: 'wma',
    name: 'Weighted moving average',
    short: 'WMA',
    category: 'trend',
    aliases: ['wma', 'moving average', 'weighted'],
    inputs: [period('period', 'Period', '20'), source],
    needs: 'bars',
  },
  {
    kind: 'hull',
    name: 'Hull moving average',
    short: 'Hull',
    category: 'trend',
    aliases: ['hma', 'hull', 'moving average'],
    inputs: [period('period', 'Period', '9'), source],
    needs: 'bars',
  },
  {
    kind: 'supertrend',
    name: 'Supertrend',
    short: 'Supertrend',
    category: 'trend',
    aliases: ['supertrend', 'super trend', 'atr stop', 'trailing stop'],
    inputs: [period('period', 'ATR period', '10'), value('multiplier', 'ATR multiplier', '3')],
    needs: 'bars',
  },
  {
    kind: 'adx',
    name: 'Average Directional Index',
    short: 'ADX',
    category: 'trend',
    aliases: ['adx', 'dmi', 'directional movement', 'di+', 'di-', '+di', '-di', 'trend strength'],
    inputs: [period('period', 'DI period', '14'), period('smoothing', 'ADX smoothing', '14')],
    needs: 'bars',
  },
  {
    kind: 'parabolic',
    name: 'Parabolic SAR',
    short: 'SAR',
    category: 'trend',
    aliases: ['parabolic', 'sar', 'psar', 'stop and reverse'],
    inputs: [value('step', 'Step', '0.02'), value('most', 'Maximum', '0.2')],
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
    kind: 'candle-profile',
    name: 'Volume profile from candles',
    short: 'Profile (estimate)',
    category: 'volume',
    aliases: ['profile', 'volume by price', 'poc', 'visible range', 'vpvr', 'value area'],
    inputs: [period('rows', 'Price rows', '48')],
    needs: 'bars',
    about: PROFILE_COUNT,
  },
  {
    kind: 'obv',
    name: 'On-balance volume',
    short: 'OBV',
    category: 'volume',
    aliases: ['obv', 'on balance volume', 'on-balance volume'],
    inputs: [],
    needs: 'bars',
  },
  {
    kind: 'mfi',
    name: 'Money Flow Index',
    short: 'MFI',
    category: 'volume',
    aliases: ['mfi', 'money flow'],
    inputs: [period('period', 'Period', '14')],
    needs: 'bars',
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
    kind: 'stochastic-rsi',
    name: 'Stochastic RSI',
    short: 'Stoch RSI',
    category: 'oscillators',
    aliases: ['stochastic rsi', 'stoch rsi', 'stochrsi', 'srsi'],
    inputs: [
      period('rsi', 'RSI period', '14'),
      period('stoch', 'Stochastic period', '14'),
      period('k', '%K smoothing', '3'),
      period('d', '%D period', '3'),
    ],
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
    kind: 'cci',
    name: 'Commodity Channel Index',
    short: 'CCI',
    category: 'oscillators',
    aliases: ['cci', 'commodity channel'],
    inputs: [period('period', 'Period', '20')],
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
    kind: 'atr',
    name: 'Average True Range',
    short: 'ATR',
    category: 'volatility',
    aliases: ['atr', 'average true range', 'range'],
    inputs: [period('period', 'Period', '14')],
    needs: 'bars',
  },
  {
    kind: 'keltner',
    name: 'Keltner Channels',
    short: 'Keltner',
    category: 'volatility',
    aliases: ['keltner', 'channel', 'bands'],
    inputs: [period('period', 'Period', '20'), period('range', 'ATR period', '10'), value('multiplier', 'ATR multiplier', '2')],
    needs: 'bars',
  },
  {
    kind: 'donchian',
    name: 'Donchian Channels',
    short: 'Donchian',
    category: 'volatility',
    aliases: ['donchian', 'channel', 'breakout', 'highest high', 'turtle'],
    inputs: [period('period', 'Period', '20')],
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

export type InkToken = PaletteToken | 'link-1' | 'cloud-up' | 'cloud-down';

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
    'link-1': '--lit-link-1',
    bid: '--market-up-text',
    ask: '--market-down-text',
    'cloud-up': '--chart-cloud-up',
    'cloud-down': '--chart-cloud-down',
  } satisfies Record<InkToken | 'vol-up' | 'vol-down' | 'bid' | 'ask', string>),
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
