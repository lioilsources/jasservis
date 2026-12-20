import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
const root=new URL('../',import.meta.url),where=new URL('wp-content/themes/jasservis-2026/topic-search/',root);
const {loadCatalog}=await import(new URL('catalog.mjs',where));
const {protectedWords}=await import(new URL('fallback-policy.mjs',where));
const {publishedCatalogue,preparePublished,verifiedArticle,publishedPaths}=await import(new URL('published-guides.mjs',where));
const extras=['rady-pro-ridice/radio-foobar-test/','rady-pro-ridice/radio-obscured-test/'];
const extraHtml=(slug,robots='')=>`<html lang="cs"><head><link rel="canonical" href="https://jasservis.cz/${slug}"><meta name="description" content="Driver guide"><meta name="robots" content="${robots}"></head><main><h1>Automaticky přidaná rada</h1></main></html>`;
function sitemap(list){return '<urlset>'+list.map(x=>'<url><loc>https://jasservis.cz/'+x+'</loc></url>').join('')+'</urlset>';}
const lists=[];
for(const lang of ['cs','en','de']){
 const lp=lang==='cs'?'':lang+'/',path=lp+'rady-pro-ridice/';
 const files=(await readdir(new URL(path,root),{withFileTypes:true})).filter(f=>f.isDirectory());
 const selected=[], real=[];
 for(const a of files){
  try{const h=await readFile(new URL(path+a.name+'/index.html',root),'utf8');if(!/http-equiv="refresh"/i.test(h))selected.push(path+a.name+'/');if(verifiedArticle(h,'rady-pro-ridice/'+a.name+'/',lang)&&!/^kontrolky-(audi|cupra|seat|skoda|volkswagen|volkswagen-uzitkove-vozy)$/.test(a.name))real.push('rady-pro-ridice/'+a.name+'/');}catch(e){if(e.code!=='ENOENT')throw e;}
 }
 lists.push(...selected);
 const b=await loadCatalog(async f=>new Response(await readFile(new URL(lp+'kontrolky-a-vystrazna-hlaseni/'+f,root))),true);
 const c=await publishedCatalogue(b,sitemap(selected),lang);
 assert.deepEqual(publishedPaths(sitemap(selected),lang),real.sort());
 assert.equal(c.records.filter((r,i)=>c.projected[i]===i).length,real.length);
 console.log(lang,real.length,'canonical eligible published pages');
}
const base=await loadCatalog(async f=>new Response(await readFile(new URL('kontrolky-a-vystrazna-hlaseni/'+f,root))),true);
const xml0=sitemap(lists),xml1=sitemap([...lists,...extras]);
const old=await publishedCatalogue(base,xml0,'cs'),add=await publishedCatalogue(base,xml1,'cs');
assert.notEqual(old.version,add.version);
const q7Prefix='rady-pro-ridice/audi-q7-';
const q7Candidates=q=>preparePublished(q,old,protectedWords).list.map(i=>old.records[i].path);
if(lists.some(path=>path.startsWith(q7Prefix))){
 assert.ok(q7Candidates('Audi Q7 palubní kamera').includes(q7Prefix+'palubni-kamera/'));
 for(const q of ['palubní kamera', 'nabíjení telefonu', 'Audi A6 palubní kamera'])
  assert.ok(q7Candidates(q).every(path=>!path.startsWith(q7Prefix)),q);
}

assert.equal(preparePublished('foobar',old,protectedWords).list.length,0);
const {ids,list}=preparePublished('foobar',add,protectedWords);
assert.equal(add.records[list[0]].path,extras[0]);
assert.deepEqual(preparePublished('foobar a nebrzdí',add,protectedWords).list,[]);
assert.equal(verifiedArticle(extraHtml(extras[1],'noindex'),extras[1],'cs'),null);
assert.equal(verifiedArticle(extraHtml(extras[1]).replace('jasservis.cz','evil.test'),extras[1],'cs'),null);
assert.equal(verifiedArticle(extraHtml(extras[1]).replace('name="robots"','http-equiv="refresh"'),extras[1],'cs'),null);
const removed=await publishedCatalogue(add,sitemap(lists),'cs');
assert.equal(preparePublished('foobar',removed,protectedWords).list.length,0);
console.log('PASS: new published guide appears and disappears without manual catalogue changes; redirect, noindex and foreign URL rejected.');

// Exercise the same Pages worker as production, without contacting Cloudflare.
const {default:worker}=await import('../_worker.js');
const {catalogueMode,conversationSections}=await import(new URL('published-guides.mjs',where));
const {production}=await import(new URL('catalog.mjs',where));
const fixture='nezavisle-topeni-nefunguje';
const file=await readFile(new URL('rady-pro-ridice/'+fixture+'/index.html',root),'utf8');
const candidate=preparePublished('topení ovladač',old,protectedWords);
const words=candidate.ids.map(id=>old.words[id]);
const parts=conversationSections(file,'rady-pro-ridice/'+fixture+'/','cs',words);
assert.ok(parts.length>0);
assert.deepEqual(conversationSections(file,'rady-pro-ridice/'+fixture+'/','en',words),[]);
let reply='A1',calls=0;
const env={
 JS_ADVISOR_AI_ENABLED:'1',
 ADVISOR_AI_COUNTS:{prepare(){throw Error('unexpected write');}},
 ASSETS:{async fetch(req){
  const path=new URL(req.url).pathname;
  return new Response(path==='/sitemap.xml'?xml0:await readFile(new URL('.'+path+(path.endsWith('/')?'index.html':''),root)));
 }},
 AI:{async run(model,{messages}){
  calls++;
  const {keywords,pages}=JSON.parse(messages[1].content);
  assert.deepEqual(keywords,words);
  const target=pages.find(row=>row.includes(parts[0].title));
  if(!target)throw Error('missing section');
  if(reply==='offline')throw Error('quota');
  return {response:reply==='A1'?target[0]+'1':reply};
 }}
};
const body={lang:'cs',ids:candidate.ids,v:old.version,mode:catalogueMode};
let clientIP='192.0.2.1';
const post=(payload=body,path='zaloha')=>worker.fetch(new Request(production+'/api/asistent-tema-'+path,{
 method:'POST',headers:{origin:'https://jasservis.cz','content-type':'application/json',...(clientIP?{'CF-Connecting-IP':clientIP}:{})},body:JSON.stringify(payload)
}),env);
assert.equal((await (await post({},'stav')).json()).dialogue,false);
env.JS_ADVISOR_FREE_CONFIRMED='1';
assert.equal((await post({...body,query:'not allowed'})).status,422);
assert.equal(calls,0);
const selected=await (await post()).json();
assert.equal(selected.selected,0,JSON.stringify({selected,words,paths:candidate.list.map(i=>old.records[i].path)}));
assert.equal(selected.sections[0].id,parts[0].id);
assert.equal(calls,1);
reply='A1 extra advice';
assert.equal((await post()).status,502);
reply='offline';
assert.equal((await post()).status,503);
env.JS_ADVISOR_AI_ENABLED='0';
assert.equal((await post()).status,503);
assert.equal(calls,3);

// No real credentials or paid requests. Exercise the exact production SQL on
// Node versions with built-in SQLite. Other runners still check the off state.
env.JS_ADVISOR_AI_ENABLED='1';
const gptRequest={...body,mode:'published-gpt-click-v1'};
assert.equal((await post(gptRequest)).status,503);
assert.equal((await (await post({},'stav')).json()).gpt,false);
const sqlite=await import('node:sqlite').catch(()=>null);
if(sqlite){
 const db=new sqlite.DatabaseSync(':memory:');
 const clock=Date.now;
 clientIP='192.0.2.10';
 let now=Date.parse(new Date().toISOString().slice(0,7)+'-10T12:00:00Z');
 Date.now=()=>now;
 env.ADVISOR_AI_COUNTS={async batch(queries){
  db.exec('BEGIN');
  try{const results=queries.map(q=>q.run());db.exec('COMMIT');return results;}
  catch(e){db.exec('ROLLBACK');throw e;}
 },prepare(sql){
  let params=[];
  return {
   bind(...args){params=args;return this;},
   run(){return {success:true,meta:db.prepare(sql).run(...params)};},
   first(){return db.prepare(sql).get(...params);}
  };
 }};
 env.JS_ADVISOR_OPENAI_KEY='sk-test-only';
 const original=globalThis.fetch;
 let paid=0,token='A';
 try{
  globalThis.fetch=async (url,options)=>{
   paid++;
   assert.equal(url,'https://api.openai.com/v1/responses');
   assert.equal(options.redirect,'manual');
   const data=JSON.parse(options.body);
   assert.equal(data.store,false);
   assert.equal(data.max_output_tokens,16);
   assert.equal(data.model,'gpt-5.4-mini');
   assert.deepEqual(JSON.parse(data.input).keywords,words);
   assert.ok(Buffer.byteLength(options.body)<=2048);
   return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:token}]}]});
  };
  assert.equal((await (await post({},'stav')).json()).gpt,true);
  assert.equal((await post({...gptRequest,query:'forbidden'})).status,422);
  assert.equal(paid,0);
  const choice=await (await post(gptRequest)).json();
  assert.equal(choice.source,'openai');
  assert.equal(choice.id,candidate.list[0]);
  token='A with extra advice';
  assert.equal((await post(gptRequest)).status,503);
  assert.equal(paid,2);
  token='X';
  const ask=async()=> (await post(gptRequest)).status;
  const lastSlot=async()=>assert.deepEqual((await Promise.all([ask(),ask()])).sort(),[200,429]);
  const start=now;
  await lastSlot();
  assert.equal(paid,3);
  now+=59999;
  assert.equal(await ask(),429);
  clientIP='192.0.2.2';
  assert.equal(await ask(),200);
  clientIP='192.0.2.10';
  now++;
  for(let i=0;i<2;i++){
   for(let j=0;j<3;j++)assert.equal(await ask(),200);
   now+=60000;
  }
  await lastSlot();
  assert.equal(paid,11);
  now=start+86400000-1;
  assert.equal(await ask(),429);
  assert.equal(db.prepare('SELECT attempts FROM advisor_gpt_month').get().attempts,11);
  now++;
  assert.equal(await ask(),200);
  const rows=db.prepare('SELECT client,stamp FROM advisor_gpt_window').all();
  assert.equal(rows.length,9);
  assert.ok(rows.every(r=>/^[a-f0-9]{64}$/.test(r.client)&&r.stamp>start));
  clientIP='';
  assert.equal(await ask(),503);
  assert.equal(paid,12);
  clientIP='192.0.2.3';
  db.exec('UPDATE advisor_gpt_month SET attempts=999');
  await lastSlot();
  assert.equal(db.prepare('SELECT attempts FROM advisor_gpt_month').get().attempts,1000);
  assert.equal((await (await post({},'stav')).json()).gpt,false);
  assert.equal(await ask(),429);
  assert.equal(paid,13);
  db.exec('UPDATE advisor_gpt_month SET attempts=0');
  clientIP='192.0.2.7';
  env.JS_ADVISOR_OPENAI_KEY='sk-test-only\n';
  globalThis.fetch=async (url,options)=>{
   assert.equal(options.headers.Authorization,'Bearer sk-test-only');
   return Response.json({error:{code:'invalid_api_key',message:'private data'}},{status:401});
  };
  assert.deepEqual(await (await post(gptRequest)).json(),{source:'local',reason:'credential'});
  let redirects=0;
  globalThis.fetch=async (url,options)=>{
   redirects++;
   assert.equal(options.redirect,'manual');
   return Response.redirect('https://example.org/');
  };
  assert.deepEqual(await (await post(gptRequest)).json(),{source:'local',reason:'redirect'});
  assert.equal(redirects,1);
  env.ADVISOR_AI_COUNTS.batch=async()=>{throw Error('private data');};
  assert.deepEqual(await (await post(gptRequest)).json(),{source:'local',reason:'counter'});
  console.log('PASS: GPT opt-in, rolling limits per IP, concurrent last slots, monthly cap');
 }finally{Date.now=clock;globalThis.fetch=original;db.close();}
}
