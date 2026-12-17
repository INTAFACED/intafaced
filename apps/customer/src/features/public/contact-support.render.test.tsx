import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestResourceProvider, type Resource } from '../../shared/resource';
import { SessionProvider } from '../session';
import { ContactCard } from './ContactCard';
import { ContactSupport } from './help/ContactSupport';

const emptyChannel = { email: null, phone: null, chatHours: null, replyTime: null };
const reload = () => undefined;
const loadingResult = { resource: { status: 'loading' as const }, reload };
const html = (card = <ContactSupport />, resource: Resource<unknown> = { status: 'ready', data: emptyChannel }) =>
  renderToString(
    <SessionProvider>
      <TestResourceProvider
        value={<T,>(_load: unknown, key: string) =>
          key === 'support-contact-channels' ? { resource: resource as Resource<T>, reload } : loadingResult
        }
      >
        {card}
      </TestResourceProvider>
    </SessionProvider>,
  );
afterEach(() => vi.unstubAllEnvs());

describe('signed out, the contact card offers the guest request form', () => {
  const cards = [
    ['ContactSupport', <ContactSupport />],
    ['ContactSupport (recovery)', <ContactSupport context="recovery" />],
    ['ContactCard', <ContactCard />],
    ['ContactCard (recovery)', <ContactCard context="recovery" />],
  ] as const;
  it.each(cards)('%s links to /support/new and never says a request cannot be opened, with no email set', (_, card) => {
    const page = html(card);
    expect(page).toMatch(/<a [^>]*href="\/support\/new"[^>]*>Send a request without signing in<\/a>/);
    expect(page).not.toMatch(/cannot open one|need a sign-in|belong to a signed-in account/);
    expect(page).toContain('Support email is not set.');
  });
});
