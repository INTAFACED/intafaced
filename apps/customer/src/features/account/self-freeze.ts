export function liftRequestId(userId: string, since: string): string {
  return `self-freeze-lift:${userId}:${since}`;
}
