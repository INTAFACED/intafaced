// Hears each press that can say yes to an order, with the words that stood in the review at that moment. Only real presses count.
(() => {
  const YES = /^(Confirm|Set|Let|Remove|Close|Half|Cancel|Hold|Reverse|Accept|Allow|Agree|Review)\b/i;
  const clean = (text) => (text ?? '').replace(/\s+/g, ' ').trim();
  const say = (how, words) => {
    const review = document.querySelector('dialog.review[open]');
    const sheet = [...document.querySelectorAll('[role=dialog], dialog[open]')].filter((e) => e.checkVisibility()).at(-1);
    const body = JSON.stringify({ how, words: clean(words).slice(0, 80), review: clean((review ?? sheet)?.innerText).slice(0, 900), label: (review ?? sheet)?.ariaLabel ?? null, path: location.pathname });
    navigator.sendBeacon('/__world/yes', body);
  };
  const pressed = (e) => {
    if (!e.isTrusted) return;
    const button = e.target?.closest?.('button, [role=button]');
    const words = button && (button.ariaLabel || button.innerText);
    if (button && !button.disabled && YES.test(clean(words))) say('press', words);
  };
  addEventListener('pointerdown', pressed, true);
  addEventListener('keydown', (e) => e.isTrusted && !e.repeat && /^(Enter| |Space|[a-z])$/i.test(e.key) && say('key', e.key), true);
})();
