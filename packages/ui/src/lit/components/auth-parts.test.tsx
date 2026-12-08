import { describe, expect, it } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RadioTrack } from '../index.js';

const html = (n: React.ReactElement) => renderToStaticMarkup(n);

describe('sign-up parts', () => {
  it('checks the controlled answer only', () => {
    const out = html(
      <RadioTrack
        name="channel"
        value="email"
        options={[
          { value: 'email', label: 'Email' },
          { value: 'phone', label: 'Phone' },
        ]}
      />,
    );
    expect(out.match(/checked=""/g)).toHaveLength(1);
    expect(out).toMatch(/<input [^>]*value="email"[^>]*checked=""|<input [^>]*checked=""[^>]*value="email"/);
  });
});
