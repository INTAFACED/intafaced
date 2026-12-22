import { expect, it } from 'vitest';
import { deskCopy } from './copy';

// Catches: the signed-out desk saying "Log in" while the top bar on the same screen says "Sign in"; copy is free text, so no type or lint sees two words for one act.
it('the signed-out desk says Sign in, as the top bar does', () => {
  const { t } = deskCopy.forLocale('en');
  const said = [
    t('Log in to trade'),
    t('Log in to see your orders'),
    t('Log in'),
    t('Fee token signed out', { token: 'INTA', asset: 'BTC' }),
    t('Resting bracket refused body'),
  ];
  expect(said.slice(0, 3)).toEqual(['Sign in to trade', 'Sign in to see your orders.', 'Sign in']);
  for (const text of said) expect(text).not.toMatch(/\blog ?in\b/i);
});
