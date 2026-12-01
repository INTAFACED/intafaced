import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GroupsPanel } from './support-groups-panel';

// intafaced#12001: J-support-public-12 #5 picked a group, a person and "Add to the group" on the served HTML before React
// attached; hydration put the controlled selects back to the form's empty state, so "Review membership" stayed disabled and
// the step timed out. The served panel keeps every control disabled until React runs it, so a pick is only made once it counts.
describe('desk groups panel before hydration (J-support-public-12 #5)', () => {
  it('serves every control inside a disabled fieldset, so no pick is lost before React runs the page', () => {
    const html = renderToStaticMarkup(<GroupsPanel initial={null} />);
    const open = html.match(/<fieldset[^>]*data-testid="groups-panel-controls"[^>]*>/)?.[0];
    expect(open, html.slice(0, 400)).toBeDefined();
    expect(open).toMatch(/\sdisabled=""/);
    const inside = html.slice(html.indexOf(open!), html.lastIndexOf('</fieldset>'));
    expect(inside).toContain('data-testid="groups-panel"');
    expect(inside).toContain('Refresh');
  });
});
