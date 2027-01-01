import { expect, it } from 'vitest';
import { shopAt } from './web';

// Catches: a key that is tied to the wrong shop, or messages that go to nowhere.
it('reads the address of a shop as somebody types or copies it', () => {
  const listens = '/wp-json/intafaced/v1/message';
  for (const [text, site, under] of [
    ['shop.example', 'https://shop.example', ''],
    [' https://shop.example/ ', 'https://shop.example', ''],
    ['https://example.com/store/', 'https://example.com', '/store'],
    ['http://127.0.0.1:8080', 'http://127.0.0.1:8080', ''],
  ])
    expect(shopAt(text!)).toEqual({ site, hook: `${site}${under}${listens}` });
  for (const text of ['', 'my shop', 'shop', 'http://shop.example', 'https://a:b@shop.example']) expect(shopAt(text)).toBeNull();
});
