// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { DecimalInput } from './b2-basics.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const css = readFileSync(join(__dirname, '../templates/templates.css'), 'utf8');

let root: Root | null = null;
let host: HTMLElement | null = null;
let sheet: HTMLStyleElement | null = null;

function draw(el: React.ReactElement): HTMLElement {
  sheet = document.createElement('style');
  sheet.textContent = css;
  document.head.append(sheet);
  host = document.createElement('div');
  host.style.inlineSize = '19.6875rem';
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(el));
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  sheet?.remove();
  root = null;
  host = null;
  sheet = null;
});

describe('DecimalInput with a unit in a narrow column', () => {
  it('keeps the unit on the line of its box', () => {
    const page = draw(<DecimalInput label="Quantity" unit="BTC" value="" onValueChange={() => {}} precision={8} />);
    const input = page.querySelector('input')!;
    const unit = page.querySelector('.lt-field-unit')!;
    expect(unit.textContent).toBe('BTC');
    const row = input.closest('.lt-field-row') as HTMLElement;
    expect(row).not.toBeNull();
    expect(unit.parentElement).toBe(row);
    const style = getComputedStyle(row);
    expect(style.display).toBe('flex');
    expect(style.flexWrap).toBe('wrap');
    const box = getComputedStyle(input);
    expect(box.flexBasis).toBe('5.25rem');
    expect((box.minInlineSize || box.minWidth).replace(/\s/g, '')).toBe('min(5.25rem,100%)');
    expect(box.flexGrow).toBe('1');
  });

  it('leaves a field and its one button free to wrap under it', () => {
    const page = draw(
      <div className="lt-field-row">
        <input aria-label="Search" />
        <button type="button">Search</button>
      </div>,
    );
    expect(getComputedStyle(page.querySelector('.lt-field-row')!).flexWrap).toBe('wrap');
  });
});
