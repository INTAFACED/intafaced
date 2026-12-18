export const BAD_VALUE_SOURCE = String.raw`(?:^|[\s:($€£¥])(?:NaN|undefined|-?Infinity)(?:$|[\s),.%])|\[object Object\]`;
const CRASH_BANNER_SOURCE = String.raw`\b(?:Something went wrong|Unexpected Application Error|Uncaught Error)\b`;
const SESSION_ENDING_SOURCE = String.raw`\b(?:sign|log) ?out\b|\b(?:close|delete|freeze|lock)\b.*\baccount\b`;

export const DESK_PROPERTIES = [
  'no_nan_or_undefined_prices',
  'no_crash_banner',
  'no_horizontal_overflow',
  'non_empty_desk',
  'no_broken_images',
];
export const BOMBADIL_DEFAULT_PROPERTIES = ['noUncaughtExceptions', 'noUnhandledPromiseRejections', 'noHttpErrorCodes', 'noConsoleErrors'];

export function renderBombadilSpec() {
  return `import { always } from "@antithesishq/bombadil";
import { isAction } from "@antithesishq/bombadil/actions";
import { extract, weighted } from "@antithesishq/bombadil/browser";
import { clicks, inputs, navigation, scroll, waitOnce } from "@antithesishq/bombadil/browser/defaults/actions";
export { ${BOMBADIL_DEFAULT_PROPERTIES.join(', ')} } from "@antithesishq/bombadil/browser/defaults/properties";

const BAD_VALUE = new RegExp(${JSON.stringify(BAD_VALUE_SOURCE)});
const CRASH_BANNER = new RegExp(${JSON.stringify(CRASH_BANNER_SOURCE)}, "i");
const SESSION_ENDING = new RegExp(${JSON.stringify(SESSION_ENDING_SOURCE)}, "i");

const bodyText = extract((state) => state.document.body?.innerText ?? "");
const signedInShell = extract((state) => !state.document.querySelector('a[href^="/login"], a[href^="/register"]'));
const overflowPx = extract((state) => {
  const doc = state.document.documentElement;
  return doc ? doc.scrollWidth - state.window.innerWidth : 0;
});
const brokenImages = extract((state) =>
  [...state.document.querySelectorAll("img")]
    .filter((img) => {
      const r = img.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && img.complete && img.naturalWidth === 0;
    })
    .map((img) => img.getAttribute("src") || img.alt || "img"),
);

export const no_nan_or_undefined_prices = always(() => !BAD_VALUE.test(bodyText.current));
export const no_crash_banner = always(() => !CRASH_BANNER.test(bodyText.current));
export const no_horizontal_overflow = always(() => overflowPx.current <= 2);
export const non_empty_desk = always(() => bodyText.current.trim().length >= 20);
export const no_broken_images = always(() => brokenImages.current.length === 0);

const sessionEnding = (action) => {
  if (!isAction(action, "Click")) return false;
  const f = action.Click.fingerprint;
  return SESSION_ENDING.test([f.accessibleName, f.textContent].filter(Boolean).join(" "));
};

export const deskActions = weighted([
  [100, clicks.filter((action) => !sessionEnding(action))],
  [60, inputs],
  [20, scroll],
  [10, navigation],
  [5, waitOnce],
]);
`;
}

export function violationDedupKey(violation) {
  let pathname = '/';
  try {
    pathname = new URL(violation.url).pathname;
  } catch {
    pathname = String(violation.url ?? '/');
  }
  const names = (violation.invariants ?? [])
    .map((x) => x.invariant)
    .sort()
    .join('+');
  return `${names}:${pathname}:${violation.viewport ?? 'unknown'}`;
}
