// Temporary: mistakes near the walks that main still runs after every merge and that leave with the cut.
export const batch5 = (m, F) => {
  const x = (id, group, file, find, repl, why) => m(id, group, F + file, find, repl, why, 'own5');
  const S = 'session/session-restore.ts';
  x(
    'x-approve-new',
    'money',
    'trade/venue/VenueReview.tsx',
    'requiredBps, undefined, approvalDraft),',
    'requiredBps, undefined, draftId()),',
    'after a lost answer the fee approval is signed a second time as a new one',
  );
  x(
    'x-approve-resend',
    'money',
    'trade/venue/VenueReview.tsx',
    'resendLostWithSameSignature: true,',
    'resendLostWithSameSignature: false,',
    'after a lost answer the same approval cannot be sent again',
  );
  x(
    'x-keys-off',
    'trade',
    'trade/screen/perps/desk-keys.ts',
    '!deskKeysOn() || e.defaultPrevented',
    'e.defaultPrevented',
    'a trading key that was switched off still opens an order',
  );
  x(
    'x-tab-ended',
    'signin',
    S,
    'if (still()) await replacedWithin(session.accessToken, REPLACED_TOKEN_WAIT_MS);',
    'if (still()) return signOut(null);',
    'reloading a second tab signs the first one out',
  );
  x(
    'x-tab-lock',
    'signin',
    S,
    'if (!locks) return once(idle());\n    let started',
    'if (!locks || !options.locks) return once(idle());\n    let started',
    'two tabs renew the same sign-in at once and one is thrown out',
  );
  x(
    'x-dep-min',
    'money',
    'money/move/MoveMoneySheet.tsx',
    "\n          { label: t('Line minimum'), value: routeOk.minimum ? `${routeOk.minimum} ${coin}` : t('Line minimum none') },",
    "\n          { label: t('Line minimum'), value: t('Line minimum none') },",
    'the deposit page says there is no minimum, and a smaller deposit is lost',
  );
  x(
    'x-dep-net',
    'money',
    'money/move/MoveMoneySheet.tsx',
    "\n          { label: t('Line network'), value: network },",
    '',
    'the deposit page no longer names the network to send on',
  );
  m(
    'x-blocked-room',
    'fault',
    'apps/customer/src/app/App.tsx',
    'function RoomBlocker({ feature, waitsFor }: { feature: Feature; waitsFor: WaitsFor }) {',
    'function RoomBlocker({ feature, waitsFor }: { feature: Feature; waitsFor: WaitsFor }) {\n  if (feature) return null;',
    'a room that does not work yet no longer says so',
    'own5',
  );
};
