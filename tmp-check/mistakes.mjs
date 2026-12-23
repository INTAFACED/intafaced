// Temporary (project-state#5207): what the deleted walks noticed in the pages that stay open (/invite and the sign-up from it).
const A = (id, file, what, ...edits) => ({ id, pkg: 'customer', file: `apps/customer/src/${file}`, what, edits });
export default [
  A('A1', 'features/public/way-in/AboutYou.tsx', 'signing up from an invitation link sends no invitation, so the inviter gets no credit', ['        ...(invite ? { inviteToken: invite } : {}),\n', '']),
  A('A2', 'features/public/Invitation.tsx', "the invitation's Create account button loses the invitation", ['href={`/register?invite=${encodeURIComponent(parsed.data)}`}', "href={'/register'}"]),
  A('A3', 'app/App.tsx', 'the sign-up sheet opened by an invitation address forgets the invitation', ["openWayIn({ step: 'start', email, invite, returnTo: hasReturn ? destination : undefined });", "openWayIn({ step: 'start', email, returnTo: hasReturn ? destination : undefined });"]),
];
