import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { RecordStamp } from './actions';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));

// The record-stamp section's own heading and its request form's heading must not read the same words twice in a row.
describe('record a stamp: one heading, not two of the same words', () => {
  it('the request form names what it asks for, not the section title again', () => {
    const html = renderToStaticMarkup(<RecordStamp userId="TEST-founder" />);
    const headings = [...html.matchAll(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/g)].map((m) => m[1]);
    expect(headings[0]).toBe('Record a stamp');
    expect(new Set(headings).size).toBe(headings.length);
  });
});
