/** Adding a provider requires a reviewed adapter. A setting alone cannot enrol one. */
export const approved: readonly string[] = Object.freeze([]);
export function localRail(setting: string, origin: string): URL {
  const url = new URL(origin);
  if (setting !== 'stand-in' || url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.href !== url.origin + '/') {
    throw new Error('No approved adapter for this address');
  }
  return url;
}
