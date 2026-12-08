import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Fees, notices and status on the desk's kit (issue 13331).
const here = (file: string) => new URL(file, import.meta.url);

describe('the everyday reading rooms draw on the desk kit only', () => {
  it("stands the footer off whatever any public room ends with by the kit's section gap, the frame's rule, never a room list (#13282)", () => {
    const css = readFileSync(here('./public.css'), 'utf8');
    const footer = css.slice(css.indexOf('\n.public-footer {'));
    const body = footer.slice(0, footer.indexOf('}'));
    expect(body).toMatch(/margin-block-start: var\(--lit-gap-section\);/);
    // A list of rooms misses the next room that ends flush, as /security's refusal card does.
    expect(css).not.toMatch(/main:has\(\[data-room=/);
  });
});
