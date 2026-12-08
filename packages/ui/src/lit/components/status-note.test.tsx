// StatusNote: where something stands, polite unless it failed.
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StatusNote } from './status-note.js';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe('StatusNote', () => {
  it('a warning stays polite; a failure is an alert', () => {
    expect(html(<StatusNote tone="warn">Held for review</StatusNote>)).toContain('data-tone="warn" role="status"');
    expect(html(<StatusNote tone="error">Could not load</StatusNote>)).toContain('data-tone="error" role="alert"');
  });
});
