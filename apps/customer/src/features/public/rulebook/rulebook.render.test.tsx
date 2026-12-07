import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RulebookView } from './RulebookRoom';
import { type Rulebook } from './rulebook-data';

// RC-cex-spot-08 / J-cex-spot-20 #6: the rulebook in force, section by section, with its version and effective time, a
// published future version, and the history. TEST text only.
const TITLES = ['participation', 'matching', 'cancellation', 'settlement', 'liquidation', 'fees', 'market data'];
const sections = (tag: string) => TITLES.map((title) => ({ id: title.replace(' ', '_'), title, body: `TEST ${title} rules for ${tag}.` }));

const published: Rulebook = {
  current: {
    published: true,
    version: 'TEST-v1',
    effectiveAt: '2026-11-06T12:00:00.000Z',
    publishedAt: '2026-11-06T12:00:00.000Z',
    sections: sections('TEST-v1'),
    upcoming: [{ version: 'TEST-v2', effectiveAt: '2026-11-13T12:00:00.000Z' }],
  },
  history: {
    current: 'TEST-v1',
    versions: [
      {
        version: 'TEST-v2',
        status: 'upcoming',
        effectiveAt: '2026-11-13T12:00:00.000Z',
        publishedAt: '2026-11-06T13:00:00.000Z',
        supersedes: 'TEST-v1',
        changedSections: ['fees'],
        sections: sections('TEST-v2'),
      },
      {
        version: 'TEST-v1',
        status: 'current',
        effectiveAt: '2026-11-06T12:00:00.000Z',
        publishedAt: '2026-11-06T12:00:00.000Z',
        supersedes: null,
        changedSections: TITLES.map((t) => t.replace(' ', '_')),
        sections: sections('TEST-v1'),
      },
    ],
  },
};

describe('/rulebook', () => {
  it('renders a section body as escaped text', () => {
    const data: Rulebook = {
      ...published,
      current: {
        ...published.current,
        sections: [{ id: 'fees', title: 'fees', body: '<script>alert(1)</script>' }],
      } as Rulebook['current'],
    };
    const html = renderToString(<RulebookView load={{ status: 'ready', data, asOf: 0 }} />);
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('says no rulebook is published, and shows no rule text, when none is', () => {
    const data: Rulebook = {
      current: { published: false, version: null, rejected: { code: 'matching.rulebook_unpublished' }, upcoming: [] },
      history: { current: null, versions: [] },
    };
    const html = renderToString(<RulebookView load={{ status: 'ready', data, asOf: 0 }} />);
    expect(html).toContain('No trading rulebook is published');
    expect(html).not.toContain('data-section=');
    expect(html).not.toContain('data-rulebook-version');
  });
});
