// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { signInAt } from './places';

const seen: string[] = [];
vi.mock('./front', () => ({
  begin: () => void seen.push(signInAt(location)),
  comeAlong: () => undefined,
  askFirstChart: () => undefined,
  askFirstHome: () => undefined,
  Front: () => <p>Close position</p>,
}));
vi.mock('./live', () => ({ openPlug: () => ({ plug: {}, door: {} }) }));
vi.mock('./live/rewind-belief', () => ({ attachRewindBelief: () => undefined }));

// Catches: a payment link opened signed out, whose key goes to a server with the way back after the sign-in, and which is gone once they are in.
it('takes a payment link out of the address before the door makes a way back from it', async () => {
  document.body.innerHTML = '<div id="root"></div>';
  const secret = `0x${'ab'.repeat(32)}`;
  history.replaceState(null, '', `/money#pay=example-link-code-97.${secret}`);
  const { open } = await import('./boot');
  open();
  expect(seen).toEqual(['/login?redirect=%2Fmoney']);
  expect(location.href).not.toContain(secret);
  const { cameLink, forgetLink, watchPayLinks } = await import('./live/pay/link');
  const stop = watchPayLinks({ read: () => null, watch: () => () => undefined });
  expect(cameLink.read()?.secret).toBe(secret);
  stop();
  forgetLink();
});

// Catches: the file waiting for the Spanish one, which waits for it in turn, so that nothing was ever drawn for whoever chose Spanish.
it('opens in Spanish for whoever chose it, and only the drawing waits for that', async () => {
  vi.resetModules();
  document.body.innerHTML = '<div id="root"></div>';
  history.replaceState(null, '', '/');
  localStorage.setItem('if.speech', 'es');
  let comes: (it: boolean) => void = () => undefined;
  vi.doMock('./speech/app/follow', () => ({
    speakChosen: () => new Promise<boolean>((go) => (comes = go)),
    followChoice: () => undefined,
  }));
  const { open, standBy } = await import('./boot');
  const waits = standBy(() => undefined);
  waits();
  open();
  expect(document.getElementById('root')!.textContent).toBe('');
  comes(true);
  await vi.waitFor(() => expect(document.getElementById('root')!.textContent).toBe('Close position'));
  localStorage.removeItem('if.speech');
});
