// Temporary: double presses and changed prices that, by reading, only walks that leave with the cut press for real.
export const batch6 = (m, F) => {
  const y = (id, file, find, repl, why) => m(id, 'money', F + file, find, repl, why, 'own6');
  y(
    'y-cv-double',
    'trade/screen/convert/index.tsx',
    '    if (sending.current) return;\n    sending.current = true;\n    const shown = quote;',
    '    const shown = quote;',
    'Convert now pressed twice converts twice',
  );
  y(
    'y-cv-changed',
    'trade/screen/convert/index.tsx',
    'if (numbersChanged(reviewing.quote, quote)) {',
    'if (false as boolean) {',
    'a conversion goes on at a price nobody accepted',
  );
  y(
    'y-vcv-stale',
    'trade/screen/convert/venue-conversion.ts',
    'if (sending.current || !shown || stale || paused) return;',
    'if (sending.current || !shown || paused) return;',
    'a venue conversion goes on at an old price',
  );
  y(
    'y-vcv-double',
    'trade/screen/convert/venue-conversion.ts',
    'if (sending.current || unknown) return;',
    '',
    'a limit conversion with an unknown answer is sent again',
  );
  y(
    'y-take-double',
    'pay/personal/TakeOffer.tsx',
    'if (busy || placing.current || !review || !userId) return;',
    'if (!review || !userId) return;',
    'taking an ad twice opens two orders',
  );
  y(
    'y-post-double',
    'pay/personal/OfferForm.tsx',
    '    if (inFlight.current) return;\n    inFlight.current = true;\n    setPosting(true);',
    '    setPosting(true);',
    'an ad confirmed twice is posted twice',
  );
  y(
    'y-buy-double',
    'trade/screen/buy/BuyCard.tsx',
    "if (!review || busy === 'place' || sending.current) return;",
    'if (!review) return;',
    'Confirm buy pressed twice buys twice',
  );
  y(
    'y-buy-changed',
    'trade/screen/buy/BuyCard.tsx',
    'setReview({ ...review, preview: outcome.preview, price, bid, ask, changed: true });',
    'return void confirmReviewed({ ...review, preview: outcome.preview, price, bid, ask, changed: true });',
    'an order goes on at a price that changed after the review',
  );
  m(
    'f15444b',
    'fault',
    F + 'money/screen/WhereItSits.tsx',
    ') : data.unread.length > 0 || unlisted ? null : (',
    ') : unlisted ? null : (',
    'a wallet whose coins could not be read is shown as empty',
    '15444',
  );
};
