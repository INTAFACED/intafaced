import { describe, expect, it } from 'vitest';
import { TICKET_KB_LOOP_OBSERVED_IN_LIVE_COMPOSE, ticketKbLoopObservedInLiveCompose } from './ticket-kb-loop-observation.js';
import { mountedSupportApp } from './testing/mounted-app.js';
import { composeServiceBlock } from '@intafaced/config/compose';


function supportServiceBlock(source: string): string {
  return composeServiceBlock(source, 'svc-support');
}

describe('ticket+KB loop is not observed in a live compose env', () => {


  it('returns the svc-support block when that block is last in the file', () => {
    const block = ['  svc-support:', '    environment:', '      SERVICE_NAME: svc-support', '    healthcheck: *healthcheck', ''].join('\n');
    const source = `services:\n  svc-edge:\n    image: edge\n${block}`;
    expect(supportServiceBlock(source)).toBe(block);
  });

  it('stops before a later service and keeps a line that starts with Z', () => {
    const block = [
      '  svc-support:',
      '    environment:',
      '      SERVICE_NAME: svc-support',
      '      Z_NOT_A_SERVICE_KEY: kept',
      '    healthcheck: *healthcheck',
      '',
    ].join('\n');
    const source = `${block}  svc-market:\n    image: market\n`;
    expect(supportServiceBlock(source)).toBe(block);
  });

  it('/ready refuses to claim a live compose ticket+KB observation', async () => {
    expect(TICKET_KB_LOOP_OBSERVED_IN_LIVE_COMPOSE).toBe(false);
    const { app, get } = await mountedSupportApp(undefined);
    const ready = await get('/ready');
    expect(ready.body.ticketKbLoopObservedInLiveCompose).toBe(ticketKbLoopObservedInLiveCompose());
    expect(ready.body.ticketKbLoopObservedInLiveCompose).toBe(false);
    await app.close();
  });

});
