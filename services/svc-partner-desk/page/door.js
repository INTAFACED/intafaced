/** The way in for a leader who is not signed in. */
import { h, put } from './kit.js';
import { go, toTheName } from './page.js';
import { lyingHere, person } from './person.js';
import { isPractice } from './service.js';
import { Enter, Press } from './shared.js';

export function makeDoor() {
  const box = h('div', { style: 'margin-top:14px' }),
    says = h('p.says'),
    el = h(
      'main.door-room',
      null,
      h('section.pane.door-in', { 'data-pane': '' }, h('div.title', null, h('h2', null, 'Your group')), h('div.body', null, says, box)),
    );
  return {
    el,
    /** Whoever has a group and a wallet here never sees this: see `go`. */
    show: ({ trouble = null } = {}) => {
      const none = person.wallet !== null || (isPractice() && lyingHere('leader') === null);
      put(
        says,
        trouble ??
          (none
            ? 'You don’t lead a group in this browser yet. Make a link, and what you earn stands here.'
            : 'Sign in with the wallet that made your link. You see what you earned, how it was paid, and how far your members are.'),
      );
      if (trouble)
        return void put(
          box,
          Press('Try again', () => go('group'), '.main-do'),
        );
      if (none) return void put(box, Press('Make your link', toTheName, '.main-do'));
      put(
        box,
        Enter('Sign in', 'leader', () => go('group'), h('div')),
      );
    },
  };
}
