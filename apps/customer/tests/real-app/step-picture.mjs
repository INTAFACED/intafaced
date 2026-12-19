/** What the page has open, read in the page: a menu, list box, tooltip or popover ('popup'), a dialog that is not modal
 *  ('dialog'), a modal one ('modal'), or 'nothing'. */
function whatIsOpen() {
  const shown = (el) => (el.checkVisibility ? el.checkVisibility() : el.getClientRects().length > 0);
  const popupOpen = (el) => {
    try {
      return el.matches(':popover-open');
    } catch {
      return false;
    }
  };
  const popup =
    [
      ...document.querySelectorAll(
        '[role="menu"], [role="listbox"], [role="tooltip"], [aria-haspopup][aria-expanded="true"], [role="combobox"][aria-expanded="true"]',
      ),
    ].some(shown) || [...document.querySelectorAll('[popover]')].some(popupOpen);
  if (popup) return 'popup';
  const modal = (el) => el.matches('dialog:modal, [aria-modal="true"]');
  const dialogs = [...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')].filter(shown);
  if (dialogs.length === 0) return 'nothing';
  return dialogs.every(modal) ? 'modal' : 'dialog';
}

/** Asks the page. waitForFunction, not evaluate, for its timeout: a call held by an open browser dialog (alert, confirm)
 *  gives up after waitMs, and the picture is taken as the page stands. */
const ask = async (page, read, arg, waitMs) => (await page.waitForFunction(read, arg, { timeout: waitMs })).jsonValue();

/**
 * Readies a page for its step picture (journey.mjs `stepPicture`): from the top of the page, with no link or button focused.
 * A whole-page picture of a scrolled page draws the bar that stays at the top (and the TEST banner) over the content at the
 * scroll height, and a focused skip link shows over the page; the proof reader then reads the picture BROKEN.
 *
 * It leaves the page as it is when that would change the state the step ends on: while a menu, list box, tooltip, popover,
 * open popup or dialog that is not modal is showing (each may close on blur or on scroll); under a modal dialog it scrolls the
 * window but moves no focus. It scrolls only the window: a panel scrolled inside its own container keeps its place.
 * Returns what it did, for its test and the step's own annotation. Never throws: a picture never fails a test.
 */
export async function fromTop(page, waitMs = 5000) {
  try {
    // A menu, list box, tooltip or popover may close on blur or on scroll, so the page is left as it is. A modal dialog
    // stays open while the window scrolls behind it, so the page still goes to the top, with focus left in the dialog.
    const open = await ask(page, whatIsOpen, null, waitMs);
    if (open === 'popup' || open === 'dialog') return 'kept: something open';
    return await ask(
      page,
      async (inDialog) => {
        // Nothing keeps focus outside a dialog, a form field neither: the whole-page capture brings a focused field back into
        // view, and J-wallet-05 #1's picture showed the page scrolled to its address field after readying had scrolled to the
        // top ("scrolled", run 45175298497).
        const focused = document.activeElement;
        if (!inDialog && focused instanceof HTMLElement && focused !== document.body) focused.blur();
        const atTop = () => window.scrollX === 0 && window.scrollY === 0;
        if (atTop()) return inDialog ? 'at top, dialog kept open' : 'at top';
        // Let the page answer the scroll (a bar that changes on scroll, a frame drawn) before the picture; a page that
        // scrolls itself back (an effect that brings a section into view) is taken to the top again, up to three times.
        for (let tries = 0; tries < 3; tries += 1) {
          window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
          // Ten frames, about 160 ms: room for an effect that answers the scroll to run.
          for (let frames = 0; frames < 10; frames += 1) await new Promise((frame) => requestAnimationFrame(frame));
          if (atTop())
            return `${tries === 0 ? 'scrolled' : 'scrolled again: the page scrolled itself back'}${inDialog ? ', dialog kept open' : ''}`;
        }
        return `left at ${window.scrollY}: the page keeps scrolling itself back`;
      },
      open === 'modal',
      waitMs,
    );
  } catch {
    return 'not readied';
  }
}

/**
 * Takes the step picture: the whole page, with every animation that ends drawn at its end. The top bar's dropdown fades in
 * from opacity 0 (shell.css tb-pop), and Chromium's whole-page capture drew it part-way, the page's text through its rows,
 * while the window showed it whole (J-home-ia-02 #1, issue 11232, run 46084497896). One that runs for ever (a loading
 * shimmer) is drawn at its start.
 *
 * While something is open, the window alone. Chromium takes a picture taller than the window by passing the page through a
 * window 1 pixel wide; a page busy enough to draw itself in that moment drops what it shows on wide screens only, and the
 * open Notifications panel was gone from the picture and from the test (J-agents-05 #4, issue 15381, run 48979658720).
 * What is open is in the window, and it is what the step shows.
 */
export async function takePicture(page, options = {}) {
  const open = await ask(page, whatIsOpen, null, 5000).catch(() => 'nothing');
  return page.screenshot({ ...options, fullPage: open === 'nothing', animations: 'disabled' });
}

/** A link's one-time part (a reset link's token, an invite), in the page's own address or in a link on it. */
const LINK_SECRET = /([?&#](?:token|code|key|secret|invite)=)[^&#\s"']+/gi;

/** The page's title and what its password fields hold, read in the page. */
const titleAndTyped = () => ({
  title: document.title,
  typed: [...document.querySelectorAll('input[type="password"]')].map((field) => field.value),
});

/**
 * The page as text, for a reviewer that reads no pictures: its address, window and title, then its accessibility tree.
 * It says no more than the picture does. Playwright writes a password field's value into the tree where the picture draws
 * dots, so each such value is hidden, and so is a link's one-time part. Throws when the page doesn't answer in time: 1 s
 * for the title (asked here, since page.title() has no limit) and waitMs for the tree.
 */
export async function pageText(page, waitMs = 3000) {
  const { title, typed } = await ask(page, titleAndTyped, null, 1000);
  const tree = await page.locator('body').ariaSnapshot({ timeout: waitMs });
  const size = page.viewportSize();
  let text = `url: ${page.url()}\nviewport: ${size ? `${size.width}x${size.height}` : 'none'}\ntitle: ${title}\n\n${tree}\n`;
  // As typed, and as the tree may write it: white space joined, and escaped inside quotes.
  const forms = typed.flatMap((v) => [v, v.trim().replace(/\s+/g, ' ')]).flatMap((v) => [v, JSON.stringify(v).slice(1, -1)]);
  for (const form of forms.filter((v) => v.trim()).sort((a, b) => b.length - a.length)) text = text.replaceAll(form, '(hidden)');
  return text.replace(LINK_SECRET, '$1(hidden)');
}
