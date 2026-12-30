import { seen } from '../../base/rest';
import { beside } from '../../base/windows';

/** A desk key addresses a market. Panel order cannot choose between two drafts, including on another screen. */
export function visibleTickets(market: string) {
  const forms = [...document.querySelectorAll<HTMLFormElement>('.workArea:not([inert]) form.orderForm')];
  for (const win of beside) {
    if (!win.closed) forms.push(...win.document.querySelectorAll<HTMLFormElement>('.deskWindow form.orderForm'));
  }
  const visible = forms.filter((form) => !form.closest('[inert]') && seen(form));
  const matching = visible.filter((form) => form.closest<HTMLElement>('.ticket')?.dataset.market === market);
  return { visible, matching };
}
