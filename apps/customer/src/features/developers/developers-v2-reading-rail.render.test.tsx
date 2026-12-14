import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SessionProvider } from '../session';
import { DevelopersRoutes } from './DevelopersRoutes';

describe('V2 Developers 760px editorial reading rail (project-state decision PR #4930, project-state decision PR #4936)', () => {
  // Catches: /developers doc routes regressing off the 760px APP reading rail back onto legacy ReadingTemplate or .lt-link markup.
  it('moves DocPage, SectionRoom, and ReadState off ReadingTemplate and @intafaced/ui/lit onto the 760px APP reading rail (project-state decision PR #4930, project-state decision PR #4936)', () => {
    const quickstart = renderToString(
      <SessionProvider>
        <DevelopersRoutes path="/developers/quickstart" />
      </SessionProvider>,
    );
    expect(quickstart).toContain('data-system="app"');
    expect(quickstart).toContain('data-reading-rail="760"');
    expect(quickstart).toContain('app-article');
    expect(quickstart).not.toContain('lt-link');

    const unknown = renderToString(
      <SessionProvider>
        <DevelopersRoutes path="/developers/does-not-exist" />
      </SessionProvider>,
    );
    expect(unknown).toContain('data-system="app"');
    expect(unknown).toContain('data-reading-rail="760"');
  });
});
