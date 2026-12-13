const BAD_VALUE_RE = /(?:^|[\s:($€£¥])(?:NaN|undefined|-?Infinity)(?:$|[\s),.%])|\[object Object\]/;
const CRASH_BANNER_RE = /\b(Something went wrong|Unexpected Application Error|Uncaught Error)\b/i;

function checkRenderedText(text) {
  const sample = String(text ?? '');
  const violations = [];
  if (sample.trim().length < 20) {
    violations.push({
      invariant: 'noFrozenUi',
      detail: `Rendered document body text is nearly empty (${sample.trim().length} chars)`,
    });
  }
  const bad = BAD_VALUE_RE.exec(sample);
  if (bad) {
    const start = Math.max(0, bad.index - 30);
    const snippet = sample
      .slice(start, bad.index + bad[0].length + 30)
      .replace(/\s+/g, ' ')
      .trim();
    violations.push({
      invariant: 'noNaNOrUndefinedPrices',
      detail: `Rendered invalid numeric/object token "${bad[0].trim()}" near "${snippet}"`,
    });
  }
  const crash = CRASH_BANNER_RE.exec(sample);
  if (crash) {
    violations.push({
      invariant: 'noUncaughtErrors',
      detail: `Error boundary banner visible: "${crash[0]}"`,
    });
  }
  return violations;
}

function checkLayoutMetrics({ scrollWidth, innerWidth, rafDeltaMs, uncaughtErrors, brokenImages }) {
  const violations = [];
  if (Array.isArray(uncaughtErrors) && uncaughtErrors.length > 0) {
    violations.push({
      invariant: 'noUncaughtErrors',
      detail: `Uncaught page/console error(s): ${uncaughtErrors.slice(0, 3).join(' | ')}`,
    });
  }
  if (typeof scrollWidth === 'number' && typeof innerWidth === 'number' && scrollWidth > innerWidth + 2) {
    violations.push({
      invariant: 'noHorizontalOverflow',
      detail: `Horizontal overflow: scrollWidth=${scrollWidth}px > innerWidth=${innerWidth}px (+${scrollWidth - innerWidth}px)`,
    });
  }
  if (typeof rafDeltaMs === 'number' && rafDeltaMs > 1500) {
    violations.push({
      invariant: 'noFrozenUi',
      detail: `UI main thread stalled: requestAnimationFrame delta ${Math.round(rafDeltaMs)}ms > 1500ms`,
    });
  }
  if (Array.isArray(brokenImages) && brokenImages.length > 0) {
    violations.push({
      invariant: 'noBrokenImages',
      detail: `Broken visible image(s): ${brokenImages.slice(0, 3).join(', ')}`,
    });
  }
  return violations;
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

export function evaluatePageInvariants(snapshot) {
  return [...checkLayoutMetrics(snapshot), ...checkRenderedText(snapshot.bodyText)];
}

export function renderBombadilSpec() {
  return `import { always, extract } from "@antithesishq/bombadil/browser";

const bodyText = extract((state) => state.document.body?.innerText ?? "");
const overflowPx = extract((state) => {
  const doc = state.document.documentElement;
  return doc ? doc.scrollWidth - state.window.innerWidth : 0;
});

export const no_nan_or_undefined_prices = always(
  () => !/(?:^|[\\s:($])(?:NaN|undefined|-?Infinity)(?:$|[\\s),.%])|\\[object Object\\]/.test(bodyText.current),
);
export const no_horizontal_overflow = always(() => overflowPx.current <= 2);
export const non_empty_desk = always(() => bodyText.current.trim().length >= 20);
`;
}
