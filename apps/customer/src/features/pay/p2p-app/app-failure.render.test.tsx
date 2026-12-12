// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { authoredRefusal } from '../../../shared/api';
import { AppFailure } from './parts';

describe('AppFailure, a refusal that asks the person to verify first', () => {
  it('is drawn with the app system note, keeping its words, its link and its marks', () => {
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<AppFailure result={authoredRefusal('forbidden', { key: 'verifyFirst' }, 403)} />);
    const note = host.querySelector('[data-testid="failure"]');
    expect(note?.getAttribute('data-refusal')).toBe('verify');
    expect(note?.getAttribute('role')).toBe('status');
    expect(host.querySelector('[class*="lt-"]')).toBeNull();
    expect(note?.querySelector('.app-note .app-head')?.textContent).toBe('Verify your identity first');
    expect(note?.querySelector('.app-note > p')?.textContent).toBe('Verify your identity to use this.');
    const key = note?.querySelector('a.app-key');
    expect(key?.getAttribute('href')).toBe('/verification');
    expect(key?.textContent).toBe('Verify now');
  });
});
