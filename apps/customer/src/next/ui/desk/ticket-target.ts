/** A desk key addresses a market. Panel order cannot choose between two drafts. */
export function visibleTickets(market: string) {
  const visible = [...document.querySelectorAll<HTMLFormElement>('.workArea:not([inert]) form.orderForm')].filter(
    (form) => form.getClientRects().length,
  );
  const matching = visible.filter((form) => form.closest<HTMLElement>('.ticket')?.dataset.market === market);
  return { visible, matching };
}
