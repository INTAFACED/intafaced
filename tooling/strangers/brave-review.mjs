// Log only a fixed vocabulary. Never record credentials, account fields or request bodies.
export const stateOfReview = (page) =>
  page.evaluate(() => {
    const what = (el) => {
      if (!el) return null;
      if (el.tagName !== 'BUTTON') return el.tagName;
      return (
        [
          'Allow trading',
          'Allow stops',
          'Agree to the fee',
          'Hold to long',
          'Hold to close',
          'Confirm',
          'Review',
          'Go back',
          'Waiting for',
          'Allowing',
          'Try again',
          'Open your wallet',
          'Choose your wallet',
          'Back',
          'Close',
        ].find((w) => el.innerText.trim().startsWith(w)) ?? 'other button'
      );
    };
    const shown = [...document.querySelectorAll('button')].filter((b) => b.checkVisibility() && !b.closest('[inert]'));
    return {
      deskReview: !!document.querySelector('dialog.review[open]'),
      homeReview: !!document.querySelector('.form.review')?.checkVisibility(),
      permissionIn: shown
        .filter((b) => what(b) === 'Allow trading')
        .map((b) => (b.closest('dialog.review') ? 'desk' : b.closest('.form.review') ? 'home' : 'other')),
      focus: what(document.activeElement),
      visible: document.visibilityState,
      actions: shown
        .filter((b) => b.closest('dialog[open], [role=dialog], .form.review') || /^(Allow |Hold to |Confirm )/.test(b.innerText))
        .map((b) => [what(b), b.matches(':disabled,[aria-disabled=true]'), b === document.activeElement])
        .slice(-12),
      insufficient: /not enough|too little|more than you have/i.test(document.body.innerText),
    };
  });
