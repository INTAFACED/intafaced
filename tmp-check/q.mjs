// The second checker's own ten mistakes for #16502: slips a hurried builder makes in the beta's update, invites and backup.
const H = 'tooling/beta/beta-host.mjs';
const I = 'tooling/beta/beta-invited.mjs';
const B = 'tooling/beta/beta-backup.mjs';
const S = 'tooling/scripts/local-test-stack.mjs';
const m = (id, hurt, file, what, ...edits) => ({ id, hurt, file, what, edits });
export default [
  m('Q01', 'unproven version', H, "another version's tested build is run", [
    "if (readJson(path.join(from, 'build-stamp.json'), {})?.head !== sha) throw new Error('it is of another version');",
    '',
  ]),
  m('Q02', 'unproven version', H, 'the way back takes the refused version’s files for its own', [
    'JSON.stringify({ ...note, head: null }, null, 2)',
    'JSON.stringify(note, null, 2)',
  ]),
  m('Q03', 'unproven version', H, 'a build whose walks failed is run', [
    "r.event === 'push' && r.conclusion === 'success'",
    "r.event === 'push'",
  ]),
  m('Q04', 'unproven version', H, 'a version that did not build is launched', [
    'if (built !== 0 && built !== 2) return',
    'if (built === 127) return',
  ]),
  m('Q05', 'permissions', I, 'a tester whose access was taken away gets it back by asking again', [
    '  doc.revoked = { ...doc.revoked, [token]: now.toISOString() };\n',
    '',
  ]),
  m('Q06', 'lost data', B, "the backup leaves out the stack's secrets, so a restored beta can't open its own data", [
    "const STACK_FILES = ['secrets.json'];",
    'const STACK_FILES = [];',
  ]),
  m('Q07', 'sign-in', S, 'every start makes new secrets, so every tester is signed out', [
    '    if (!s[n]) {\n      s[n] = mintLocalTestSecret(n);',
    '    if (n) {\n      s[n] = mintLocalTestSecret(n);',
  ]),
  m('Q08', 'money', I, 'one person takes TEST money without end by opening accounts', [
    '    if (n >= MAX_FUNDED_PER_PERSON && !agentsInvite(u.token)) continue;\n',
    '',
  ]),
  m('Q09', 'permissions', I, "the testers' addresses are readable by every user of the box", [
    '`${JSON.stringify(value, null, 2)}\\n`, { mode: 0o600 }',
    '`${JSON.stringify(value, null, 2)}\\n`, { mode: 0o644 }',
  ]),
  m('Q10', 'launch journey', H, 'the services restart under an open page, with no word to the tester', [
    '    goingLive(sha);\n    await settle();',
    '    await settle();',
  ]),
];
