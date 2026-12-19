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

// These additional articles live only in the ephemeral checkout. Exercise full
// capacities with distinct published URLs, never pad a real feed with repeats.
const field = profile === 'field';
const titles = ['Coal','Quartz','Iron','Silver','Gold','Ruby','Sapphire','Opal','Flint','Copper','Amber','Jade','Salt','Clay','Pearl','Slate','Granite','Bronze','Steel','Marble'];
titles.forEach((material, i) => {
  const date = `2026-11-${String(i+1).padStart(2,'0')}`;
  const title = `${material} • Workshop notes`;
  fs.writeFileSync(`src/content/wiki/en/items/sample-${i}.mdx`, `---
title: '${title}'
draft: false
description: 'Workshop record for ${material}: inspect the stored material, identify its grade and review the sample before choosing a crafting station.'
category: 'items'
date: ${date}
lastModified: ${date}
gameVersion: 'v2.5'
author: 'Forge Master Kael'
tags: ['workshop', '${material}']
summary: 'Inspect ${material} at the workshop, check its grade and compare the result with the record for tray ${i+1}.'
---

## Inspect the sample

Workshop specimen ${i+1}: ${material}. Read the label and check the material grade before committing resources. Compare the sample with the workshop register.

## Record the result

Use the ${material} entry to identify the tray, then return to the [forging guide](/guides/forging-guide/) for the next step.
`);
});
const recent = {type:'recent', id:'new', layout:'grid', columns:field?3:4, rows:field?4:5};
const bosses = {type:'category', category:'bosses', title:'Boss dossiers', id:'bosses', layout:field?'feature':'list', columns:2, rows:2};
const picks = {type:'picks',paths:['/guides/forging-guide/','/bosses/emberfang/'],title:'Editor picks',id:'picks',layout:field?'compact':'timeline',columns:2,rows:1};
const modules = [{type:'steam'}, ...(field ? [recent,{type:'start'},bosses,picks] : [{type:'start'},picks,bosses,recent]),
  {type:'recent',id:'older',title:'From the archive',layout:'timeline',columns:2,rows:2,offset:field?12:20},
  ...['decisions','showcase','editorial','popular','explore','closing'].map(type => ({type}))];
fs.writeFileSync('src/config/home-composition.json',JSON.stringify({homeModules:modules,gameIdentity:{hero:field?'panorama':'dispatch',texture:field?'contours':'blueprint',lettering:field?'gothic':'poster'}}));