export default {
  name: 'Ask from Raycast',
  called: ['raycast', 'launcher', 'menu bar', 'mac widget', 'ask from anywhere'],
  for: 'Answers “am I safe?” and more in one sentence without opening the app.',
  never: ['It answers with the app’s own code, so both say the same.', 'It only reads.'],
  reads: ['position', 'protection', 'price', 'balance'],
  on: { desktop: 'apps/raycast/src', phone: 'not on the phone' },
  code: ['apps/raycast/src'],
  proof: ['apps/raycast/src/answer.test.ts', 'apps/raycast/src/look.test.ts', 'apps/raycast/src/bundle.test.ts'],
};
