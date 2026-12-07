import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Fees, notices and status on the desk's kit (issue 13331).
const here = (file: string) => new URL(file, import.meta.url);
const OLD = /--(?:color|font|spacing)-[\w-]+|--text-(?:14|15|18)\b|--if-(?!space-|dur-|ease|container-max|gutter)[\w-]+/;

describe('the everyday reading rooms draw on the desk kit only', () => {
  it('keeps no old status sheet: the status room draws on the kit, and nothing loaded the old one', () => {
    expect(existsSync(here('./status-page.css'))).toBe(false);
  });

  it("stands the footer off whatever any public room ends with by the kit's section gap, the frame's rule, never a room list (#13282)", () => {
    const css = readFileSync(here('./public.css'), 'utf8');
    const footer = css.slice(css.indexOf('\n.public-footer {'));
    const body = footer.slice(0, footer.indexOf('}'));
    expect(body).toMatch(/margin-block-start: var\(--lit-gap-section\);/);
    // A list of rooms misses the next room that ends flush, as /security's refusal card does.
    expect(css).not.toMatch(/main:has\(\[data-room=/);
  });
});

// Developer, help and reading pages on the desk's kit (issue 13990): the footer stands inside the app's main for a signed-in
// reader, so its rules read the kit's roles; the fees rooms' retry is the kit's button.
describe("the public footer and the fees rooms' retry are the desk's kit", () => {
  const rules = (css: string, selector: string) =>
    [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .filter(([, sel]) => sel!.split(',').some((s) => s.trim().startsWith(selector)))
      .map(([, , body]) => body!);

  it('reads no old token name in any rule of the public footer', () => {
    const footer = rules(readFileSync(here('./public.css'), 'utf8'), '.public-footer');
    expect(footer.length).toBeGreaterThan(0);
    for (const body of footer) expect(body).not.toMatch(OLD);
  });

  it('draws the retry on /fees and /fees/my-tier with the kit Button, never a raw <button>', () => {
    for (const file of ['./FeesPage.tsx', './MyTierPage.tsx']) {
      const source = readFileSync(here(file), 'utf8');
      expect(source).not.toMatch(/<button[\s>]/);
      expect(source).toMatch(/<Button tone="quiet" onClick=\{load\.retry\}>/);
    }
  });
});
