export function isPublishedHighWaterBytes(bytes: number | undefined): bytes is number {
  return typeof bytes === 'number' && Number.isInteger(bytes) && bytes >= 1;
}
