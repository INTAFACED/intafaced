export function isPublishedConnectionCeiling(max: number | undefined): max is number {
  return typeof max === 'number' && Number.isInteger(max) && max >= 1;
}
