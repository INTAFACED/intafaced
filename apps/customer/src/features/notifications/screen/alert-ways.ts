import type { ChannelView } from './channels';
import type { OutOfApp } from './prefs';

/** Each way out of the app, and whether this person wants their price alerts that way. */
export type AlertWay = { readonly channel: OutOfApp; readonly facts: ChannelView['facts']; readonly wanted: boolean };
