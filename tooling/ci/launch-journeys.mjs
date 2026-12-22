// The launch is every order 1 journey and these, which the owner named into it from a later order.
export const LAUNCH_NAMED = [
  'J-derivatives-32',
  'J-derivatives-33',
  'J-portfolio-18',
  'J-portfolio-19',
  'J-derivatives-35',
  'J-derivatives-34',
  'J-charts-desk-21',
  'J-wallet-26',
  'J-charts-desk-20',
  'J-charts-desk-07',
  'J-charts-desk-12',
  'J-wallet-27',
];

export const isLaunch = (journey) => journey.order === 1 || LAUNCH_NAMED.includes(journey.id);
