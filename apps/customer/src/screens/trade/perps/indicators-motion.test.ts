import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/*
 * The chart's indicators menu (`[data-testid=perps-fly-studies]`, class `lo-indicators`) comes and goes over 100ms on
 * ease-out, cubic-bezier(0, 0, 0.58, 1), as the redesign's does (#14508); the desk's other popovers keep the medium
 * curve. The desk-parity judge reads the movement in a browser; this holds the rule that sets it.
 */
const overlays = readFileSync(join(process.cwd(), 'src/screens/trade/perps/overlays.css'), 'utf8');
const lit = readFileSync(join(process.cwd(), '../../packages/ui/src/lit/lit.css'), 'utf8');

function rule(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} in the stylesheet`).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf('}', start));
}

describe('the indicators menu moves as the redesign does', () => {
  it('opens and leaves on the kit ease, which is ease-out', () => {
    expect(rule(overlays, ':where(.pd) .lo-indicators:is(.lo-menu, [data-leaving])')).toContain(
      'animation-timing-function: var(--lit-ease);',
    );
    expect(lit).toMatch(/--lit-ease: ease-out;/);
  });

  it('keeps the pop over 100ms that every desk menu shares', () => {
    expect(rule(overlays, ':where(.pd) .lo-menu')).toContain('animation: lo-pop var(--if-dur-100)');
    expect(rule(overlays, ':where(.pd) [data-leaving]')).toContain('animation: lo-leave var(--if-dur-100)');
  });
});
