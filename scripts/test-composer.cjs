'use strict';
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function main() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: {width:1366,height:850} });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(pathToFileURL(path.resolve(__dirname,'../docs/home-composer.html')).href);
    if (process.env.CI) await page.screenshot({path:'.gefei/parity/composer.png'});
    const el = id => page.locator('#'+id);
    const click = id => el(id).click();
    const disabled = async id => assert.ok(await el(id).isDisabled(), id);
    const add = async type => { await el('types').selectOption(type); await click('add'); };
    const apply = async value => {
      await el('json').fill(JSON.stringify(value));
      await click('apply');
    };
    const readConfig = async () => {
      await click('save');
      const data = JSON.parse(await el('json').inputValue());
      await click('close');
      return data;
    };
    const read = async () => (await readConfig()).homeModules;
    const active = page.locator('.block[aria-pressed=true] .tiles');
    const columns = () => active.evaluate(node=>getComputedStyle(node).gridTemplateColumns.split(' ').length);
    assert.equal(await page.locator('.hero').count(),1);
    // Exercise the real handle with pointer input, not synthetic Sortable callbacks.
    assert.equal(await page.evaluate(()=>window.Sortable?.version),'1.15.7');
    const drag = async (from,to) => {
      const rows=page.locator('#order button');
      const grip=await rows.nth(from).locator('.grip').boundingBox();
      const dest=await rows.nth(to).boundingBox();
      await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);
      await page.mouse.down();
      try {
        await page.mouse.move(dest.x+dest.width/2,dest.y+dest.height*(to>from?0.8:0.2),{steps:20});
        await page.locator('#order > button.moving:nth-child('+(to+1)+')').waitFor({state:'visible'});
      } finally { await page.mouse.up(); }
    };
    const initial=await read();
    await drag(0,2);
    assert.deepEqual(await read(),[initial[1],initial[2],initial[0]]);
    assert.equal(await el('kind').innerText(),'start');
    assert.equal(await page.locator('#canvas > :first-child').getAttribute('class'),'hero');
    assert.equal(await page.locator('.block').last().getAttribute('aria-pressed'),'true');
    await drag(2,0);
    assert.deepEqual(await read(),initial);
    await page.locator('#order button').nth(1).click();
    await disabled('remove');
    await page.getByText('4 × 5 · 20 位').click();
    assert.equal(await active.locator('i').count(),20);
    assert.equal(await columns(),4);
    const checkPhone = async count => {
      await click('phone');
      assert.equal(await columns(),1);
      assert.equal(await active.locator('i').count(),count);
      assert.equal(await active.evaluate(node=>new Set([...node.children].map(i=>i.offsetTop)).size),count);
    };
    await checkPhone(20);
    await click('wide');
    await page.getByText('3 × 4 · 12 位').click();
    assert.equal(await active.locator('i').count(),12);
    assert.equal(await columns(),3);
    await checkPhone(12);
    await click('wide');
    await click('clone');
    assert.equal(await el('id').inputValue(),'recent-2');
    await click('down'); await disabled('down');
    assert.equal((await read()).at(-1).id,'recent-2');
    await click('up'); await click('remove');
    await disabled('remove'); await disabled('clone');
    await add('category'); await disabled('save');
    await el('category').fill('how-to');
    await el('id').fill('recent-1'); await disabled('save');
    await el('id').fill('guides');
    await el('columns').fill('6'); await el('rows').fill('10');
    await el('offset').fill('501'); await disabled('save');
    await el('offset').fill('500');
    const title = '<img src=x onerror="window.executed=true">';
    await el('title').fill(title);
    for (const layout of ['list','timeline','feature','compact','grid']) {
      await el('layout').selectOption(layout);
      assert.ok(await active.evaluate((node,key)=>node.classList.contains(key),layout));
    }
    assert.equal(await active.locator('i').count(),60);
    await add('picks'); await disabled('save');
    await el('paths').fill('/tips/a/\n/tips/b/');
    const before = await read();
    assert.deepEqual(before.at(-1).paths,['/tips/a/','/tips/b/']);
    assert.deepEqual(before.at(-2),{type:'category',id:'guides',category:'how-to',title,offset:500,layout:'grid',columns:6,rows:10});
    const recent=before[1], editorial={type:'editorial'};
    await click('load');
    await el('json').fill('{'); await click('apply');
    assert.match(await el('feedback').innerText(),/JSON/);
    for (const bad of [null,[],[recent],[editorial],[...before,editorial],[...before,recent],
      ...[{columns:7},{rows:0},{rows:1.5},{layout:'unknown'},{id:'Bad'},{type:'hero'},
        {category:'extra'},{paths:['/a/b/']},
        {type:'category',category:'abc',paths:['/a/b/']},{type:'picks',category:'abc',paths:['/a/b/']},
        {type:'picks',paths:['//outside.example/']},{type:'picks',paths:['/a/b/','/a/b/']}
      ].map(change=>[{...recent,...change},editorial])]) {
      await apply(bad);
      assert.ok(await el('apply').isVisible());
      assert.ok(await el('feedback').innerText());
    }
    await click('close'); assert.deepEqual(await read(),before);
    for (const feed of before.slice(-2)) {
      await click('load'); await apply([recent,feed,editorial]);
      await click('remove'); await disabled('remove');
      assert.deepEqual(await read(),[feed,editorial]);
      await click('load'); await apply([feed,editorial]);
      await disabled('remove');
      await add('recent');
      const fresh=(await read())[1];
      assert.equal(fresh.type,'recent');
      assert.ok(!('category' in fresh) && !('paths' in fresh));
      await click('up'); await disabled('up');
      await click('remove'); await disabled('remove');
    }
    const full=[editorial,...Array.from({length:23},(_,i)=>({...recent,id:'news-'+i}))];
    await click('load'); await apply([...full,{type:'steam'}]);
    assert.ok(await el('apply').isVisible());
    await apply(full); await disabled('add');
    await page.locator('#order button').nth(1).click(); await disabled('clone');
    const gameIdentity={hero:'panorama',texture:'contours',lettering:'gothic',emblem:'/images/game/crest.svg'};
    const config={homeModules:before,gameIdentity};
    await click('load'); await apply(config);
    await click('down');
    assert.deepEqual(await readConfig(),{homeModules:[before[1],before[0],...before.slice(2)],gameIdentity});
    await click('up');
    await click('load');
    for (const bad of [{homeModules:initial,ignored:'not exported'},
      ...[null,[],false,{hero:'bad'},{texture:'bad'},{lettering:'bad'},{emblem:12},
        {emblem:'/images/../bad.svg'},{emblem:'https://example.org/a.png'},{other:1}]
        .map(gameIdentity=>({homeModules:initial,gameIdentity})),
      {homeModules:[],gameIdentity:{hero:'dispatch'}}]) {
      await apply(bad);
      assert.ok(await el('apply').isVisible());
      assert.match(await el('feedback').innerText(),bad.ignored ? /ignored/ : bad.homeModules.length ? /gameIdentity/ : /homeModules/);
    }
    await click('close');
    assert.deepEqual(await readConfig(),config);
    await click('load'); await apply(before);
    assert.deepEqual(await readConfig(),config);
    assert.deepEqual(await read(),before);
    assert.equal(await page.locator('img').count(),0);
    assert.equal(await page.evaluate(()=>!!window.executed),false);
    assert.equal(await page.locator('.block strong').nth(3).innerText(),title);
    for (const width of [1024,390,320]) {
      await page.setViewportSize({width,height:780});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),String(width));
    }
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text;}}}));
    await click('save'); await click('copy');
    assert.deepEqual(JSON.parse(await page.evaluate(()=>window.copied)),config);
    const [download]=await Promise.all([page.waitForEvent('download'),click('download')]);
    assert.equal(download.suggestedFilename(),'home-modules.json');
    assert.equal(await download.failure(),null);
    const downloaded=await require('node:fs/promises').readFile(await download.path(),'utf8');
    assert.deepEqual(JSON.parse(downloaded),config);
    await page.reload();
    assert.deepEqual(await readConfig(),{homeModules:initial});
    await click('load'); await el('json').fill(downloaded); await click('apply');
    assert.deepEqual(await readConfig(),config);
    await click('load'); await apply({homeModules:initial,gameIdentity:{}});
    assert.deepEqual(await readConfig(),{homeModules:initial,gameIdentity:{}});
    await page.setViewportSize({width:1366,height:850});
    await page.reload();
    await page.locator('#sources summary').click();
    const upload = text=>el('homepage').setInputFiles({name:'index.html',mimeType:'text/html',buffer:Buffer.from(text)});
    const titles = ()=>page.locator('.sample b').allTextContents();
    const choose = index=>el('scheme').selectOption({index});
    const built=path.resolve(__dirname,'../dist/index.html');
    if (process.env.CI || require('node:fs').existsSync(built)) {
      await el('homepage').setInputFiles(built);
      await page.locator('.sample b').first().waitFor();
      assert.ok((await titles())[0].trim());
      assert.match(await page.locator('.sample').first().innerText(),/\/[\w-]+\/[\w-]+\//);
      console.log('Imported built homepage');
    }
    const requests=[];
    page.on('request',req=>{if(req.url().includes('probe.invalid')) requests.push(req.url());});
    await upload(`<base href="https://probe.invalid/"><script>window.executed=true</script>
      <iframe src="https://probe.invalid/frame"></iframe><img src="https://probe.invalid/pixel" onerror="window.executed=true">
      <a data-shelf="a" href="javascript:alert(1)"><h3>Reject</h3></a>
      <a data-home-slot="recent_update" href="/zh/guides/a/"><h3>Old</h3><img src="/images/a.png"></a>
      <a data-shelf="b" href="/zh/guides/a/"><h3>Old</h3><time datetime="2026-01-01"></time></a>
      <a data-shelf="b" href="/zh/items/b/"><h3>新 &lt;img&gt;</h3><time datetime="2026-02-01"></time><img src="https://probe.invalid/cover"></a>
      <a data-home-slot="recent_update" href="/zh/items/c/" data-home-item="Undated"></a>`);
    await page.getByText(/去重 3 篇/).waitFor();
    assert.deepEqual(await titles(),['新 <img>','Old','Undated']);
    assert.match(await el('canvas').innerText(),/显示 3 \/ 12 · 样本不足/);
    assert.match(await el('canvas').innerText(),/2026-02-01/);
    assert.match(await el('canvas').innerText(),/\/zh\/items\/b\//);
    assert.equal(await page.locator('img,iframe').count(),0);
    assert.deepEqual(requests,[]);
    assert.equal(await page.evaluate(()=>!!window.executed),false);
    // Emulate a directory selection without writing a fixture to disk.
    await el('assets').evaluate(input=>{
      const canvas=document.createElement('canvas');
      const pixels=Uint8Array.from(atob(canvas.toDataURL().split(',')[1]),c=>c.charCodeAt(0));
      const file=new File([pixels],'a.png',{type:'image/png'});
      Object.defineProperty(file,'webkitRelativePath',{value:'dist/images/a.png'});
      const dt=new DataTransfer(); dt.items.add(file); input.files=dt.files;
      input.dispatchEvent(new Event('change'));
    });
    const cover=page.locator('.sample img');
    await cover.scrollIntoViewIfNeeded();
    assert.ok(await cover.evaluate(async img=>{await img.decode();return img.src.startsWith('blob:') && img.naturalWidth>0;}));
    for (const layout of ['overlay','poster','list','feature','compact','timeline','grid']) {
      await el('layout').selectOption(layout);
      assert.equal(await page.locator('.tiles.'+layout+' .sample').count(),3);
    }
    await click('phone');
    await page.setViewportSize({width:390,height:850});
    assert.equal(await columns(),1);
    assert.equal(await active.locator('.sample').count(),3);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.setViewportSize({width:1366,height:850});
    await click('wide');
    await el('offset').fill('1'); await el('columns').fill('1'); await el('rows').fill('1');
    assert.deepEqual(await titles(),['Old']);
    const draftA=await readConfig();
    await choose(1);
    assert.equal(await el('layout').inputValue(),'list');
    const draftB={homeModules:[{...recent,type:'category',category:'items'},editorial],gameIdentity};
    await click('load'); await apply(draftB);
    assert.deepEqual(await titles(),['新 <img>','Undated']);
    await choose(2);
    assert.equal(await el('layout').inputValue(),'feature');
    const draftC={homeModules:[{...recent,type:'picks',paths:['/items/c/','/items/missing/','/guides/a/']},editorial]};
    await click('load'); await apply(draftC);
    assert.deepEqual(await titles(),['Undated','Old']);
    assert.match(await el('canvas').innerText(),/手选未命中 1/);
    for (const [index,draft] of [draftA,draftB,draftC].entries()) {
      await choose(index); assert.deepEqual(await readConfig(),draft);
      await click('save');
      const [file]=await Promise.all([page.waitForEvent('download'),click('download')]);
      assert.deepEqual(JSON.parse(await require('node:fs/promises').readFile(await file.path(),'utf8')),draft);
      await click('close');
    }
    await upload('<h1>No articles</h1>');
    await page.getByText(/未识别到文章/).waitFor();
    assert.deepEqual(await titles(),[]);
    assert.match(await el('canvas').innerText(),/样本无匹配/);
    await click('clearData');
    assert.match(await el('notice').innerText(),/未导入数据/);
    assert.deepEqual(await readConfig(),draftC);
    // Simulate opening the HTML by itself, without the vendor directory.
    await page.route('**/vendor/Sortable.min.js',route=>route.abort());
    await page.reload();
    assert.equal(await page.locator('.grip').count(),0);
    await click('up');
    assert.deepEqual(await read(),[initial[1],initial[0],initial[2]]);
    await click('down');
    assert.deepEqual(await read(),initial);
    assert.deepEqual(errors,[]);
    // Verify new module round-trip with designProfile, palette, widgetDesign, polarity, fontPair
    await page.reload();
    const richDraft = {
      designProfile: 'tactical',
      palette: 'gold',
      widgetDesign: { layouts: { category: 'db-catalog', article: 'wiki-rail' }, components: { SiteHeader: 'glass-bar' } },
      gameIdentity: { hero: 'telemetry-split', polarity: 'dark', fontPair: 'tactical' },
      homeModules: [{ type: 'kpi-bar', surface: 'subtle' }, { type: 'directory-rows' }, { type: 'recent', id: 'bento-1', layout: 'bento', columns: 4, rows: 1 }, { type: 'editorial' }],
    };
    await page.locator('#load').click();
    await page.locator('#json').fill(JSON.stringify(richDraft));
    await page.locator('#apply').click();
    await page.locator('#save').click();
    const roundTripped = JSON.parse(await page.locator('#json').inputValue());
    assert.deepEqual(roundTripped, richDraft);
    await page.locator('#close').click();
    // Smoke-test docs/module-catalog.html
    await page.goto(pathToFileURL(path.resolve(__dirname,'../docs/module-catalog.html')).href);
    assert.ok(await page.locator('.card').count() >= 35, 'module catalog should render >= 35 cards');
    if (process.env.CI) await page.screenshot({path:'.gefei/parity/module-catalog.png'});
    assert.deepEqual(errors,[]);
    console.log('Home composer + module catalog: Chromium checks passed');
  } finally { await browser.close(); }
}
main().catch(error=>{ console.error(error); process.exitCode=1; });
