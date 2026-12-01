import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConsoleControls } from './console-controls';
import { GroupsPanel } from './support-groups-panel';

// J-support-public-12 #5 picked a group, a person and "Add to the group" on the served HTML; hydration put the selects
// back, so "Review membership" stayed disabled (intafaced#11975's journeys run, shard 16). The console serves every
// desk's controls disabled until React runs the page, so a pick can only be made once it counts.
describe('the console serves its controls disabled until React runs the page', () => {
  it('holds a desk served without a gate of its own (the support groups panel) inside a disabled fieldset', () => {
    const html = renderToStaticMarkup(
      <ConsoleControls>
        <GroupsPanel initial={null} />
      </ConsoleControls>,
    );
    const open = html.match(/<fieldset[^>]*data-testid="console-controls"[^>]*>/)?.[0];
    expect(open, html.slice(0, 400)).toBeDefined();
    expect(open).toMatch(/\sdisabled=""/);
    const inside = html.slice(html.indexOf(open!));
    expect(inside).toContain('id="sd-group-user"');
    expect(inside).toContain('Review membership');
  });
});
