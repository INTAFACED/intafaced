import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Fees, notices and status on the desk's kit (issue 13331).
const here = (file: string) => new URL(file, import.meta.url);
const OLD = /--(?:color|font|spacing)-[\w-]+|--text-(?:14|15|18)\b|--if-(?!space-|dur-|ease|container-max|gutter)[\w-]+/;

describe('the everyday reading rooms draw on the desk kit only', () => {
  it('keeps no old status sheet: the status room draws on the kit, and nothing loaded the old one', () => {
    expect(existsSync(here('./status-page.css'))).toBe(false);
  });

  it("stands the last panel of /fees, /fees/my-tier, /status and /notice off the footer by the kit's section gap", () => {
    const css = readFileSync(here('./public.css'), 'utf8');
    const rule = css.slice(css.indexOf("main:has([data-room='fees']"));
    const body = rule.slice(0, rule.indexOf('}'));
    for (const room of ['fees', 'my-tier', 'status', 'notice']) expect(body).toContain(`[data-room='${room}']`);
    expect(body).toMatch(/padding-block-end: var\(--lit-gap-section\);/);
    expect(body).not.toMatch(OLD);
  });
});
