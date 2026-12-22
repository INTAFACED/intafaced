const asked = (here: string, name: 'open' | 'at'): string | null => new URLSearchParams(here.split('?')[1] ?? '').get(name);

export const accountSheetAsked = (here: string): boolean => asked(here, 'open') === 'account';
export const moveFormAsked = (here: string): boolean => accountSheetAsked(here) && asked(here, 'at') === 'move';

export function accountSheetHref(here: string, open: boolean, at?: 'move'): string {
  const [path = '', query = ''] = here.split('?');
  const search = new URLSearchParams(query);
  search.delete('at');
  if (open) search.set('open', 'account');
  else search.delete('open');
  if (at) search.set('at', at);
  const text = search.toString();
  return text ? `${path}?${text}` : path;
}
