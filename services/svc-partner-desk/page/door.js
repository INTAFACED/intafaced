/** The way in for a leader who is not signed in. */
import { h, put } from './kit.js';
import { go } from './page.js';
import { api } from './service.js';
import { Enter, state, toast } from './shared.js';

export function makeDoor() {
  const box = h('div', { style: 'margin-top:14px' }),
    el = h(
      'main.door-room',
      null,
      h(
        'section.pane.door-in',
        { 'data-pane': '' },
        h('div.title', null, h('h2', null, 'Your group')),
        h(
          'div.body',
          null,
          h(
            'p.says',
            null,
            'Sign in with the wallet that made your link. You see what you earned, how it was paid, and how far your members are.',
          ),
          box,
        ),
      ),
    );
  return {
    el,
    show: () => {
      put(
        box,
        Enter(
          'Sign in',
          'leader',
          async () => {
            const { desks } = await api('GET', '/v1/me');
            if (desks.length) {
              state.desk = desks[0].id;
              await go('group');
            } else {
              await go('beside');
              toast('This wallet has no group yet. Make your link here.');
            }
          },
          h('div'),
        ),
      );
    },
  };
}
