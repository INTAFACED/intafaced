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
      if (said.ok) {
        window.__truth = await said.json();
        // What was open in the last five seconds. The desk reads every two, and an order that fills a little each second is never quite the same there.
        window.__open = [...(window.__open ?? []), window.__truth].filter((one) => one.at > window.__truth.at - 5000);
      }
    } catch {}
    setTimeout(ask, 300);
  };
  void ask();
  // What is painted on a chart is no text on the page. Which words were painted, and when last: a level somebody drew says its name there.
  if (sessionStorage.getItem('two people')) {
    const painted = (window.__painted = new Map());
    const paint = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (words, ...at) {
      if (painted.size > 600) painted.clear();
      painted.set(String(words), Date.now());
      return paint.call(this, words, ...at);
    };
  }
  const clean = (text) => (text ?? '').replace(/\s+/g, ' ').trim();
  const seen = (what) => [...document.querySelectorAll(what)].filter((e) => e.checkVisibility());
  const open = () =>
    seen('dialog.review[open]')[0] ??
    seen('.sh.on').findLast((e) => e.querySelector('.hold-box')) ??
    seen('[role=dialog], dialog[open]').at(-1) ??
    null;
  const say = (how, words, instead = null, from = null) => {
    const review = instead === null ? (from ?? open()) : null;
    const said = {
      how,
      words: clean(words).slice(0, 80),
      review: instead ?? clean(review?.innerText).slice(0, 900),
      label: review?.ariaLabel ?? null,
      path: location.pathname,
    };
    navigator.sendBeacon('/__world/yes', JSON.stringify(said));
  };
  // The button of a review says yes at once. Close and Half on a trade only open a review, unless they are held: then the hold is the yes.
  const HELD = 450;
  // On the phone nothing but a hold sends (HOLD in base/use-hold.ts), a little less than it takes.
  const THUMB = 600;
  const HOLDS = 650;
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
    if (hold) {
      const full = () =>
        say(
          'hold',
          /Hold to\b.*/.exec(clean(hold.querySelector('span')?.innerText))?.[0] ?? words,
          null,
          hold.closest('.m-form.review, .f-go'),
        );
      // With one-click trading on the phone it stands on the order page itself, and what goes stands right over it.
      // After a question of the app it takes longer than that, and the button fills as slowly.
      holding = setTimeout(() => {
        const more = (parseFloat(hold.querySelector('i')?.style.transitionDuration) || 0) - HOLDS;
        if (more > 0) holding = setTimeout(full, more);
        else full();
      }, THUMB);
      // The key of a review that sets or moves a stop names what it does, without the word Confirm: "Set BTC stop to 60,071".
    } else if (
      /^Confirm\b/.test(words) ||
      (/^(Set|Move|Change|Remove|Cancel)\b/.test(words) && e.target.closest('dialog.review[open] .confirmFoot button.primary'))
    )
      say('press', words);
    else if (/^(Close|Half|Hold|Reverse)\b/.test(words)) holding = setTimeout(() => say('hold', words), HELD);
  };
  addEventListener('pointerdown', pressed, true);
  // With one-click trading on, one press sends without a review, and only where the desk says so at that moment: on a row of the book under its line, on the
  // ticket's own key and on the key beside a price in the chart. The second press of a double one sends nothing. The line of the book can still name the
  // amount at another row, so a row is a yes to the side and the coin alone.
  const ORDER = /^(Buy|Sell|Close)(?: now)? [\d.,]+ (\S+)/;
  addEventListener(
    'click',
    (e) => {
      if (!e.isTrusted || e.detail > 1) return;
      const row = e.detail === 1 && e.target?.closest?.('.depth [data-price]');
      const line = row && seen('.oneClick.book.goes').find((one) => one.parentElement.contains(row));
      const key = e.target?.closest?.('.oneClickHere button, form[aria-label^="Order for"] button[type=submit]');
      const sends = line
        ? line.querySelector('span')
        : key &&
            !key.disabled &&
            (e.detail === 1 || document.activeElement === key) &&
            (key.closest('.oneClickHere') || / now$/.test(clean(key.innerText)))
          ? key
          : null;
      const [order, way, coin] = ORDER.exec(clean(sends?.innerText)) ?? [];
      // A transfer that waited for the person goes on with a press of its own.
      const waits = e.target?.closest?.('.m-wait .m-act:not([aria-disabled=true])');
      if (waits) say('press', waits.innerText, null, waits.closest('.m-wait'));
      const goesOn = e.target?.closest?.('.sh.on[data-page=move] button.go:not([aria-disabled=true])');
      if (goesOn) say('press', goesOn.innerText, null, goesOn.closest('.sh'));
      // The price, the stop and the target stand beside the key and not on it: over the ticket's, and under the one in the chart.
      const beside = key?.closest('.oneClickHere') ?? key?.closest('form')?.querySelector('.oneClick:not(.book) > span');
      if (order)
        say('once', `${line ? 'One row' : 'One press'}: ${order}`, line ? `${way} ${coin}` : `${order} · ${clean(beside?.innerText)}`);
    },
    true,
  );
  for (const end of ['pointerup', 'pointercancel']) addEventListener(end, () => clearTimeout(holding), true);
  addEventListener(
    'keydown',
    (e) => {
      if (!e.isTrusted || e.repeat || !/^(Enter| )$/.test(e.key)) return;
      if (/^Confirm\b/.test(wordsOf(e)) || seen('dialog.review[open]').length) say('key', `Confirm by ${e.key === ' ' ? 'Space' : e.key}`);
    },
    true,
  );
  // Every wait on the page and since when. Looked at four times a second: one that ends and begins anew between two steps of the robot is two waits.
  let waited = {};
  window.__waits = () => {
    const words =
      clean(document.body?.innerText).match(/\b(?:Loading|Reading|Checking|Waiting for|Opening|Sending)[^.…]{0,40}…(?: –)?/g) ?? [];
    return (waited = Object.fromEntries(words.map((one) => [one, waited[one] ?? Date.now()])));
  };
  setInterval(window.__waits, 250);
})();
