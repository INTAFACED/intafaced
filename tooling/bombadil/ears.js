// Hears each press that says yes to an order, with the words that stood in the review at that moment. Only real presses count.
// It also keeps what the exchange holds beside the page, a few times a second: a rule can't ask for it itself, as Bombadil holds the page still then.
(() => {
  // Bombadil only says "Object" of a promise that failed: what it was stands here.
  addEventListener('unhandledrejection', ({ reason }) => {
    window.__rejected = `${reason?.message ?? JSON.stringify(reason)} ${reason?.stack ?? ''}`.slice(0, 900);
  });
  const ask = async () => {
    try {
      const said = await fetch('/__world/truth', { cache: 'no-store' });
      if (said.ok) window.__truth = await said.json();
    } catch {}
    setTimeout(ask, 300);
  };
  void ask();
  const clean = (text) => (text ?? '').replace(/\s+/g, ' ').trim();
  const seen = (what) => [...document.querySelectorAll(what)].filter((e) => e.checkVisibility());
  const open = () =>
    seen('dialog.review[open]')[0] ??
    seen('.sh.on').findLast((e) => e.querySelector('.hold-box')) ??
    seen('[role=dialog], dialog[open]').at(-1) ??
    null;
  const say = (how, words) => {
    const review = open();
    const said = {
      how,
      words: clean(words).slice(0, 80),
      review: clean(review?.innerText).slice(0, 900),
      label: review?.ariaLabel ?? null,
      path: location.pathname,
    };
    navigator.sendBeacon('/__world/yes', JSON.stringify(said));
  };
  // The button of a review says yes at once. Close and Half on a trade only open a review, unless they are held: then the hold is the yes.
  const HELD = 450;
  // On the phone nothing but a hold sends (HOLD in base/use-hold.ts), a little less than it takes.
  const THUMB = 600;
  let holding = 0;
  const wordsOf = (e) => {
    const button = e.target?.closest?.('button, [role=button]');
    return button && !button.disabled ? clean(button.ariaLabel || button.innerText) : '';
  };
  const pressed = (e) => {
    if (!e.isTrusted) return;
    const words = wordsOf(e);
    // The button of a hold also speaks of the hold before it ("Not sent.", "Keep holding until it is full"). What it is for stands on it while it is held.
    const hold = e.target?.closest?.('button.hold:not([aria-disabled=true])');
    if (hold)
      holding = setTimeout(() => say('hold', /Hold to\b.*/.exec(clean(hold.querySelector('span')?.innerText))?.[0] ?? words), THUMB);
    else if (/^Confirm\b/.test(words)) say('press', words);
    else if (/^(Close|Half|Hold|Reverse)\b/.test(words)) holding = setTimeout(() => say('hold', words), HELD);
    else if (/^(Bid|Ask) · /.test(words)) say('book', words);
  };
  addEventListener('pointerdown', pressed, true);
  for (const end of ['pointerup', 'pointercancel']) addEventListener(end, () => clearTimeout(holding), true);
  addEventListener(
    'keydown',
    (e) => {
      if (!e.isTrusted || e.repeat || !/^(Enter| )$/.test(e.key)) return;
      if (/^Confirm\b/.test(wordsOf(e)) || seen('dialog.review[open]').length) say('key', `Confirm by ${e.key === ' ' ? 'Space' : e.key}`);
    },
    true,
  );
})();
