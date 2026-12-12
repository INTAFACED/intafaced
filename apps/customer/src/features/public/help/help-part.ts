const PARTS = ['mule-policy', 'official-channels', 'learn', 'get-app'] as const;
export type HelpPart = (typeof PARTS)[number];

export function helpPart(search: string): HelpPart | undefined {
  const at = new URLSearchParams(search).get('at');
  return PARTS.find((part) => part === at);
}
