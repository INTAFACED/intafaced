// Prints the step that lives one day on a test machine:
//   node tooling/life/step.mjs lost first > /tmp/lost-first.js && node hand.mjs run /tmp/lost-first.js --branch <branch> --own-prices
const [goes = 'well', bad = 'all'] = process.argv.slice(2);
const days = {
  well: ['all'],
  rush: ['all'],
  limit: ['all'],
  savings: ['all'],
  lost: ['first', 'second', 'all'],
  twice: ['first', 'second', 'all'],
  restart: ['first', 'second', 'all'],
};
if (!days[goes]?.includes(bad)) {
  console.error('well | rush | limit | savings | lost, twice or restart with first or second');
  process.exit(1);
}
const [file, name, more] =
  goes === 'savings' ? ['life', goes, {}] : ['rush', 'limit'].includes(goes) ? [goes, goes, {}] : ['life', 'live', { goes, bad }];
console.log(`const { ${name} } = await import(\`\${process.cwd()}/tooling/life/${file}.mjs\`);
const { faults, missing = [] } = await ${name}({ t, kit, print, ...${JSON.stringify(more)} });
const not = [faults.length && \`\${faults.length} things don't hold\`, missing.length && \`incomplete: \${missing.length} not seen\`].filter(Boolean);
if (not.length) throw new Error(not.join(', '));`);
