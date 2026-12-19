const PAYOUT_DESTINATION_KINDS: Readonly<Record<string, readonly string[]>> = {
  'crypto-native': ['crypto'],
  'card-sandbox': ['bank'],
  'bank-payout': ['bank'],
};

export type DestinationKindErrorCode = 'pay.destination_kind_mismatch' | 'pay.invalid_destination_ref';

export class DestinationKindError extends Error {
  readonly code: DestinationKindErrorCode;
  constructor(message: string, code: DestinationKindErrorCode = 'pay.destination_kind_mismatch') {
    super(message);
    this.name = 'DestinationKindError';
    this.code = code;
  }
}

function isEvmAddressRef(ref: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(ref.trim());
}

function isIbanRef(ref: string): boolean {
  const compact = ref.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(compact)) return false;
  if (compact.length < 15 || compact.length > 34) return false;
  const rearranged = compact.slice(4) + compact.slice(0, 4);
  let expanded = '';
  for (const ch of rearranged) {
    if (ch >= 'A' && ch <= 'Z') expanded += String(ch.charCodeAt(0) - 55);
    else expanded += ch;
  }
  let remainder = 0;
  for (const d of expanded) {
    remainder = (remainder * 10 + (d.charCodeAt(0) - 48)) % 97;
  }
  return remainder === 1;
}

function isIfscRef(ref: string): boolean {
  const compact = ref.replace(/\s+/g, '').toUpperCase();
  return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(compact);
}

function isBankDestinationRef(ref: string): boolean {
  return isIbanRef(ref) || isIfscRef(ref);
}

function assertDestinationShape(kind: string, ref: string): void {
  const trimmed = ref.trim();
  if (kind === 'crypto') {
    if (!isEvmAddressRef(trimmed)) {
      throw new DestinationKindError(
        `Crypto destination ref must be a 20-byte EVM address (0x + 40 hex), got '${trimmed.slice(0, 24)}${trimmed.length > 24 ? '…' : ''}'`,
        'pay.invalid_destination_ref',
      );
    }
    return;
  }
  if (kind === 'bank') {
    if (!isBankDestinationRef(trimmed)) {
      throw new DestinationKindError(
        `Bank destination ref must be a structural IBAN (mod-97) or IFSC (11-char India scheme).`,
        'pay.invalid_destination_ref',
      );
    }
    return;
  }
  throw new DestinationKindError(
    `Destination kind '${kind}' has no structural ref validator — refuse closed`,
    'pay.invalid_destination_ref',
  );
}

export function assertPayoutDestinationKind(railId: string, destination: { kind: string; ref: string }): void {
  const kind = destination.kind?.trim() ?? '';
  const ref = destination.ref?.trim() ?? '';
  if (!kind || !ref) {
    throw new DestinationKindError('Payout destination requires a non-empty kind and ref');
  }
  if (kind !== destination.kind) {
    throw new DestinationKindError(`Payout destination kind '${destination.kind}' must be written exactly, with no surrounding spaces`);
  }
  const allowed = PAYOUT_DESTINATION_KINDS[railId];
  if (!allowed) {
    throw new DestinationKindError(`Rail ${railId} has no declared payout destination kinds — refuse closed`);
  }
  if (!allowed.includes(kind)) {
    throw new DestinationKindError(`Rail ${railId} cannot pay out to destination kind '${kind}' (accepted: ${allowed.join(', ')})`);
  }
  assertDestinationShape(kind, ref);
}
