import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const shell = read('./shell.css');
const volt = read('./volt.css');
const styles = read('../shared/styles.css');

/** Every rule as its selector (comments dropped) and body; a nested at-rule gives its inner rules. */
function rules(css: string) {
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selector: selector!.replace(/^[\s\S]*;/, '').trim(),
    body: body!,
  }));
}
const declared = (body: string, property: string) => new RegExp(`(?:^|;)\\s*${property}:\\s*([^;]+);`).exec(body)?.[1]?.trim();
const ruleOf = (css: string, test: (selector: string) => boolean) => rules(css).find((r) => test(r.selector))?.body ?? '';

const note = ruleOf(shell, (s) => s === '.room-blocker');
/** The width and gutter the note takes over the room whose frame the selector names. */
const noteFrame = (selector: string) => {
  const body = ruleOf(shell, (s) => s === selector);
  return { max: declared(body, '--room-blocker-max'), gutter: declared(body, '--room-blocker-gutter') };
};

// Issue 13728: on the look gate's 1440 px pictures a blocked room's "Waits for" note ran from 24 px to 24 px while the
// room's content started at about 152 px. The note now takes the width and gutter of the frame of the room under it,
// so its edges sit on the room's content edges at every screen width.
describe("a blocked room's note lines up with the room it names", () => {
  it('puts its edges where a centred frame of that width and gutter puts its content', () => {
    expect(declared(note, 'margin-inline')).toBe(
      'max(var(--room-blocker-gutter), calc((100% - var(--room-blocker-max)) / 2 + var(--room-blocker-gutter)))',
    );
    expect(declared(note, 'box-sizing')).toBe('border-box');
  });

  it("over a room on the kit's page frame, takes that frame's width and gutter", () => {
    const frame = ruleOf(volt, (s) => s.includes('main .lt-room:not(') && !s.includes('data-template'));
    expect(declared(note, '--room-blocker-max')).toBe(declared(frame, 'max-inline-size'));
    expect(declared(note, '--room-blocker-gutter')).toBe(declared(frame, 'padding-inline'));
  });

  it("over a room on PageGrid or a reading or form template, takes the kit's page width and gutter", () => {
    const frame = ruleOf(volt, (s) => s.includes("[data-template='reading']") && s.includes("[data-template='flow']"));
    const over = noteFrame(".room-blocker:has(+ * :is(.lt-page, .lt-room:is([data-template='reading'], [data-template='flow'])))");
    expect(over.max).toBe(declared(frame, 'max-inline-size'));
    expect(over.gutter).toBe(declared(frame, 'padding-inline'));
  });

  it("over a room on the older Page, takes the Page's own width and gutter, at every breakpoint", () => {
    const page = ruleOf(styles, (s) => s === '.page');
    const over = noteFrame('.room-blocker:has(+ * .page)');
    expect(declared(page, 'max-inline-size')).toBe('var(--page-max)');
    expect(declared(page, 'padding-inline')).toBe('var(--page-gutter)');
    expect(over).toEqual({ max: 'var(--page-max)', gutter: 'var(--page-gutter)' });
    // The Page's gutter changes with the screen only through the one variable the note reads.
    for (const { selector, body } of rules(styles)) {
      const gutter = /(^|,)\s*\.page\s*(,|$)/.test(selector) ? declared(body, 'padding-inline') : undefined;
      if (gutter) expect(gutter, selector).toBe('var(--page-gutter)');
    }
  });
});
