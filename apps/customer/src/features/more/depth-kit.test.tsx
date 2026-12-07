import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { StatRow } from './depth-kit';

describe('depth kit', () => {
  it('renders stated absences, not zeros', () => {
    const html = renderToStaticMarkup(<StatRow items={[{ label: 'Shares', value: 'Unknown', note: 'Not checked' }]} />);
    expect(html).toContain('Unknown');
    expect(html).toContain('Not checked');
    expect(html).not.toContain('>0<');
  });
});
