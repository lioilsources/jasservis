import {normalize,termsFor} from './catalog.mjs?v=2';

export const catalogueMode='published-v1';
const publicHost='https://jasservis.cz';
const languages=new Set(['cs','en','de']);
const guidePath=/^rady-pro-ridice\/([a-z0-9]+(?:-[a-z0-9]+)*)\/$/;
const hubs=new Set(['audi','cupra','seat','skoda','volkswagen','volkswagen-uzitkove-vozy'].map(s=>'kontrolky-'+s));
const generic=new Set('jasservis servis rady ridice problem reseni zavada informace auto vozu poradna guide fahrer workshop'.split(' '));
const wordsOf=s=>normalize(s).match(/[a-z][a-z0-9]{2,34}/g)||[];

function prefix(lang){return lang==='cs'?'/':'/'+lang+'/';}
export function publishedPaths(xml,lang) {
 if(!languages.has(lang)||typeof xml!=='string'||xml.length>650000||!/<urlset\b/i.test(xml))throw Error('publication index');
 const front=publicHost+prefix(lang);
 const found=new Set();
 for(const [,location] of xml.matchAll(/<loc>\s*([^<>\s]+)\s*<\/loc>/gi)){
  if(!location.startsWith(front))continue;
  const path=location.slice(front.length),m=guidePath.exec(path);
  if(m&&path.length<=150&&!hubs.has(m[1]))found.add(path);
 }
 if(!found.size||found.size>800)throw Error('publication index');
 return [...found].sort();
}

// The sitemap is already regenerated from the public artifact on every release.
// A new article is discoverable immediately by the words of its public slug,
// even before the richer editorial search index is regenerated.
export async function publishedCatalogue(base,xml,lang) {
 const paths=publishedPaths(xml,lang), allowed=new Set(paths), rootIds=new Map();
 const records=base.records.slice(),words=base.words.slice(),stemIds=new Map(words.map((w,i)=>[w,i]));
 const hits=base.hits.map(a=>a.slice());
 for(let i=0;i<records.length;i++)if(allowed.has(records[i].path))rootIds.set(records[i].path,i);
 for(const p of paths){
  let i=rootIds.get(p);
  const title=p.split('/')[1].replace(/-/g,' ');
  if(i===undefined){i=records.length;rootIds.set(p,i);records.push({path:p,title});}
  for(const w of new Set(wordsOf(title))){
   if(generic.has(w))continue;
   if(!stemIds.has(w)){stemIds.set(w,words.length);words.push(w);hits.push([]);}
   const arr=hits[stemIds.get(w)];
   if(!arr.some((v,j)=>j%2===0&&v===i))arr.push(i,950);
  }
 }
 const projected=records.map(r=>rootIds.get(r.path.split('#')[0])??-1);
 const fingerprint=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([catalogueMode,lang,base.version,paths]))));
 const version=Array.from(fingerprint.slice(0,8),n=>n.toString(16).padStart(2,'0')).join('');
 return {records,words,ids:stemIds,hits,projected,version};
}

export function publishedCandidates(cat,ids,protectedWords) {
 if(!ids.length||protectedWords(ids.map(i=>cat.words[i]).join(' ')))return [];
 const q7Model=ids.some(i=>cat.words[i]==='q7');
 const score=new Map();
 for(const id of ids){
  const best=new Map(),table=cat.hits[id]||[];
  for(let i=0;i<table.length;i+=2){
   const root=cat.projected[table[i]],n=table[i+1]/100;
   if(root>=0&&(q7Model||!cat.records[root].path.startsWith('rady-pro-ridice/audi-q7-')))
    best.set(root,Math.max(best.get(root)||0,n));
  }
  for(const [root,n] of best)score.set(root,(score.get(root)||0)+n);
 }
 const top=[...score].sort((a,b)=>b[1]-a[1]||a[0]-b[0]),threshold=Math.max(6,(top[0]?.[1]||0)*0.68);
 return top.filter(([,score])=>score>=threshold).slice(0,5).map(([id])=>id);
}
export function preparePublished(question,c,protectedWords){
 const ids=protectedWords(question)?[]:termsFor(question,c);
 return {ids,list:publishedCandidates(c,ids,protectedWords)};
}
function attributes(tag){
 return Object.fromEntries([...tag.matchAll(/\b([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([,k,a,b])=>[k.toLowerCase(),a??b]));
}
function caption(raw){
 const mapping={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
 return (raw||'').replace(/<[^>]*>/g,'').replace(/&(amp|lt|gt|quot|apos|nbsp);/gi,(_,k)=>mapping[k.toLowerCase()]).replace(/[\s\u00ad]+/g,' ').trim().slice(0,180);
}

// Only published, canonical, indexable article pages qualify as links. Never
// send a title read from a redirect, an external page, or an unpublished path.
export function verifiedArticle(html,path,lang){
 if(typeof html!=='string'||html.length>600000||!languages.has(lang)||!guidePath.test(path))return null;
 const head=html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1];
 const main=html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
 if(!head||!main||attributes(html.match(/<html\b[^>]*>/i)?.[0]||'').lang!==lang)return null;
 const canonical=(head.match(/<link\b[^>]*>/gi)||[]).map(attributes).filter(a=>a.rel?.toLowerCase()==='canonical');
 if(canonical.length!==1||canonical[0].href!==publicHost+prefix(lang)+path)return null;
 const meta=(head.match(/<meta\b[^>]*>/gi)||[]).map(attributes);
 if(meta.some(a=>a['http-equiv']?.toLowerCase()==='refresh'||/^(robots|googlebot)$/i.test(a.name||'')&&/\b(noindex|none)\b/i.test(a.content||'')))return null;
 const titles=Array.from(main.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi));
 if(titles.length!==1||!meta.some(a=>a.name?.toLowerCase()==='description'&&a.content?.trim()))return null;
 return caption(titles[0][1])||null;
}

// Use only complete, short, plain-text sections from a verified guide.
// Keep procedural lists, tables and warnings in the context of the full page.
export function conversationSections(html,path,lang,keywords) {
 if(!verifiedArticle(html,path,lang))return [];
 const sections=[];
 for(const [,id,heading,raw] of html.matchAll(/<section class="article-section" id="(article-[a-z0-9-]+)"[^>]*>\s*<h2[^>]*>([^<]+)<\/h2>\s*((?:<p>[^<>]{1,560}<\/p>\s*){1,4})<\/section>/g)){
  if(/^article-(?:now|action|related|vehicles|sources|service|emergency|safety)/.test(id))continue;
  const title=caption(heading);
  const text=raw.replace(/<\/?p>/g,' ').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
  const tokens=new Set(wordsOf(title+' '+text));
  const score=keywords.filter(word=>tokens.has(normalize(word))).length;
  if(score && text.length>=45 && text.length<=560 && title && title.length<=105)sections.push({id,title,text,score});
 }
 return sections.sort((a,b)=>b.score-a.score).slice(0,3).map(({id,title,text})=>({id,title,text}));
}
