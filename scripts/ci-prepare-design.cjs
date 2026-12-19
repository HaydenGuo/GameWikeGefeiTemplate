const fs = require('node:fs');
const assert = require('node:assert/strict');
const profile = process.argv[2];
assert.ok(['field', 'tactical'].includes(profile));
const file = 'src/content/wiki/en/bosses/emberfang.mdx';
const article = fs.readFileSync(file, 'utf8');
assert.ok(!article.includes('ci-field-index'), 'FieldIndex fixture already present');
fs.writeFileSync('src/config/wiki-design.json', JSON.stringify({ profile }));
fs.appendFileSync(file, `

import FieldIndex from '~/components/mdx/FieldIndex.astro'

<FieldIndex
  id="ci-field-index"
  title="Emberfang quick counters"
  labels={{ group: 'Action', condition: 'Phase', all: 'All', clear: 'Clear', empty: 'No counters' }}
  items={[
    { id: 'volley', name: 'Volley', group: 'Dodge', condition: 'Opening', answer: 'Strafe right to avoid the volley.' },
    { id: 'rings', name: 'Fire rings', group: 'Dodge', condition: 'Enrage', answer: 'Jump over the fire rings.' },
    { id: 'frost', name: 'Frost potion', group: 'Prepare', condition: 'Enrage', answer: 'Drink a frost potion.' },
  ]}
/>
`);
