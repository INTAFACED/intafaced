// Temporary (project-state#5207): the two places where App.tsx hands an invitation to the sign-up sheet.
const A = (id, file, what, ...edits) => ({ id, pkg: 'customer', file: `apps/customer/src/${file}`, what, edits });
export default [
  A('A3', 'app/App.tsx', 'the sign-up sheet opened by an invitation address forgets the invitation', ["openWayIn({ step: 'start', email, invite, returnTo: hasReturn ? destination : undefined });", "openWayIn({ step: 'start', email, returnTo: hasReturn ? destination : undefined });"]),
  A('A4', 'app/App.tsx', 'pressing "Create account" on an invitation opens a sign-up sheet that forgot the invitation', ["return openWayIn({ step: 'start', invite, returnTo: hasReturn ? destination : undefined });", "return openWayIn({ step: 'start', returnTo: hasReturn ? destination : undefined });"]),
];
