export function percentToBp(text: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const bp = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return bp >= 1 && bp <= 10_000 ? bp : null;
}

export function bpToPercent(bp: number): string {
  const whole = Math.floor(bp / 100);
  const part = bp % 100;
  return part === 0 ? `${whole}%` : `${whole}.${String(part).padStart(2, '0').replace(/0$/, '')}%`;
}

export function sorterLegs(fields: Array<{ spaceId: string; text: string }>): {
  legs: Array<{ spaceId: string; shareBp: number }>;
  totalBp: number;
} {
  const legs: Array<{ spaceId: string; shareBp: number }> = [];
  for (const field of fields) {
    if (!field.text.trim()) continue;
    const bp = percentToBp(field.text);
    if (bp !== null) legs.push({ spaceId: field.spaceId, shareBp: bp });
  }
  return { legs, totalBp: legs.reduce((sum, leg) => sum + leg.shareBp, 0) };
}
