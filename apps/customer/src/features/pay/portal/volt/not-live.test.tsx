import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NotLive } from './parts';

describe('NotLive', () => {
  it("is the kit's parked card, its title drawn as a heading apart from its words", () => {
    const html = renderToStaticMarkup(
      <NotLive reason="Document checks are not connected here" title="Documents" needs="document check provider">
        Uploading documents isn’t open.
      </NotLive>,
    );
    expect(html).toMatch(/<section data-testid="pfo-soon" class="lt-refusal" data-refusal="parked"/);
    expect(html).toContain('<h3 class="lt-refusal-title">Documents</h3>');
    expect(html).toContain('<p class="lt-refusal-body">Uploading documents isn’t open.</p>');
  });
});
