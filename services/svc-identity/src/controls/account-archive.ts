export function parseDormancyDays(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return null;
  const value = raw.trim();
  if (!/^[1-9][0-9]{0,4}$/.test(value) || Number(value) > 36_500)
    throw new Error('IDENTITY_DORMANCY_DAYS must be whole days from 1 to 36500, or blank');
  return Number(value);
}
