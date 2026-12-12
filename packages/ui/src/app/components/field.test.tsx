import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TextAreaField, TextField } from './field.js';

const describedIds = (html: string) => html.match(/aria-describedby="([^"]*)"/)?.[1]?.split(' ') ?? [];
const hintId = (html: string) => html.match(/<small class="app-field__hint" id="([^"]+)"/)?.[1];

describe('app fields', () => {
  // Catches: a field hint drawn but not linked to its input, so a screen reader and toHaveAccessibleDescription lose a rule such as the password one; types and the render record do not read the link.
  it("links the hint to the input's description, beside the caller's own", () => {
    for (const html of [
      renderToString(<TextField label="New password" formName="new-password" hint="At least 12 characters" aria-describedby="problem" />),
      renderToString(<TextAreaField label="What happened" hint="Plain words" aria-describedby="problem" />),
    ]) {
      expect(hintId(html)).toBeTruthy();
      expect(describedIds(html)).toEqual(['problem', hintId(html)]);
    }
    expect(renderToString(<TextField label="Email" />)).not.toContain('aria-describedby');
  });
});
