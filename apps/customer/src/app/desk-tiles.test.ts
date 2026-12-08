import { describe, expect, it } from 'vitest';
import { drawsDeskTiles } from './Shell';

// Issue 14306: Home, Activity, Notifications and More still drew the pre-redesign frame. Their panels are the desk's
// flat tiles (the kit's tile mode on main), and the app's bar is the desk's: on the page, no line, the desk's tabs.
describe('the rooms that draw the desk tiles (#14306)', () => {
  it('are Home, Activity, Notifications and More, with their own pages and queries', () => {
    for (const path of ['/home', '/money/activity', '/money/activity?kind=trades', '/notifications', '/notifications/alerts', '/more'])
      expect(drawsDeskTiles(path), path).toBe(true);
  });
  it('are no other room', () => {
    for (const path of ['/money', '/homes', '/more-things', '/trade/futures', '/verification', '/settings'])
      expect(drawsDeskTiles(path), path).toBe(false);
  });
});
