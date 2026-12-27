// The market's price as the page shows it, and a price so many basis points away from it.
import { parseMoneyUnits } from './money-units.mjs';

const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Computes a price offset by `offsetBps` basis points from a visible decimal mark price string,
 * rounding half-up to `decimals` places using exact 1e-18 bigint math (never JS float).
 */
export function computeRelativePrice(markText, offsetBps, { decimals = 2, decimalComma = false } = {}) {
  const markUnits = parseMoneyUnits(String(markText ?? ''));
  if (markUnits === null || markUnits <= 0n) return null;
  if (!Number.isInteger(offsetBps) || !Number.isInteger(decimals) || decimals < 0 || decimals > 8) return null;
  const scaled = (markUnits * (10_000n + BigInt(offsetBps))) / 10_000n;
  if (scaled <= 0n) return null;
  const step = 10n ** BigInt(18 - decimals);
  const rounded = ((scaled + step / 2n) / step) * step;
  const unit = 10n ** 18n;
  const whole = rounded / unit;
  if (decimals === 0) return whole.toString();
  const frac = ((rounded % unit) / step).toString().padStart(decimals, '0');
  return `${whole}${decimalComma ? ',' : '.'}${frac}`;
}

export async function readVisibleMarkPrice(page) {
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    const mark = await page
      .evaluate(() => {
        for (const stat of document.querySelectorAll('section.strip .stat')) {
          const label = stat.querySelector('small')?.textContent?.trim();
          if (label === 'Mark') {
            const raw = stat.querySelector('b')?.textContent?.trim();
            if (raw && /\d/.test(raw)) return raw.replace(/,/g, '');
          }
        }
        const strong = document.querySelector('section.strip strong')?.textContent?.trim();
        if (strong && /\d/.test(strong)) return strong.replace(/[^0-9.]/g, '');
        return null;
      })
      .catch(() => null);
    if (mark && parseMoneyUnits(mark) !== null) return mark;
    await waitMs(250);
  }
  return null;
}
