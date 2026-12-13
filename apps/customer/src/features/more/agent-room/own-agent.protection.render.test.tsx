// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { ProtectionCheck } = await import('./own-agent');

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('the protection check', () => {
  // Catches: a finding printing its setting name (agents.spend.cap_unset) to the customer beside its sentence.
  it('says each finding in words and keeps its code only in the page data', async () => {
    const agent = { findings: [{ code: 'agents.spend.cap_unset', blocksPublishing: true }] };
    await act(async () => root.render(<ProtectionCheck agent={agent as never} />));
    const item = host.querySelector('li');
    expect(item, host.innerHTML).not.toBeNull();
    expect(item!.getAttribute('data-code')).toBe('agents.spend.cap_unset');
    expect(item!.textContent).toContain('No spend cap per session');
    expect(item!.textContent).toContain('Blocks publishing');
    expect(host.textContent).not.toMatch(/agents\.|_unset/);
  });
});
