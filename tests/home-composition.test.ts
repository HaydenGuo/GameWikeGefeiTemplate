import { expect, test } from 'vitest';
import { parseComposition, selectArticles, type Feed } from '../src/lib/home-composition';
import { briefToAnswers } from '../scripts/lib/site-brief';
const grid: Feed = {type:'recent',id:'new',columns:3,rows:4,layout:'grid'};
const editorial = {type:'editorial'};
const pool = Array.from({length:35}, (_,i)=>({path:`/items/${i}/`,category:i%2?'items':'bosses',updated:i}));
test('keep rows, offsets, source order, short feeds and curated order independent',()=>{
  expect(selectArticles(grid,pool)).toEqual(pool.slice(23).reverse());
  expect(selectArticles({...grid,columns:4,rows:5,offset:12},pool)).toEqual(pool.slice(3,23).reverse());
  expect(selectArticles({...grid,type:'category',category:'items'},pool).every(a=>a.category==='items')).toBe(true);
  expect(selectArticles({...grid,type:'picks',paths:['/items/1/','/items/4/']},pool)).toEqual([pool[1],pool[4]]);
  expect(selectArticles(grid,pool.slice(0,2))).toHaveLength(2);
  expect(parseComposition({homeModules:[grid,editorial,{...grid,id:'old'}]}).homeModules).toHaveLength(3);
});
test('reject malformed compositions before the first prompt',()=>{
  for (const bad of [{rows:0},{columns:7},{offset:-1},{rows:1.5},{id:'a b'},{layout:'slider'},{type:'category'},{type:'picks',paths:['//other/site/']},{html:'override'}]) {
    expect(()=>briefToAnswers({gameName:'Wiki',domain:'example.com', homeModules:[{...grid,...bad},editorial] as never})).toThrow('Home composition');
  }
  for (const homeModules of [[grid],[editorial],[grid,grid,editorial],[grid,editorial,editorial]]) expect(()=>parseComposition({homeModules})).toThrow();
  expect(()=>parseComposition({gameIdentity:{emblem:'https://example.com/x.svg'}})).toThrow();
});