import { useId } from 'react';
import { coinArt, gradientArt } from './coin-art.generated.js';

const keyOf = (asset: string) => asset.trim().toUpperCase();

const art: Readonly<Record<string, string>> = { ...coinArt, ...gradientArt };

export const hasCoinArt = (asset: string): boolean => Object.hasOwn(art, keyOf(asset));

export function CoinArt({ asset, className }: { asset: string; className?: string }) {
  const own = useId().replace(/\W/g, '');
  const svg = hasCoinArt(asset) ? art[keyOf(asset)] : undefined;
  if (svg === undefined) return null;
  return <span className={className} aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg.replaceAll('__art', `art-${own}-`) }} />;
}
