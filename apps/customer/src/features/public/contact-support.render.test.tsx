import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SupportContact } from '../more';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

const hook = vi.hoisted(() => ({ value: null as unknown as SupportContact }));
vi.mock('../more', async (original) => {
  const real = await original<typeof import('../more')>();
  return { ...real, useSupportContact: () => hook.value };
});

import { SessionProvider } from '../session';
import { ContactCard } from './ContactCard';
import { ContactSupport } from './help/ContactSupport';

const html = (card = <ContactSupport />) => renderToString(<SessionProvider>{card}</SessionProvider>);
const contact = (over: Partial<SupportContact> = {}): SupportContact => ({
  status: 'ready',
  email: null,
  phone: null,
  chatHours: null,
  ...over,
});
afterEach(() => vi.unstubAllEnvs());

// The beta takes a support request from a signed-out person at /support/new, so the card never says it cannot.
describe('signed out, the contact card offers the guest request form', () => {
  const cards = [
    ['ContactSupport', <ContactSupport />],
    ['ContactSupport (recovery)', <ContactSupport context="recovery" />],
    ['ContactCard', <ContactCard />],
    ['ContactCard (recovery)', <ContactCard context="recovery" />],
  ] as const;
  it.each(cards)('%s links to /support/new and never says a request cannot be opened, with no email set', (_, card) => {
    hook.value = contact();
    const page = html(card);
    expect(page).toMatch(/<a [^>]*href="\/support\/new"[^>]*>Send a request without signing in<\/a>/);
    expect(page).not.toMatch(/cannot open one|need a sign-in|belong to a signed-in account/);
    expect(page).toContain('Support email is not set.');
  });
});
