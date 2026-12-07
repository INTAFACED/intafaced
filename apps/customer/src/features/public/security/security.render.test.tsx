import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SECURITY_PROTECTIONS } from '@intafaced/contracts/notify-security-page-procedures';
import { SecurityView } from './SecurityRoom';
import { securityCopy } from './security-copy';
import type { SecurityPage } from './security-data';

// the Security page shows a protection's line only while svc-notify answers it, which is only while its live
// check passes. Each line here is checked hidden when its check is red or missing (left out of the answer) and shown
// when it is green (in the answer), with its exact wording.
const words = securityCopy.forLocale('en');
const LINES = {
  'tls-inbound': 'Connections to INTAFACED use hybrid post-quantum key exchange (X25519MLKEM768)',
  'tls-outbound': 'Our servers’ connections to the venue and partners use it too',
  'passkeys-mldsa': 'Post-quantum passkeys (ML-DSA) are accepted',
  'sensitive-actions-hybrid': 'Sensitive account actions carry a hybrid post-quantum signature',
  'pq-account-withdrawal': 'Post-quantum account: moving money out needs a post-quantum (SLH-DSA, FIPS 205) signature',
} as const;
const CHECKED = '2026-12-04T11:00:00.000Z';
const render = (page: SecurityPage) => renderToString(<SecurityView load={{ status: 'ready', data: page, asOf: 0 }} />);
const escaped = (text: string) => renderToString(<>{text}</>);
const ALL = SECURITY_PROTECTIONS.map((p) => p.id);

describe('/security', () => {
  it('words each protection exactly as agreed', () => {
    for (const id of ALL) expect(words.t(id)).toBe(LINES[id]);
  });

  for (const id of ALL) {
    it(`${id}: shown while its check is green, hidden while it is red or missing`, () => {
      const green = render({ protections: [{ id, checkedAt: CHECKED }] });
      expect(green).toContain(`data-protection="${id}"`);
      expect(green).toContain(escaped(LINES[id]));
      expect(green).toContain(`dateTime="${CHECKED}"`);

      const others = ALL.filter((other) => other !== id).map((other) => ({ id: other, checkedAt: CHECKED }));
      const red = render({ protections: others });
      expect(red).not.toContain(`data-protection="${id}"`);
      expect(red).not.toContain(escaped(LINES[id]));
      for (const other of others) expect(red).toContain(`data-protection="${other.id}"`);
    });
  }

  it('says testnet until audited beside the post-quantum account line', () => {
    expect(render({ protections: [{ id: 'pq-account-withdrawal', checkedAt: CHECKED }] })).toContain('Testnet until audited.');
    expect(render({ protections: [{ id: 'tls-inbound', checkedAt: CHECKED }] })).not.toContain('Testnet until audited.');
  });

  it('lists nothing and says so when no check passes', () => {
    const html = render({ protections: [] });
    expect(html).not.toContain('data-protection=');
    expect(html).toContain('No protection is listed right now');
    for (const id of ALL) expect(html).not.toContain(escaped(LINES[id]));
  });

  it('while the page is off, shows none of its public text', () => {
    const html = renderToString(<SecurityView load={{ status: 'refused', code: 'notify.security_page_off' }} />);
    expect(html).toContain('data-published="false"');
    expect(html).toContain('This page is not published');
    expect(html).not.toContain('post-quantum');
    for (const id of ALL) expect(html).not.toContain(escaped(LINES[id]));
  });

  it('when it cannot load, claims nothing and offers to try again', () => {
    const html = renderToString(<SecurityView load={{ status: 'error', retry: () => undefined }} />);
    expect(html).toContain('Couldn’t load this page');
    expect(html).not.toContain('data-protection=');
  });

  it('never uses words the page must not say', () => {
    const html = [
      render({ protections: ALL.map((id) => ({ id, checkedAt: CHECKED })) }),
      render({ protections: [] }),
      renderToString(<SecurityView load={{ status: 'refused', code: 'notify.security_page_off' }} />),
    ]
      .join(' ')
      .toLowerCase();
    for (const banned of ['quantum-proof', 'quantum-safe', 'unhackable', 'move your funds', 'move funds'])
      expect(html).not.toContain(banned);
  });
});
