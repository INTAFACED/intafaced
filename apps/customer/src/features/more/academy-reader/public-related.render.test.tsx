import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SessionProvider } from '../../session';
import { RelatedItems } from './PublicLessonReader';

const html = (node: React.ReactNode) => renderToStaticMarkup(<SessionProvider>{node}</SessionProvider>);

describe('the signed-out reader’s related items (AC-articles-02, J-academy-01 #6)', () => {
  it('draws no block at all when the service names none', () => {
    expect(html(<RelatedItems rows={[]} />)).toBe('');
  });

  it('draws the Related block with each named item a link to its own address, in order', () => {
    const out = html(
      <RelatedItems
        rows={[
          { slug: 'what-is-a-market', title: 'What is a market' },
          { slug: 'order types', title: 'Order types' },
        ]}
      />,
    );
    expect(out).toContain('Related');
    expect([...out.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => [m[1], m[2]])).toEqual([
      ['/academy/what-is-a-market', 'What is a market'],
      ['/academy/order%20types', 'Order types'],
    ]);
  });
});
