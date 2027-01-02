export const OPENED_AGAIN = 'intafaced.front.opened-again';
export const ONCE_IN_MS = 60_000;

/** Whether our server gives this browser a page now. A load without that would leave the browser's own error page there. */
export const answers = (): Promise<boolean> =>
  fetch('/', { cache: 'no-store', signal: AbortSignal.timeout(5_000) }).then(
    (page) => page.ok,
    () => false,
  );
/** True once a minute: what stops again right after that would load the page for ever. */
export function mayStartAgain(): boolean {
  try {
    if (Date.now() - Number(sessionStorage.getItem(OPENED_AGAIN) ?? 0) < ONCE_IN_MS) return false;
    sessionStorage.setItem(OPENED_AGAIN, String(Date.now()));
    return true;
  } catch {
    return false;
  }
}

/**
 * A file hangs and nothing has failed: the page starts again once a minute at most, and only while it is still `wanted` when our server has
 * answered. Else what stands there stays. `step` leads to where they were going.
 */
export async function startAgain(wanted: () => boolean, step?: () => void): Promise<void> {
  if (!(await answers()) || !wanted() || !mayStartAgain()) return;
  step?.();
  location.reload();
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
 * A file of the app didn't come, as after a new version while the page stood open, or a whole screen of it broke. It starts again by itself
 * once. When that doesn't help it says so, and the person decides. This is drawn without React and without a sheet, because those may be what is
 * missing. `step` leads to where they were going, and what stands there now stays until then.
 */
export async function stopped(why: unknown, step?: () => void): Promise<void> {
  reportError(why);
  const open = (): void => {
    step?.();
    location.reload();
  };
  const up = await answers();
  if (up && mayStartAgain()) return open();
  showStop(
    !navigator.onLine ? 'You are offline' : up ? 'This page stopped' : 'Our server is not answering',
    up
      ? 'Something in the app went wrong. What you already sent stays as it is.'
      : 'So this page can’t open right now. What you already sent stays as it is.',
    open,
    step ? 'stay' : 'home',
  );
}

/** Check before importing the app. Even getting a storage object can throw when site data is blocked. */
export function siteDataAvailable(): boolean {
  try {
    void window.localStorage.length;
    void window.sessionStorage.length;
    return true;
  } catch {
    // The first frame can already be holding the keyboard for Search.
    window.__ifcKeys?.ends();
    document.getElementById('film-held')?.remove();
    document.querySelector('.opening')?.remove();
    showStop(
      'Site data is blocked',
      'Allow this site to save data in your browser settings, then try again. Orders and payments need site data to work safely.',
      () => location.reload(),
      'retry',
    );
    return false;
  }
}

function showStop(heading: string, detail: string, open: () => void, choice: 'stay' | 'home' | 'retry'): void {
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
  title.textContent = heading;
  Object.assign(title.style, { margin: '0 0 6px', fontSize: '17px', lineHeight: '24px', fontWeight: '600' });
  words.textContent = detail;
  Object.assign(words.style, { margin: '0', maxWidth: '36ch', color: 'rgb(214 228 221 / 0.75)' });
  Object.assign(presses.style, { display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: '8px' });
  const again = button('Try again', open);
  presses.append(again);
  if (choice === 'stay') presses.append(button('Stay here', () => page.remove(), true));
  else if (choice === 'home' && !/^\/(home\/?)?$/.test(location.pathname))
    presses.append(button('Go to Home', () => location.assign('/home'), true));
  says.append(title, words);
  page.append(says, presses);
  document.body.append(page);
  again.focus();
  // Without a line there is nothing to decide: once it is back the page opens by itself, unless they chose to stay.
  if (choice !== 'retry' && !navigator.onLine) addEventListener('online', () => page.isConnected && open(), { once: true });
}
