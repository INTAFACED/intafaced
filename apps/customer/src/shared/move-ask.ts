/** What the Move money window is asked to open with. It is only what the form starts from: the review is still the person's. */
export type MoveAskTab = 'deposit' | 'withdraw' | 'send';
export type MoveAsk = { tab: MoveAskTab; amount: string | null };

const TABS: ReadonlySet<string> = new Set<MoveAskTab>(['deposit', 'withdraw', 'send']);
const isTab = (text: string | null): text is MoveAskTab => text !== null && TABS.has(text);

/** The amount when the form can hold it exactly (it takes two decimals), else null: an amount is never rounded for a person. */
export function movableAmount(amount: string | null): string | null {
  return amount !== null && /^\d{1,15}(\.\d{1,2})?$/.test(amount) && /[1-9]/.test(amount) ? amount : null;
}

export function moveHref({ tab, amount }: MoveAsk): string {
  const kept = movableAmount(amount);
  return `/money/move?${new URLSearchParams({ do: tab, ...(kept === null ? {} : { amount: kept }) })}`;
}

export function moveAskOf(search: string): MoveAsk | undefined {
  const query = new URLSearchParams(search);
  const tab = query.get('do');
  return isTab(tab) ? { tab, amount: movableAmount(query.get('amount')) } : undefined;
}
