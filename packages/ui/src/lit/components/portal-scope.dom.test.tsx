// @vitest-environment happy-dom
/**
 * A room with its own palette (the perp desk's Lime A) names its layer with `PortalContainer`; the kit's overlays opened
 * inside it are drawn there, so they keep the room's colours. Without it they fall back to the page's body.
 */
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { PortalContainer } from '../../components/portal-container.js';
import { Popover, PopoverContent, PopoverTrigger, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './b2-controls.js';
import { Menu } from './controls.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

function Scoped({ scoped, children }: { scoped: boolean; children: React.ReactNode }) {
  const layer = React.useRef<HTMLDivElement | null>(null);
  return (
    <div data-palette="scope">
      <div ref={layer} data-testid="layer" />
      {scoped ? <PortalContainer container={layer}>{children}</PortalContainer> : children}
    </div>
  );
}

function draw(el: React.ReactElement) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(el));
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  document.body.innerHTML = '';
});

const inLayer = (selector: string) => document.querySelector(selector)?.closest('[data-testid="layer"]') !== null;

describe('the kit’s overlays inside a PortalContainer', () => {
  for (const scoped of [true, false]) {
    it(`a Popover is drawn ${scoped ? 'in the named layer' : 'in the page’s body'}`, () => {
      draw(
        <Scoped scoped={scoped}>
          <Popover defaultOpen>
            <PopoverTrigger>Open</PopoverTrigger>
            <PopoverContent aria-label="Templates">list</PopoverContent>
          </Popover>
        </Scoped>,
      );
      expect(document.querySelector('[aria-label="Templates"]')).not.toBeNull();
      expect(inLayer('[aria-label="Templates"]')).toBe(scoped);
    });
  }

  it('a Tooltip is drawn in the named layer', () => {
    draw(
      <Scoped scoped>
        <TooltipProvider>
          <Tooltip defaultOpen>
            <TooltipTrigger>Hint</TooltipTrigger>
            <TooltipContent data-testid="tip">words</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </Scoped>,
    );
    expect(document.querySelector('[data-testid="tip"]')).not.toBeNull();
    expect(inLayer('[data-testid="tip"]')).toBe(true);
  });

  it('a Menu is drawn in the named layer when it names no container of its own', () => {
    draw(
      <Scoped scoped>
        <Menu label="More" testId="more" items={[{ key: 'a', label: 'A', onSelect: () => {} }]} />
      </Scoped>,
    );
    act(() => document.querySelector<HTMLButtonElement>('[data-testid="more"]')!.click());
    expect(document.querySelector('.lt-menu')).not.toBeNull();
    expect(inLayer('.lt-menu')).toBe(true);
  });
});
