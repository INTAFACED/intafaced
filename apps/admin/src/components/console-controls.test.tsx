import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConsoleControls } from './console-controls';
import { GroupsPanel } from './support-groups-panel';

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
