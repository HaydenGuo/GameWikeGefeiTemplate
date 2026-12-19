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
require('./ci-task-tools.cjs').appendFixtures(file);
const sharp = require('sharp');
Promise.all(titles.map(async (material, i) => {
  const hue = (i*37+15)%360;
  const art = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="405" viewBox="0 0 720 405">
    <rect width="720" height="405" fill="hsl(${hue},28%,15%)"/>
    <g fill="none" stroke="#ffffff" opacity=".16">${Array.from({length:7},(_,k)=>`<circle cx="360" cy="202" r="${100+k*26}"/>`).join('')}</g>
    <g transform="rotate(${i%5*8-16} 360 200)"><path fill="hsl(${hue},68%,60%)" d="M240 185L313 66H411L480 185 360 341Z"/>
    <path fill="#fff" opacity=".45" d="M240 185L313 66 350 159 411 66 480 185Z"/><path fill="#000" opacity=".27" d="M350 159L480 185 360 341Z"/>
    <path d="M240 185L350 159 360 341Z" fill="#fff" opacity=".15"/></g>
    <text x="28" y="48" fill="#eee" font-family="sans-serif" font-size="20" letter-spacing="4">SAMPLE / ${String(i+1).padStart(2,'0')}</text></svg>`;
  await sharp(Buffer.from(art)).png().toFile(`src/assets/articles/ci-${i}.png`);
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

import ArticleImage from '~/components/mdx/ArticleImage.astro';
import specimen from '~/assets/articles/ci-${i}.png';

<ArticleImage src={specimen} alt="${material} workshop specimen" />

## Inspect the sample

Workshop specimen ${i+1}: ${material}. Read the label and check the material grade before committing resources. Compare the sample with the workshop register.

## Record the result

Use the ${material} entry to identify the tray, then return to the [forging guide](/guides/forging-guide/) for the next step.
`);
})).catch(error => { console.error(error); process.exitCode = 1; });
const recent = {type:'recent', id:'new', layout:'grid', columns:field?3:4, rows:field?4:5};
const bosses = {type:'category', category:'bosses', title:'Boss dossiers', id:'bosses', layout:field?'feature':'list', columns:2, rows:2};
const picks = {type:'picks',paths:['/guides/forging-guide/','/bosses/emberfang/'],title:'Editor picks',id:'picks',layout:field?'compact':'timeline',columns:2,rows:1};
const gallery = {...picks, id:'spotlight', title:'Field notes',layout:field?'overlay':'poster',paths:['/bosses/emberfang/','/guides/forging-guide/']};
fs.writeFileSync('src/config/palette.json',JSON.stringify({palette:field?'jade':'amber'}));
fs.writeFileSync('src/config/widget-design.json',JSON.stringify(field ? {
  layouts:{category:'rows',article:'right-rail'},
  components:{SiteHeader:'glass-bar',ArticleCover:'framed',TableOfContents:'panel'}
} : {
  layouts:{category:'db-catalog',article:'wiki-rail'},
  components:{SiteHeader:'glass-bar',QuickStart:'panel'}
}));
const modules = [{type:'steam'},
  ...(field
    ? [{type:'kpi-bar'},{type:'directory-rows',surface:'base'},recent,{type:'start'},bosses,picks,{type:'roadmap-steps',surface:'subtle'},{type:'quick-facts',surface:'base'},{type:'patch-banner',surface:'accent-tint'}]
    : [{type:'rank-split',surface:'subtle'},{type:'kpi-bar'},{type:'tier-lanes',surface:'base'},{type:'codes-snapshot',surface:'elevated'},{type:'start'},picks,bosses,recent,{type:'flagship-fan',surface:'subtle'},{type:'rarity-strip',surface:'base'},{type:'portal-cards',surface:'subtle'}]),
  {type:'recent',id:'older',title:'From the archive',layout:'timeline',columns:2,rows:2,offset:field?12:20},
  gallery, ...['decisions','showcase','editorial','popular','explore','closing'].map(type => ({type}))];
fs.writeFileSync('src/config/home-composition.json',JSON.stringify({
  homeModules:modules,
  gameIdentity:{
    hero:field?'panorama':'telemetry-split',
    texture:field?'contours':'blueprint',
    lettering:field?'gothic':'poster',
    polarity:field?'light':'dark',
    fontPair:field?'dark-fantasy':'tactical',
  },
}));
fs.appendFileSync(file, `

import StatBarsCard from '~/components/mdx/StatBarsCard.astro'
import TierBoard from '~/components/mdx/TierBoard.astro'
import QuickFactsGrid from '~/components/mdx/QuickFactsGrid.astro'

<QuickFactsGrid title="Encounter Facts" facts={[{ label: 'Phase', value: '3 Phases' }, { label: 'Weakness', value: 'Frost' }, { label: 'Arena', value: 'Ash Keep' }]} />
<StatBarsCard title="Emberfang Stats" badge="BOSS" stats={[{ label: 'HP', value: 90, max: 100 }, { label: 'FIRE', value: 85, max: 100 }, { label: 'SPEED', value: 62, max: 100 }]} />
<TierBoard title="Counter Tiers" tiers={[{ tier: 'S', items: [{ name: 'Frost Potion' }] }, { tier: 'A', items: [{ name: 'Strafe Build' }] }]} />
`);