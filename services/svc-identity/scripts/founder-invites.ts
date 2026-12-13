import { generateFounderInvites, INVITE_TTL_HOURS } from '../src/auth/founder-enrolment.js';

const invites = generateFounderInvites();

console.log(`Founder invite codes (valid ${INVITE_TTL_HOURS} hours, each works once). Show them to the two founders only:\n`);
invites.codes.forEach((code, i) => console.log(`  Invite ${i + 1}: ${code}`));
console.log('\nPut exactly these two lines in the svc-identity environment (hashes and expiry, never the codes):\n');
for (const line of invites.envLines) console.log(line);
console.log('\nThe door closes by itself once the founder pair is pinned. Unset both variables afterwards.');
