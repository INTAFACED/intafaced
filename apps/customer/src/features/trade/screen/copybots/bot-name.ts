const KIND_NAME: Record<string, string> = { twap: 'TWAP', vwap: 'VWAP', pov: 'POV', dca: 'DCA' };

export function botName(kind: string, market: string, t: (key: 'Spot grid') => string): string {
  return `${kind === 'grid' ? t('Spot grid') : (KIND_NAME[kind] ?? kind.toUpperCase())} ${market}`;
}
