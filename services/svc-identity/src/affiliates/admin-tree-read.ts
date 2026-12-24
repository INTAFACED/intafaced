export function affiliateFreezeHonestyLine(input: {
  readonly beneficiaryId: string;
  readonly frozenIds: ReadonlySet<string>;
  readonly action: 'freeze' | 'unfreeze';
}): string {
  const id = input.beneficiaryId.trim();
  const isFrozen = id.length > 0 && input.frozenIds.has(id);
  const expected = input.action === 'freeze';
  const ok = id.length > 0 && isFrozen === expected ? '1' : '0';
  return `action=${input.action} id=${id || '-'} frozen=${isFrozen ? '1' : '0'} ok=${ok}`;
}
