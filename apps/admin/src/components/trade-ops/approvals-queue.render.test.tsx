import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ApprovalsQueue } from './approvals-queue';

// The space the pending list holds in every state, so its landing never moves the money form below it.
const reserved = (html: string) => html.match(/data-approvals-pending="([a-z]+)" class="([^"]*)"/);

describe('Approvals queue: the pending list never moves the approve form (#7538)', () => {
  it('server-renders the list as a loading state in its fixed space, above the form', () => {
    const html = renderToStaticMarkup(<ApprovalsQueue sessionUserId="op-1" />);
    const r = reserved(html);
    expect(r?.[1]).toBe('loading');
    expect(r?.[2]).toContain('h-72');
    expect(html).toContain('Loading the approvals waiting for you');
    expect(html.indexOf('data-approvals-pending')).toBeLessThan(html.indexOf('Approval id'));
  });
});
