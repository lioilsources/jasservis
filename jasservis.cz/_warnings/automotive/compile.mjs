// Run with node compile.mjs [--check]. Only reviewed fields enter the public pages.
import {readFileSync as read, writeFileSync as write,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
let version;
function table(name) {
  const {version:v,records}=JSON.parse(read('automotive-'+name+'.json'));
  assert(v && v===(version??=v) && Array.isArray(records),name);
  assert(records.every(r=>r.id && typeof r.id==='string') && records.length===new Set(records.map(r=>r.id)).size,name);
  return records;
}
table('test-cases').forEach(t=>assert(t.query && ['cs','en','de'].includes(t.language) && (t.hint || typeof t.text==='string'),t.id));
const names=new Map(table('synonyms').map(r=>[r.id,r.names]));
const paths=new Map(table('article-map').map(r=>[r.id,r.target]));
const entries=['entities','vehicles','intents','warning-lights','autocomplete'].flatMap(table);
assert.equal(entries.length,names.size);
const used=new Set();
for (const r of entries) {
  assert(!used.has(r.id) && r.label && r.category && names.get(r.id)?.every(s=>typeof s==='string' && s.trim()),r.id);
  used.add(r.id);
  assert(r.ask || r.menu || paths.has(r.topic) || r.id.startsWith('js-'),r.id);
}
const dtc=table('dtc'),address=table('components'),tr=table('multilingual'),urgent=table('safety-rules');
assert(dtc.every(r=>/^[PCBU][0-3][0-9A-F]{3}$/.test(r.id)));
assert(address.every(r=>/^[0-9A-F]{2}$/.test(r.id)));
for (const row of [...dtc,...address,...tr,...urgent])
  assert(row.cs && row.de && row.en && (!row.topic || paths.has(row.topic)),row.id);
const epb=table('epb');
const references=new Set();
for (const r of epb) {
  const url = new URL(r.source);
  if (r.action==='audiPull') assert(r.brand==='audi' && r.section && r.source==='https://ownersmanual.audi.com/home/cs_CZ',r.id);
  else if (r.action==='skodaPull') assert(r.brand==='skoda' && r.section && r.source==='https://sk-api.skoda-auto.com/content/dam/owner-manuals/models/'+r.reference.slice(0,3).toLowerCase()+'/en_gb/'+r.reference+'.pdf',r.id);
  else if (['vwPull','vwPress'].includes(r.action)) {
    const pattern=/^VW (Multivan|ID\. Buzz)/.test(r.label)?'WV1':'WVW';
    assert(r.brand==='volkswagen' && r.section && r.figure===1 && /^[A-Z0-9]{11}$/.test(r.reference) &&
      r.source==='https://www.volkswagen.at/digital-manual?part-number='+r.reference+'&brand-pattern='+pattern+'&prev-schema-version=v1&schema-version=v1',r.id);
  }
  else assert(url.protocol==='https:' && ['www.seat.de','www.seat.at','www.seat.com','www.cupraofficial.de','www.cupraofficial.co.uk','www.volkswagen.co.in'].includes(url.hostname) &&
    url.pathname.endsWith('.pdf') && /^#page=\d+$/.test(url.hash),r.id);
  assert(r.reference && !references.has(r.reference.toLowerCase()) && r.models.length && r.models.every(m=>m===m.toLowerCase()),r.id);
  references.add(r.reference.toLowerCase());
  if(r.reference.endsWith('.pdf')) assert(url.pathname.endsWith('/'+r.reference),r.id);
  assert((['audiPull','skodaPull'].includes(r.action) ? r.figure===null : ['pull','press','pullOnly','vwPress','vwPull'].includes(r.action) && Number.isInteger(r.figure)) && r.edition && r.label && r.brand,r.id);
}
// Mechanical brakes can identify equipment, never provide a dynamic EPB procedure.
const mechanical=table('mechanical-brakes');
for (const r of mechanical) {
  assert(r.reference && !references.has(r.reference.toLowerCase()) && !r.action && r.models.length && r.edition && r.label && r.section && r.figure===1,r.id);
  assert(r.brand==='volkswagen' && /^[A-Z0-9]{11}$/.test(r.reference) &&
    r.source==='https://www.volkswagen.at/digital-manual?part-number='+r.reference+'&brand-pattern=WV1&prev-schema-version=v1&schema-version=v1',r.id);
  references.add(r.reference.toLowerCase());
}
const comparisons=table('comparisons');
for(const r of comparisons) {
  assert(['distinct','subtype','component'].includes(r.relation) && r.entities.length===2 &&
    r.entities.every(id=>used.has(id)) && r.left.length && r.right.length && r.cs && r.en && r.de && paths.has(r.topic),r.id);
}
for (const row of entries) assert((row.related_entities||[]).every(k=>used.has(k)),row.id);
const variants=['cs','en','de'];
const tests = new Map(table('test-cases').map(t=>[t.id,t]));
for (const t of tests.values()) if (t.pair) {
  const original=tests.get(t.pair);
  assert(original?.urgent && t.urgent && original.link.split('#')[0]===t.link,t.id);
}
const owners=new Map();
for(const r of urgent) {
  assert(r.text.length===3 && r.text.every(text=>text.trim()) && r.severity==='critical',r.id);
  for(const key of variants) for(const term of r[key].split(',')) {
    const k=term.normalize('NFD').toLowerCase().replace(/ß/g,'ss').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
    assert(k && (!owners.has(k) || owners.get(k)===r.id),term);
    owners.set(k,r.id);
  }
}
for (const lang of variants) {
  const root='../../'+(lang==='cs'?'':lang+'/');
  const page=root+'kontrolky-a-vystrazna-hlaseni/index.html';
  function valid(path) {
    assert(/^[a-z0-9-]+(?:\/[a-z0-9-]+)*\/(?:#[a-z0-9-]+)?$/.test(path),path);
    const [url,id]=path.split('#'), f=root+url+'index.html';
    return existsSync(f) && (!id || read(f,'utf8').includes('id="'+id+'"'));
  }
  for(const path of paths.values()) if(lang==='cs') assert(valid(path),path);
  const local=key=>valid(paths.get(key)) ? paths.get(key) : paths.get('-');
  const rows=lang==='cs'?entries.map(r=>({...r,names:names.get(r.id),target:r.topic?local(r.topic):undefined})):[];
  const localized=list=>Object.fromEntries(list.map(r=>[r.id,r[lang]]));
  const flows=table('flows').map(r=>[r.topic,r[lang],r.prompt[lang],local(r.topic),lang==='cs'?r.choices:(r.localized?.[lang] || [])]);
  const symptoms=lang!=='cs' ? [] : table('symptoms').map(r=>{
    assert(r.label && (!r.topic || paths.has(r.topic)) && r.patterns.length,r.id);
    for(const p of r.patterns) assert(/^[a-z0-9]+(?:[+,][a-z0-9]+)+$/.test(p),r.id);
    return [r.label,r.topic ? local(r.topic) : null,r.patterns,r.id];
  });
  const completions=table('completions').map(({completion})=>{
    assert(variants.every(k=>typeof completion[k]==='string' && completion[k].trim().length>=6));
    return completion[lang];
  });
  const glossary={flows,version,symptoms,completions,
    mechanical:mechanical.map(({models,label,brand,reference,edition})=>({models,label,brand,reference,edition})),
    epb:epb.map(({models,label,brand,reference,figure,action,edition})=>({
      models,label,brand,figure,action,edition,filename:reference.endsWith('.pdf'),reference:reference.replace(/\.pdf$/,'')
    })),
    comparisons:comparisons.map(r=>[r.left,r.right,r.label,r[lang],local(r.topic)]),dtc:localized(dtc),address:localized(address),
    tr:tr.map(r=>[r.id,r[lang],[r.cs,r.en,r.de],local(r.topic)]),
    urgent:urgent.map(r=>[variants.flatMap(k=>r[k].split(',')),r.text[variants.indexOf(lang)],local(r.topic),!!r.specific,r.id])};
  for (const [, , ,path] of glossary.tr) assert(valid(path),path);
  for (const [, ,path] of glossary.urgent) assert(valid(path) && path!==paths.get('-'),path);
  const script=(id,data)=>'<script id="'+id+'" type="application/json">'+JSON.stringify(data).replaceAll('<','\\u003c')+'</script>';
  const before=read(page,'utf8');
  const after=before.replace(/<script id="automotive-(?:terms|lookup)" type="application\/json">[\s\S]*?<\/script>\s*/g,'')
    .replace('<script id="advisor-data"',()=>script('automotive-terms',rows)+'\n'+script('automotive-lookup',glossary)+'\n<script id="advisor-data"')
    .replace(/warning-search\.js\?v=\d+/g,lang==='cs'?'warning-search.js?v=209':'warning-search.js?v=206');
  assert(after.includes('id="automotive-lookup"') && !/drive\.google|docs\.google|\.pdf\b/i.test(JSON.stringify([rows,glossary])));
  if (process.argv.includes('--check')) assert(before===after,page); else write(page,after);
  console.log(lang,version,rows.length,tr.length,dtc.length,address.length);
}
