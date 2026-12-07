import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DisabledAction } from './depth-kit';

describe('depth kit', () => {
  it('renders a control that cannot run as disabled, with its reason beside it', () => {
    const html = renderToStaticMarkup(<DisabledAction label="Register" reason="No endpoint exists" />);
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('No endpoint exists');
  });
});
