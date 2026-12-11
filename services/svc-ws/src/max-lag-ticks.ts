export function isPublishedMaxLagTicks(ticks: number | undefined): ticks is number {
  return typeof ticks === 'number' && Number.isInteger(ticks) && ticks >= 1;
}
