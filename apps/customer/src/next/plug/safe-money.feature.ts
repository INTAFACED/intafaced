import type { Feature } from '../feature';

export default {
name: "Safe money",
called: ["pots", "keep money separate", "reserve", "set aside", "safe to trade"],
for: "Keeps an amount the person chose, and coming bills, apart from what trading may use. Pots name parts of it.",
never: ["One figure, the same in Money, on the desk and on the phone.", "Going below it is asked first, never done quietly.", "Pots never add up to more than the figure, and naming or removing one moves no money."],
reads: ["balance", "spendable"],
changes: ["rule", "spendable"],
on: { desktop: 'apps/customer/src/next/ui/glass/money-bills.tsx', phone: 'apps/customer/src/next/ui/phone/room-money.tsx' },
code: ["apps/customer/src/next/ui/rooms/pots.tsx", "apps/customer/src/next/plug/safe-money.ts", "apps/customer/src/next/live/risk/bills.ts", "apps/customer/src/next/ui/glass/money-bills.tsx"],
marks: ["safeMoney"],
proof: ["apps/customer/src/next/ui/glass/safe-money-ui.test.tsx", "apps/customer/src/next/live/risk/bills.test.ts"],
} satisfies Feature;
