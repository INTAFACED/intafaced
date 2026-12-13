export const MUX_IDLE_UNSET = 'ws.mux_idle_unset';

export function publishedPositiveMs(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

export function resolveMuxIdleMs(configured: number | undefined, connectionIdleMs: number | undefined): number | undefined {
  if (publishedPositiveMs(configured)) return configured;
  if (publishedPositiveMs(connectionIdleMs)) return connectionIdleMs;
  return undefined;
}

export function requireMuxIdleMs(idleMs: number | undefined): number {
  if (!publishedPositiveMs(idleMs)) throw new Error(MUX_IDLE_UNSET);
  return idleMs;
}
