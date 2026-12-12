// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BackupCard, useBackupReminder } from './BackupReminder';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const world = vi.hoisted(() => ({ wallet: null as string | null, fills: [] as unknown[] }));
vi.mock('../../protocol', () => ({ useEmbeddedWalletAddress: () => world.wallet }));
vi.mock('../../session', () => ({ useSession: () => ({ api: {}, userId: 'u1' }) }));
vi.mock('../../trade', () => ({ venueApi: () => ({ fills: async () => ({ ok: true, data: { value: world.fills } }) }) }));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  world.wallet = '0x1111111111111111111111111111111111111111';
  world.fills = [];
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
function Reminder() {
  const backup = useBackupReminder();
  return backup.state === 'due' ? <BackupCard backup={backup} /> : null;
}
async function shown() {
  root = createRoot(host);
  await act(async () => root.render(<Reminder />));
  return host.querySelector('[data-testid="home-backup"]');
}

it('says nothing before the first trade', async () => {
  expect(await shown()).toBeNull();
});
it('says nothing to a person with no INTAFACED wallet', async () => {
  world.wallet = null;
  world.fills = [{}];
  expect(await shown()).toBeNull();
});
it('after the first trade it opens the wallet room, and opening it puts it away, as Later did (project-state decision PR #4839)', async () => {
  world.fills = [{}];
  expect((await shown())?.querySelector('a')?.getAttribute('href')).toBe('/wallet/embedded');
  await act(async () => host.querySelector('a')!.click());
  expect(host.querySelector('[data-testid="home-backup"]')).toBeNull();
  act(() => root.unmount());
  expect(await shown()).toBeNull();
});
