/** The two pages that stand outside the app, and how Search leads to them from every room. They open beside it, so a half-written order stays where it is. */
import type { Place } from './command/rows.ts';

export const STATUS = '/status';
export const SECURITY = '/security';
const opens = (at: string) => () => void window.open(at, '_blank', 'noopener');

/** "Is it down": about us and not about their account, where "down" means money lost. */
export const asksUp = (text: string): boolean =>
  /^(?:(?:is|are) (?:it|this|you|everything|anything|there|intafaced|trading|(?:the |your )?(?:app|site|website|servers?|exchange|platform|system)) (?:all )?(?:down|up|online|offline|working|broken|(?:an |any )?outages?|ok|okay)(?: (?:right )?now| today)?|(?:server |system |service )?status(?: page)?|outage)[?.! ]*$/i.test(
    text.trim(),
  );

const SAFE = 'What protects my money';
/** The security page by its own title, and nothing wider: "what protects my trade" is about what they hold open. */
export const asksSafe = (text: string): boolean =>
  text
    .trim()
    .replace(/[?.! ]+$/, '')
    .toLowerCase() === SAFE.toLowerCase();

export const OPEN_PLACES: readonly Place[] = [
  {
    id: 'status',
    title: 'Is everything working?',
    also: 'status down broken outage trouble server maintenance is it down not working',
    kind: 'help',
    matches: asksUp,
    go: opens(STATUS),
  },
  {
    id: 'security-page',
    title: SAFE,
    also: 'security page safety is it safe how safe protects my data who can take my money',
    kind: 'help',
    go: opens(SECURITY),
  },
];
