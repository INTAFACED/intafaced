import { describe, expect, it } from 'vitest';
import { parseUiView } from './ui-view.js';


describe('ui.view value', () => {

  it('keeps the desk’s single keys switch (intafaced#13361) and refuses a wrong type', () => {
    expect(parseUiView({ deskKeys: false })).toEqual({ deskKeys: false });
    expect(parseUiView({ deskKeys: true })).toEqual({ deskKeys: true });
    expect(() => parseUiView({ deskKeys: 'off' })).toThrow('identity.preferences_value_invalid');
  });

});

