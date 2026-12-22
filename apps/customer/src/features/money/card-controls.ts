export function maskedPan(panTail: string): string {
  return /^\d{4}$/.test(panTail) ? `•••• ${panTail}` : '••••';
}
