import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { SessionProvider } from '../../session';
import { ChannelCard } from './ChannelCard';
import { buildChannels } from './use-centre';

const html = (node: React.ReactNode) => renderToString(<SessionProvider>{node}</SessionProvider>);
const mute = async () => true;

describe('channel card', () => {
  it('switches the pause switch and the add button off, with the reason, when the platform cannot send email', () => {
    const channels = buildChannels([{ channel: 'email', configured: false, available: false }], [{ channel: 'email', muted: false }], []);
    const page = html(<ChannelCard channel="email" view={channels.email} onMute={mute} onChanged={() => undefined} />);
    expect(page).toContain('Not switched on for this platform');
    expect(page).toContain('Switched off: this way of reaching you is not set up on the platform.');
    expect(page).toContain('Switched off: this channel is not set up on the platform, so a code cannot be sent.');
    const buttons = page.match(/<button\b[^>]*>/g) ?? [];
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) expect(button).toContain('disabled');
  });


});


