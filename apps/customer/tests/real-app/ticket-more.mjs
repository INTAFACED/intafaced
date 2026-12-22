// The perp desk's order ticket keeps size from my risk, the slippage cap, the label, the margin asset and the
// pre-trade checklist behind its one More order options key; the futures desk's ticket outside it shows them all.

/** Opens the ticket's More order options where the ticket has the key; already open, or a ticket without it, stays as it is. */
export async function moreOrderOptions(ticket) {
  await ticket
    .getByRole('button', { name: /^Review (long|short)$/ })
    .first()
    .waitFor();
  // The key's name ends in how many of its options are on (More order options 1), so it is matched from its start.
  const key = ticket.getByRole('button', { name: /^More order options\b/ });
  if ((await key.count()) > 0 && (await key.getAttribute('aria-expanded')) !== 'true') await key.click();
  // Either way the fields it keeps are shown now; a key this helper failed to find fails here, not steps later.
  await ticket.getByRole('combobox', { name: 'Margin asset', exact: true }).waitFor();
}
