import { defineCopy } from '../../../../../shared/i18n';

export const dragCopy = defineCopy('trade.perps.drag', {
  'Place left': 'Left of {place}',
  'Place right': 'Right of {place}',
  'Place above': 'Above {place}',
  'Place below': 'Below {place}',
  'Place swap': 'Swap with {place}',
  'Place whole': 'the whole desk',
  'Place several': { one: '{name} and {count} more', other: '{name} and {count} more' },
  'Place none': 'No room there',
  'Place back': 'Stays where it is',
  'Place pick': 'Drop it on the desk',
  'Keys hint': 'Arrow keys choose a place, Enter drops it, Escape cancels',
  'Moving panel': 'Moving {name}',
  Dropped: '{name} moved',
  Cancelled: '{name} not moved',
  'Drag card': 'Drag onto the desk, or press to add',
});
