export const accountSheetAsked = (here: string): boolean => new URLSearchParams(here.split('?')[1] ?? '').get('open') === 'account';

export function accountSheetHref(here: string, open: boolean): string {
  const [path = '', query = ''] = here.split('?');
  const search = new URLSearchParams(query);
  if (open) search.set('open', 'account');
  else search.delete('open');
  const text = search.toString();
  return text ? `${path}?${text}` : path;
}
