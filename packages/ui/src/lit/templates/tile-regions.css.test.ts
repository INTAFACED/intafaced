import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Comments go first, so a brace inside one can't split a rule.
const css = readFileSync(fileURLToPath(new URL('./templates.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(([, selector, body]) => ({
  selectors: selector!.split(',').map((s) => s.replace(/\s+/g, ' ').trim()),
  body: body!,
}));
const ruleFor = (selector: string) => rules.find(({ selectors }) => selectors.includes(selector))?.body ?? '';
// A rule whose selector list names every part given (a list may hold `:not(a, b)`, so it is not split on commas).
const ruleNaming = (...parts: string[]) =>
  rules.find(({ selectors }) => parts.every((part) => selectors.join(', ').includes(part)))?.body ?? '';

// Issue 14306: on the beta, Activity and Notifications kept a 1px line round every region and a bordered error card
// inside the Notifications panel, though their `main` asks for the desk's flat tiles (`data-panels="tiles"`). The
// region's line is `--lit-line`, which tile mode does not clear, so a board of tiles draws it in the rim's role.
describe('a region on a board of tiles (#14306)', () => {
  it('draws its edge in the rim role, which tile mode clears', () => {
    expect(ruleFor("[data-panels='tiles'] .lt-region")).toMatch(/border-color\s*:\s*var\(--lit-solid-rim\)/);
  });
  it('draws a failed read inside it as a line, not a card in a card', () => {
    const body = ruleNaming("[data-panels='tiles'] .lt-region:not([data-holds-state]) .lt-refusal");
    expect(body).toMatch(/border\s*:\s*0/);
    expect(body).toMatch(/background\s*:\s*none/);
  });
});
