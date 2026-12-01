import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asModule, crateLocal } from './rust-dead-code.mjs';

test('every plain `pub` becomes `pub(crate)`; a `pub(...)` stays as written', () => {
  const src = 'pub mod a;\npub(crate) fn b() {}\npub(super) struct C {\n    pub d: u8,\n}\n    pub fn e() {}\npub use x::Y;\n';
  assert.equal(
    crateLocal(src),
    'pub(crate) mod a;\npub(crate) fn b() {}\npub(super) struct C {\n    pub(crate) d: u8,\n}\n    pub(crate) fn e() {}\npub(crate) use x::Y;\n',
  );
});

test("a binary or test root's paths are rewritten for its new place inside the library", () => {
  const src = 'use svc_tax::env;\nuse crate::common;\nlet b = env!("CARGO_BIN_EXE_svc-tax");\nlet m = ::svc_tax::x::y();\n';
  assert.equal(
    asModule(src, 'svc_tax', 'root'),
    'use crate::env;\nuse crate::root::common;\nlet b = concat!("CARGO_BIN_EXE_svc-tax");\nlet m = crate::x::y();\n',
  );
});
