// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import type { PocketCard } from '../../../plug/rooms/card.ts';
import { useDraft } from './parts.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const card: PocketCard = {
  id: 'c1',
  panTail: '4821',
  status: 'closed',
  perAuthorizationLimit: '100',
  assetId: 'USDC',
  designId: 'dragon',
  replacesCardId: null,
  replacedByCardId: null,
};
describe('the form of a new card', () => {
  it('takes over what the closed card could do, also when that is known only later, and is another card each time', async () => {
    const old = { ...card, purpose: 'My AI', perAuthorizationLimit: '20', onlyMerchant: 'Anthropic' };
    let now!: ReturnType<typeof useDraft>;
    const Form = (p: { at: string; old: PocketCard | null }): null => {
      now = useDraft(p.at, p.old);
      return null;
    };
    const root = createRoot(document.createElement('div')),
      show = (at: string, was: PocketCard | null) => act(async () => root.render(<Form at={at} old={was} />));
    await show('c1', null);
    const id = now.id;
    await show('again/c1', old);
    expect(now.draft).toMatchObject({ name: 'My AI', most: '20', where: { is: 'shop', shop: 'Anthropic' } });
    expect(now.id).not.toBe(id);
    await act(async () => now.set({ most: '50' }));
    await show('again/c1', { ...old });
    expect(now.draft.most).toBe('50');
    await show('new/trip', null);
    expect(now.draft).toMatchObject({ name: 'Trip', where: { is: 'any' } });
    await act(async () => root.unmount());
  });
});
