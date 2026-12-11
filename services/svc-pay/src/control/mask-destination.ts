const MASK = '••••';
const ELLIPSIS = '…';
const LABEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,31}$/;

export function maskDestination(kind: string, ref: string): string {
  const compact = ref.trim().replace(/\s+/g, '');
  const address = kind.trim().toLowerCase() === 'crypto' || /^0x[0-9a-fA-F]{40}$/.test(compact);
  if (address) {
    if (compact.length < 20) return MASK;
    return `${compact.slice(0, 6)}${ELLIPSIS}${compact.slice(-4)}`;
  }
  if (compact.length < 9) return MASK;
  return `${MASK}${compact.slice(-4)}`;
}

export function safeDestinationLabel(value: string, destinationRef: string): string {
  const trimmed = value.trim();
  const ref = destinationRef.replace(/\s+/g, '');
  if (!LABEL.test(trimmed)) return 'unknown';
  if (trimmed.length >= 4 && ref.includes(trimmed)) return 'unknown';
  return trimmed;
}
