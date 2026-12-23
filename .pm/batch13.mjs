// Temporary: near what the review of 00:10 UTC names, the text of a step and the spot ticket after a lost answer.
export const batch13 = (m) => {
  const A = 'apps/customer/';
  const D = A + 'src/features/trade/screen/desk/';
  const n = (id, group, file, find, repl, why) => m(id, group, file, find, repl, why, 'own13');
  n(
    'v-text-typed',
    'signin',
    A + 'tests/real-app/step-picture.mjs',
    `text = text.replaceAll(form, '(hidden)');`,
    `text = text.replaceAll(form, form);`,
    'a typed password is written in the text of a step',
  );
  n(
    'v-text-link',
    'signin',
    A + 'tests/real-app/step-picture.mjs',
    `return text.replace(LINK_SECRET, '$1(hidden)');`,
    `return text;`,
    'the one-time part of a link is written in the text of a step',
  );
  n(
    'v-resend-new',
    'orders',
    D + 'resend.ts',
    `body: placeBody(draft) }`,
    `body: placeBody({ ...draft, clientOrderId: \`\${draft.clientOrderId}-2\` }) }`,
    'send again makes a new order',
  );
  n(
    'v-resend-unsure',
    'orders',
    D + 'resend.ts',
    `if (result.reason === 'uncertain') return { ok: false, reason: 'unsure' };`,
    `if (result.reason === 'uncertain') return { ok: false, reason: 'refused' };`,
    'a second lost answer counts as not sent',
  );
  n(
    'v-ticket-unlock',
    'orders',
    D + 'OrderForm.tsx',
    `} else if (scaleLockStays(resendOutcome(result))) {`,
    `} else if (scaleLockStays(resendOutcome(result))) {\n      release(userId, sending.clientOrderId);`,
    'the ticket opens again while the order is unknown',
  );
  n(
    'v-ticket-found',
    'orders',
    D + 'OrderForm.tsx',
    `} else {\n      attempts.current += 1;\n      setStillChecking(true);`,
    `} else {\n      release(userId, pendingValue.id);\n      attempts.current += 1;\n      setStillChecking(true);`,
    'a look-up that finds nothing opens the ticket again',
  );
  n(
    'v-ticket-block',
    'orders',
    D + 'OrderForm.tsx',
    `const blocked = pending.state !== 'none' || leadMode.regionBlocked;`,
    `const blocked = leadMode.regionBlocked;`,
    'a second order can be placed while the first is unknown',
  );
};
