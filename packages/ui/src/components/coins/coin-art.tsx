import { coinFiles } from './coin-art.generated.js';

const WRAPPED_ALIASES: Readonly<Record<string, string>> = {
  UBTC: 'BTC',
  UETH: 'ETH',
  USOL: 'SOL',
  UFART: 'FARTCOIN',
  UPUMP: 'PUMP',
  UXPL: 'XPL',
  UENA: 'ENA',
  UHYPE: 'HYPE',
  UUSDT: 'USDT',
};

const SUFFIX = /[/-][a-z0-9]+$/i;

export function normalizeCoinKey(asset: string): string {
  const raw = asset.trim();
  const withoutDex = raw.includes(':') ? raw.slice(raw.indexOf(':') + 1) : raw;
  const base = withoutDex.replace(SUFFIX, '').trim();
  const upper = base.toUpperCase();
  if (Object.hasOwn(coinFiles, upper)) return upper;
  if (/^k(?=[A-Z])/.test(base)) {
    const unscaled = base.slice(1).toUpperCase();
    if (Object.hasOwn(coinFiles, unscaled)) return unscaled;
  }
  const alias = WRAPPED_ALIASES[upper];
  if (alias && Object.hasOwn(coinFiles, alias)) return alias;
  return upper;
}

export function coinArtUrl(asset: string): string | null {
  const key = normalizeCoinKey(asset);
  // A share can carry a coin's ticker: Seagate and Stacks are both STX. The venue's prefix tells them apart.
  const share = asset.includes(':') ? coinFiles[`:${key}`] : undefined;
  const file = share ?? (Object.hasOwn(coinFiles, key) ? coinFiles[key] : undefined);
  return file ? `/coins/${file}` : null;
}

export const hasCoinArt = (asset: string): boolean => coinArtUrl(asset) !== null;

export function CoinArt({ asset, className }: { asset: string; className?: string }) {
  const url = coinArtUrl(asset);
  if (url === null) return null;
  return <img src={url} alt="" decoding="async" loading="eager" draggable={false} className={className} />;
}
