/** Guest panels show public markets. Only personal account data should be labelled as trades and orders. */
export function guestTitle(kind: string, replay = false): string | undefined {
  switch (kind) {
    case 'positions':
      return replay ? 'Recorded trade' : 'Market watch';
    case 'orders':
      return 'Price levels';
    case 'history':
      return 'Market stats';
    case 'funding':
      return 'Funding rates';
    default:
      return undefined;
  }
}
