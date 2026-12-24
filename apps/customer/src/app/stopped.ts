import { couldNotOpen, rememberNext } from './front';

const OPENED_AGAIN = 'intafaced.front.opened-again';
const ONCE_IN_MS = 60_000;

/** Whether our server gives this browser a page now. A load without that would leave the browser's own error page there. */
const answers = (): Promise<boolean> =>
  fetch('/', { cache: 'no-store', signal: AbortSignal.timeout(5_000) }).then(
    (page) => page.ok,
    () => false,
  );
/** True once a minute: what stops again right after that would load the page for ever. */
function mayStartAgain(): boolean {
  try {
    if (Date.now() - Number(sessionStorage.getItem(OPENED_AGAIN) ?? 0) < ONCE_IN_MS) return false;
    sessionStorage.setItem(OPENED_AGAIN, String(Date.now()));
    return true;
  } catch {
    return false;
  }
}

function button(words: string, press: () => void, quiet = false): HTMLButtonElement {
  const it = document.createElement('button');
  it.type = 'button';
  it.textContent = words;
  it.addEventListener('click', press);
  Object.assign(it.style, {
    minHeight: '44px',
    padding: '0 18px',
    border: quiet ? '1px solid transparent' : '1px solid rgb(247 251 249 / 0.3)',
    borderRadius: '5px',
    background: quiet ? 'transparent' : 'rgb(247 251 249 / 0.08)',
    color: quiet ? 'rgb(214 228 221 / 0.75)' : '#f7fbf9',
    font: 'inherit',
    fontWeight: '550',
    cursor: 'pointer',
  });
  return it;
}

/**
 * A file of the new front didn't come, as after a new version while the page stood open, or a whole screen of it broke. It starts again by itself
 * once. When that doesn't help it says so, and the person decides; the earlier version opens only when they ask for it. This is drawn without React and
 * without a sheet, because those may be what is missing. `step` leads to where they were going, and what stands there now stays until then.
 */
export async function stopped(why: unknown, step?: () => void): Promise<void> {
  reportError(why);
  const open = (): void => {
    step?.();
    location.reload();
  };
  const up = await answers();
  if (up && mayStartAgain()) return open();
  document.getElementById('stopped')?.remove();
  const page = document.createElement('main'),
    says = document.createElement('div'),
    title = document.createElement('h1'),
    words = document.createElement('p'),
    presses = document.createElement('div');
  page.id = 'stopped';
  Object.assign(page.style, {
    position: 'fixed',
    inset: '0',
    zIndex: '2147483647',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '20px',
    padding: '24px',
    overflow: 'auto',
    background: '#0b0f0d',
    color: '#f7fbf9',
    font: '460 14px/20px Inter, system-ui, sans-serif',
    textAlign: 'center',
  });
  says.setAttribute('role', 'alert');
  title.textContent = !navigator.onLine ? 'You are offline' : up ? 'This page stopped' : 'Our server is not answering';
  Object.assign(title.style, { margin: '0 0 6px', fontSize: '17px', lineHeight: '24px', fontWeight: '600' });
  words.textContent = up
    ? 'Something in the app went wrong. What you already sent stays as it is.'
    : 'So this page can’t open right now. What you already sent stays as it is.';
  Object.assign(words.style, { margin: '0', maxWidth: '36ch', color: 'rgb(214 228 221 / 0.75)' });
  Object.assign(presses.style, { display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '8px' });
  const again = button('Try again', open);
  presses.append(again);
  if (step) presses.append(button('Stay here', () => page.remove(), true));
  else {
    if (!/^\/(home\/?)?$/.test(location.pathname)) presses.append(button('Go to Home', () => location.assign('/home'), true));
    presses.append(
      button(
        'Use the earlier version',
        () => {
          // for this one time: the next page asks for the new one again
          rememberNext(false);
          couldNotOpen();
          location.reload();
        },
        true,
      ),
    );
  }
  says.append(title, words);
  page.append(says, presses);
  document.body.append(page);
  again.focus();
}
