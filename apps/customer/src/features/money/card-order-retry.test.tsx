import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TestResourceProvider } from '../../shared/resource';
import { TestSessionProvider } from '../session';
import { CardOrderRoom } from './CardOrder';

const resourceOverride = (_load: unknown, key: string) => ({
  resource: key.endsWith(':holdings')
    ? { status: 'loading' as const }
    : { status: 'failed' as const, failure: { ok: false as const, reason: 'unreachable' as const, message: 'The bank did not answer.' } },
  reload: () => undefined,
});

describe('the card order room when the catalogue cannot be read', () => {
  it("offers 'Try again' as the kit's button, not bare text", () => {
    const html = renderToStaticMarkup(
      <TestSessionProvider value={{ api: { canWrite: () => true }, userId: 'user-1' }}>
        <TestResourceProvider value={resourceOverride as never}>
          <CardOrderRoom />
        </TestResourceProvider>
      </TestSessionProvider>,
    );
    const retry = html.match(/<button[^>]*>Try again<\/button>/)?.[0];
    expect(retry).toBeDefined();
    expect(retry).toContain('lit-button');
    expect(retry).toContain('data-tone="secondary"');
  });
});
