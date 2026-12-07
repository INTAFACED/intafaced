import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { customerRecipeCalls, judgeCustodyLayer, runCustodyLayerCheck, switchDefaultProblems } from './custody-layer-check.mjs';

const CUSTOMER = ['deposit', 'feeCharge', 'orderHold', 'rewardPay'];
const ROOT = process.cwd();

test('finds a recipe posted through recipes., an alias, a named import and a dynamic call; ignores platform recipes', () => {
  assert.deepEqual(customerRecipeCalls(`import { recipes } from '@intafaced/ledger-client';\nledger.post(recipes.deposit(x));`, CUSTOMER), [
    'deposit',
  ]);
  assert.deepEqual(customerRecipeCalls(`import { recipes as R } from '@intafaced/ledger-client';\nR.feeCharge(x);`, CUSTOMER), [
    'feeCharge',
  ]);
  assert.deepEqual(customerRecipeCalls(`import { rewardPay as pay, type Amount } from '@intafaced/ledger-client';\npay(x);`, CUSTOMER), [
    'rewardPay',
  ]);
  assert.deepEqual(customerRecipeCalls(`import * as lc from '@intafaced/ledger-client';\nlc.recipes.deposit(x);`, CUSTOMER), ['deposit']);
  assert.deepEqual(customerRecipeCalls(`import { recipes } from '@intafaced/ledger-client';\nrecipes[name](x);`, CUSTOMER), ['*']);
  assert.deepEqual(
    customerRecipeCalls(`import { recipes } from '@intafaced/ledger-client';\nrecipes.sweepFeesToRewards(x);`, CUSTOMER),
    [],
  );
  assert.deepEqual(
    customerRecipeCalls(
      `import { recipes } from '@intafaced/ledger-client';\nconst { deposit, rewardPay: pay } = recipes;\ndeposit(a); pay(b);`,
      CUSTOMER,
    ),
    ['deposit', 'rewardPay'],
  );
  assert.deepEqual(
    customerRecipeCalls(`import { recipes } from '@intafaced/ledger-client';\nconst r = recipes;\nr.feeCharge(a);`, CUSTOMER),
    ['feeCharge'],
  );
});

test('finds a customer-balance recipe named on the postRecipe door, and only in a file that imports the door', () => {
  const door = `import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';\n`;
  assert.deepEqual(
    customerRecipeCalls(
      `${door}const a = { recipe: 'sweepFeesToRewards', input };\nconst b = doorCall({\n  recipe: 'rewardPay',\n  input });`,
      CUSTOMER,
    ),
    ['rewardPay'],
  );
  assert.deepEqual(customerRecipeCalls(`const b = { recipe: 'rewardPay', input };`, CUSTOMER), []);
});

test('finds a customer-balance recipe in a postRecipe call through any client type, with no door import', () => {
  // svc-token holds its client as its own `TokenLedger`; its door calls are postings all the same.
  assert.deepEqual(
    customerRecipeCalls(
      `await this.ledger.postRecipe({\n  recipe: 'feeCharge',\n  input });\nawait l.postRecipe({ recipe: 'rewardPay', input });`,
      CUSTOMER,
    ),
    ['feeCharge', 'rewardPay'],
  );
});

test('finds a customer-balance recipe named in a file that calls postRecipe, however the call reaches the door', () => {
  // svc-trade's spot holds pass the call through `withCallAttribution` before the door: a posting all the same.
  assert.deepEqual(
    customerRecipeCalls(
      `await svc.ledger.postRecipe(\n  withCallAttribution(\n    { recipe: 'orderHold', input },\n    attribution,\n  ),\n);`,
      CUSTOMER,
    ),
    ['orderHold'],
  );
});

test('a new site or a new recipe at a listed site is a violation, and so is a stale row', () => {
  const { violations, stale } = judgeCustodyLayer(
    { 'services/a.ts': ['deposit'], 'services/b.ts': ['deposit', 'feeCharge'] },
    { 'services/b.ts': ['deposit'], 'services/gone.ts': ['rewardPay'] },
  );
  assert.deepEqual(violations, [
    { file: 'services/a.ts', recipes: ['deposit'] },
    { file: 'services/b.ts', recipes: ['feeCharge'] },
  ]);
  assert.deepEqual(stale, [{ file: 'services/gone.ts', recipes: ['rewardPay'] }]);
});

test('the repo as it stands passes: the switch is off by default and every site is in the inventory', () => {
  assert.deepEqual(switchDefaultProblems(ROOT), []);
  assert.deepEqual(runCustodyLayerCheck(ROOT).violations, []);
});

/** A copy of just the files check 4 reads (the switch's sources and every listed site), so a plant never touches the tree. */
function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'custody-layer-'));
  const inventory = JSON.parse(readFileSync(join(ROOT, 'tooling/ci/custody-layer-inventory.json'), 'utf8'));
  for (const p of [
    'tooling/ci/custody-layer-inventory.json',
    'packages/ledger-client/src/custody-layer.ts',
    'crates/svc-ledger/src/env.rs',
    'crates/svc-ledger/src/main.rs',
    'crates/svc-ledger/src/posting/mod.rs',
    'docker-compose.apps.yml',
    ...Object.keys(inventory.sites),
  ]) {
    mkdirSync(join(dir, p, '..'), { recursive: true });
    cpSync(join(ROOT, p), join(dir, p));
  }
  return dir;
}

test('planted: a customer-balance posting in a service outside the inventory fails, with the custody switch off', () => {
  const dir = sandbox();
  try {
    assert.deepEqual(runCustodyLayerCheck(dir).violations, []);
    mkdirSync(join(dir, 'services/svc-agents/src'), { recursive: true });
    writeFileSync(
      join(dir, 'services/svc-agents/src/planted.ts'),
      `import { recipes } from '@intafaced/ledger-client';\nexport const p = (l, u) => l.post(recipes.deposit({ userId: u }));\n`,
    );
    const v = runCustodyLayerCheck(dir).violations;
    assert.equal(v.length, 1);
    assert.equal(v[0].check, 'customer-balance-posting');
    assert.equal(v[0].file, 'services/svc-agents/src/planted.ts');
    // The same plant in a test file is not a posting site.
    rmSync(join(dir, 'services/svc-agents/src/planted.ts'));
    writeFileSync(
      join(dir, 'services/svc-agents/src/planted.test.ts'),
      `import { recipes } from '@intafaced/ledger-client';\nrecipes.deposit({});\n`,
    );
    assert.deepEqual(runCustodyLayerCheck(dir).violations, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('planted: a Rust service posting a customer-balance recipe outside the inventory fails; its test module does not', () => {
  const dir = sandbox();
  try {
    assert.deepEqual(runCustodyLayerCheck(dir).violations, []);
    mkdirSync(join(dir, 'crates/svc-planted/src'), { recursive: true });
    const file = join(dir, 'crates/svc-planted/src/pay.rs');
    writeFileSync(file, 'pub fn pay(l: &dyn Ledger) {\n    l.post_recipe(&Recipe::Deposit { amount });\n}\n');
    let v = runCustodyLayerCheck(dir).violations;
    assert.deepEqual(
      v.map((x) => [x.check, x.file, x.reason.split(',')[0]]),
      [['customer-balance-posting', 'crates/svc-planted/src/pay.rs', 'posts deposit']],
    );
    // A recipe named by its string, as svc-academy's client sends it.
    writeFileSync(file, 'pub fn pay(l: &dyn Ledger) {\n    l.post_recipe("deposit", body);\n}\n');
    v = runCustodyLayerCheck(dir).violations;
    assert.equal(v.length, 1);
    assert.equal(v[0].file, 'crates/svc-planted/src/pay.rs');
    // Only in the test module: not a posting site.
    writeFileSync(
      file,
      'pub fn none() {}\n#[cfg(test)]\nmod tests {\n    fn t(l: &dyn Ledger) { l.post_recipe(&Recipe::Deposit { amount }); }\n}\n',
    );
    assert.deepEqual(runCustodyLayerCheck(dir).violations, []);
    // The agents' real fee charge, with its inventory row removed, fails.
    const inv = JSON.parse(readFileSync(join(dir, 'tooling/ci/custody-layer-inventory.json'), 'utf8'));
    delete inv.sites['crates/svc-agents/src/metering/meter.rs'];
    writeFileSync(join(dir, 'tooling/ci/custody-layer-inventory.json'), JSON.stringify(inv));
    v = runCustodyLayerCheck(dir).violations;
    assert.ok(v.some((x) => x.check === 'customer-balance-posting' && x.file === 'crates/svc-agents/src/metering/meter.rs'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("planted: a Rust file posting a customer-balance recipe through its crate's recipe wrapper fails", () => {
  const dir = sandbox();
  try {
    mkdirSync(join(dir, 'crates/svc-planted/src'), { recursive: true });
    // The wrapper: one fn that posts whatever recipe it is handed (svc-bank's loans::service::post).
    writeFileSync(
      join(dir, 'crates/svc-planted/src/post.rs'),
      'pub fn post(l: &dyn Ledger, recipe: &str, input: &Json) {\n    l.post_recipe(recipe, input, key);\n}\n',
    );
    assert.deepEqual(runCustodyLayerCheck(dir).violations, []);
    const file = join(dir, 'crates/svc-planted/src/sweep.rs');
    writeFileSync(file, 'pub fn sweep(l: &dyn Ledger) {\n    post(l, "loanLiquidate", &input)?;\n}\n');
    let v = runCustodyLayerCheck(dir).violations;
    assert.deepEqual(
      v.map((x) => [x.check, x.file, x.reason.split(',')[0]]),
      [['customer-balance-posting', 'crates/svc-planted/src/sweep.rs', 'posts loanLiquidate']],
    );
    // A method of the same name on something else is not the wrapper.
    writeFileSync(file, 'pub fn sweep(c: &Client) {\n    c.post("loanLiquidate");\n}\n');
    assert.deepEqual(runCustodyLayerCheck(dir).violations, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('planted: turning the default on, or removing the runtime refusal, fails', () => {
  for (const [file, from, to] of [
    [
      'crates/svc-ledger/src/posting/mod.rs',
      'if !p.custody_layer_on && r.moves_customer_balance()',
      'if false && r.moves_customer_balance()',
    ],
    ['packages/ledger-client/src/custody-layer.ts', "raw.trim() === '') return 'off'", "raw.trim() === '') return 'on'"],
    ['crates/svc-ledger/src/env.rs', '        return Ok("off");\n    };', '        return Ok("on");\n    };'],
    ['crates/svc-ledger/src/env.rs', 'parse_custody_layer(o.f.get("LEDGER_CUSTODY_LAYER"))', 'Ok("on")'],
    [
      'crates/svc-ledger/src/main.rs',
      '        str_of("SERVICE_NAME"),\n        env.str("LEDGER_CUSTODY_LAYER") == Some("on"),\n        EngineOptions',
      '        str_of("SERVICE_NAME"),\n        true,\n        EngineOptions',
    ],
    [
      'crates/svc-ledger/src/main.rs',
      '    boot::assert_custody_layer_bootable(\n        door.store(),\n        env.str("LEDGER_CUSTODY_LAYER") == Some("on"),\n    )',
      '    Ok::<(), service_kit::Failure>(())',
    ],
    ['docker-compose.apps.yml', '${LEDGER_CUSTODY_LAYER:-off}', '${LEDGER_CUSTODY_LAYER:-on}'],
  ]) {
    const dir = sandbox();
    try {
      const p = join(dir, file);
      const text = readText(p);
      assert.ok(text.includes(from), `${file} no longer contains ${from}`);
      writeFileSync(p, text.replace(from, to));
      const v = runCustodyLayerCheck(dir).violations;
      assert.ok(
        v.some((x) => x.check === 'custody-switch-default' && x.file === file),
        `${file}: ${to} was not caught`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('planted: a stale inventory row fails, so a removed posting cannot come back unreviewed', () => {
  const dir = sandbox();
  try {
    const p = join(dir, 'tooling/ci/custody-layer-inventory.json');
    const inv = JSON.parse(readText(p));
    inv.sites['services/svc-agents/src/gone.ts'] = ['deposit'];
    writeFileSync(p, JSON.stringify(inv));
    const v = runCustodyLayerCheck(dir).violations;
    assert.ok(v.some((x) => x.check === 'custody-layer-inventory-stale' && x.file === 'services/svc-agents/src/gone.ts'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a missing inventory fails closed', () => {
  const dir = sandbox();
  try {
    rmSync(join(dir, 'tooling/ci/custody-layer-inventory.json'));
    assert.throws(() => runCustodyLayerCheck(dir), /custody-layer-inventory\.json is missing/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function readText(p) {
  return readFileSync(p, 'utf8');
}
