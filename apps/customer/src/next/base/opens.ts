/**
 * What a control only opens, as a name that is the same at the next visit (`data-opens`). A press on somebody's last picture is carried over to the real
 * control of that name (`frame/last.ts`). Whatever sends or changes something, or leads to a form or a review for that, has none, so such a press never is.
 */
const LOOKS: ReadonlySet<string> = new Set(
  'coin worth trades month money place next away activity markets order move line deal account'.split(' '),
);
export function opens(to: { readonly k: string } | null | undefined): string | undefined {
  if (!to || !LOOKS.has(to.k) || 'buy' in to || 'act' in to) return undefined;
  const { k, id, market, where } = to as { k: string; id?: string | null; market?: string; where?: string };
  return [k, market, id ?? where].filter(Boolean).join(' ');
}
