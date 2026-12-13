export type HelpPart = 'mule-policy' | 'official-channels' | 'learn' | 'app';

export function helpPart(search: string): HelpPart | undefined {
  const at = new URLSearchParams(search).get('at');
  return at === 'mule-policy' || at === 'official-channels' || at === 'learn' || at === 'app' ? at : undefined;
}
