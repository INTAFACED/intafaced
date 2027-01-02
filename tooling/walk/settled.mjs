// What a payment has to show once it went, and what may no longer be held for it once it is final (interrupted.mjs).
// A word on the page is no proof: "Paid $10.25 yesterday" stands behind a sheet that says "Not certain yet".
import { fail, units } from './kit.mjs';

/** There, and after that for good. */
const PAID = ['Received', 'Paid'];
const WENT = ['On its way', ...PAID];

/** The payment that lies open on top, each part from its own place in it. Null: no sheet is open, whatever the page behind says. */
export const sheetOf = (page) =>
  page.evaluate(() => {
    const isOpen = (e) => e.checkVisibility() && !e.closest('[inert]') && !e.querySelector(':scope > .sh-in[inert]');
    const top = [...document.querySelectorAll('[role=dialog], dialog[open]')].filter(isOpen).at(-1);
    if (!top) return null;
    const says = (part) =>
      top
        .querySelector(`.pay-item ${part}`)
        ?.textContent.replace(/[\u2060\s]+/g, ' ')
        .trim() ?? null;
    return { to: says('.s-head b'), amount: says('.pay-sum > b'), state: says('.pay-sum > .pay-state') };
  });
/** Whether that sheet is this payment and says that it went, or what it says instead. `there`: on its way isn't enough. */
export function isPaid(sheet, { name, amount }, { there = false } = {}) {
  if (!sheet) return 'no payment is open';
  const same = sheet.to === `To @${name}` && sheet.amount === `$${amount}`;
  return (same && (there ? PAID : WENT).includes(sheet.state)) || `the open sheet says ${JSON.stringify(sheet)}`;
}

/**
 * Which records still hold something for payments that are final: `{ id, to, amount }` each. The service lists under `open` only what can still leave or
 * be taken back, so a final payment has none there, in no state. What was signed or sent by itself names no payment, and is known by whom it pays and how much.
 */
export const heldFor = (settled, { open, signed, sending }) =>
  Object.entries({ open, signed, sending }).flatMap(([list, rows]) =>
    (rows ?? fail(`nobody can say what is ${list}`))
      .filter((row) =>
        settled.some(
          ({ id, to, amount }) =>
            row.id.startsWith(`people-pay/payment:${id}:`) ||
            (units(row.amount) === units(amount) && (row.to === null || row.to.toLowerCase() === to.toLowerCase())),
        ),
      )
      .map((row) => `$${row.amount} is still ${list}${row.state ? `, ${row.state}` : ''}`),
  );
/** What is taken from "free" in the wallet now. One that arrived has left already and is listed only until it is final, and a later one isn't due. */
export const reserved = ({ open }) =>
  open.reduce((sum, { state, amount, beside }) => {
    if (!['later', 'taken', 'arrived'].includes(state)) fail(`an open payment is ${state}`);
    return state === 'taken' ? sum + units(amount) - units(beside ?? '0') : sum;
  }, 0n);
