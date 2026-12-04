// The perp desk's order ticket keeps size from my risk, the slippage cap, the label, the margin asset and the
// pre-trade checklist behind its one More order options key; the futures desk's ticket outside it shows them all.

/** Opens the ticket's More order options where the ticket has the key; already open, or a ticket without it, stays as it is. */
export async function moreOrderOptions(ticket) {
  await ticket
    .getByRole('button', { name: /^Review (long|short)$/ })
    .first()
    .waitFor();
  const key = ticket.getByRole('button', { name: 'More order options', exact: true });
  if ((await key.count()) === 0) return;
  if ((await key.getAttribute('aria-expanded')) !== 'true') await key.click();
}
