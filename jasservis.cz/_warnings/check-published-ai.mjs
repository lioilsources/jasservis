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
