import { h, short } from './kit.js';
import { go } from './page.js';
import { api } from './service.js';
import { Act, answered, mine, pace, Press, root, some, toast } from './shared.js';

/** Somebody has deleted it, or its days are over. */
export const GONE = 'trader_record.record_not_found';
/** Forgetting a record that was made here also forgets the only key to it. */
export function forget(r, away) {
  const over = h(
    'div.sheet-over',
    { onclick: (e) => e.target === over && over.remove() },
    h(
      'div.sheet',
      { role: 'dialog', 'aria-label': 'Forget this' },
      h('h3', null, `Forget the record of ${short(r.address)} here?`),
      h(
        'p.said',
        null,
        h('b', null, 'This browser has the key that can delete it.'),
        ` Once it is forgotten here, this browser can’t any more.${pace.keepDays ? ` The record then goes by itself when nobody has opened it for ${some(pace.keepDays, 'day')}.` : ''}`,
      ),
      h(
        'div.acts',
        null,
        Press(
          'Only forget it here',
          () => {
            away();
            over.remove();
          },
          '.press.quiet',
        ),
        Press(
          'Delete the record',
          () => {
            over.remove();
            remove(r);
          },
          '.press.quiet.down',
        ),
        Press('Keep it', () => over.remove(), '.main-do.all'),
      ),
    ),
  );
  root.append(over);
}
export function remove(record) {
  const err = h('div'),
    over = h(
      'div.sheet-over',
      { onclick: (e) => e.target === over && over.remove() },
      h(
        'div.sheet',
        { role: 'dialog', 'aria-label': 'Delete this' },
        h('h3', null, `Delete the record of ${short(record.address)}?`),
        h(
          'p.said',
          null,
          h('b', null, 'This can’t be undone:'),
          ' the record goes with its files here and no longer has its address followed, and if there is no other record of this address, everything we have read about it goes too. Hyperliquid forgets old trades, so a new record can come out shorter. A signed file you have saved stays genuine.',
        ),
        err,
        h(
          'div.acts',
          null,
          Act(
            'Yes, delete it',
            async () => {
              let says;
              try {
                ({ says } = await api(
                  'POST',
                  `/v1/records/${record.id}/delete`,
                  mine.key(record.id) ? { deleteKey: mine.key(record.id) } : {},
                ));
              } catch (e) {
                if (e.code !== GONE) throw e;
                says = 'This record is already deleted.';
              }
              mine.drop(record.id);
              answered(record.id);
              over.remove();
              go('record');
              toast(says);
            },
            err,
            '.press.quiet.down',
          ),
          Press('Keep it', () => over.remove(), '.main-do'),
        ),
      ),
    );
  root.append(over);
}
