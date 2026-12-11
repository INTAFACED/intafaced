import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LedgerLookup } from './ledger-lookup';

// intafaced#11987: J-ops-console-02 #6 chose "Transaction id" on the served HTML before React attached; hydration put the
// select back to "Business key", so the "Transaction id" field never appeared. The served form keeps every control disabled
// until React runs it, so the choice can only be made once it counts.
describe('ledger lookup before hydration (J-ops-console-02 #6)', () => {
  it('serves every control inside a disabled fieldset, so no choice or typing is lost before React runs the page', () => {
    const html = renderToStaticMarkup(<LedgerLookup />);
    const open = html.match(/<fieldset[^>]*data-testid="ledger-lookup-controls"[^>]*>/)?.[0];
    expect(open, html.slice(0, 400)).toBeDefined();
    expect(open).toMatch(/\sdisabled=""/);
    const inside = html.slice(html.indexOf(open!), html.lastIndexOf('</fieldset>'));
    expect(inside).toContain('Look up by');
    expect(inside).toContain('<input');
    expect(inside).toContain('Look up</button>');
  });
});
