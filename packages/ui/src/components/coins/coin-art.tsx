import { useId } from 'react';
import { coinArt } from './coin-art.generated.js';

const keyOf = (asset: string) => asset.trim().toUpperCase();

export const hasCoinArt = (asset: string): boolean => Object.hasOwn(coinArt, keyOf(asset));

export function CoinArt({ asset, className }: { asset: string; className?: string }) {
  const own = useId().replace(/\W/g, '');
  const svg = hasCoinArt(asset) ? coinArt[keyOf(asset)] : undefined;
  if (svg === undefined) return null;
  return <span className={className} aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg.replaceAll('__art', `art-${own}-`) }} />;
}
