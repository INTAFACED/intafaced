// Payee: the person found, drawn only from what the lookup gave.
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Payee } from './payee.js';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe('Payee', () => {
  it('shows only what the lookup gave: no name, no badge and no tick are drawn as nothing, never guessed', () => {
    const out = html(<Payee face="@ana" handle="@ana" />);
    expect(out).toContain('<span data-part="face" aria-hidden="true">A</span>');
    expect(out).not.toContain('data-part="name"');
    expect(out).not.toContain('data-part="badge"');
    expect(out).not.toContain('data-part="tick"');
    expect(out).not.toContain('data-confirmed');
  });
});
