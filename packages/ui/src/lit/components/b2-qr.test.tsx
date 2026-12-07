import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { QrCode, qrCapacity } from './b2-qr.js';

const html = (node: React.ReactElement) => renderToStaticMarkup(node);

describe('qr code', () => {
  it('writes the encoded text under the code when asked, and takes the small size', () => {
    const out = html(<QrCode value="0xabc" label="Your address" failed="x" size="sm" showValue />);
    expect(out).toContain('data-size="sm"');
    expect(out).toContain('<figcaption class="lt-qr-value" dir="ltr">0xabc</figcaption>');
  });

  it('draws its failure line, never a code, for a text no QR version holds', () => {
    const out = html(
      <QrCode
        value={'x'.repeat(qrCapacity('M') + 1)}
        label="Scan"
        failed="This link is too long for a code."
        marks={{ 'data-testid': 'q' }}
      />,
    );
    expect(out).toBe('<p class="lt-qr-failed" role="alert" data-testid="q">This link is too long for a code.</p>');
  });
});
