// The perp desk's order ticket keeps size from my risk, the slippage cap, the label, the margin asset and the
// pre-trade checklist behind its one More order options key.

/** Opens the ticket's More order options; already open, it stays open. */
export async function moreOrderOptions(ticket) {
  const key = ticket.getByRole('button', { name: 'More order options', exact: true });
  if ((await key.getAttribute('aria-expanded')) !== 'true') await key.click();
}
