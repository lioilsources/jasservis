import assert from 'node:assert/strict';import {readFileSync as read,existsSync} from 'node:fs';import{gunzipSync}from'node:zlib';
import worker from '../_worker.js';import{rank,termsFor,strongLocal,api,production,preview}from'../wp-content/themes/jasservis-2026/topic-search/catalog.mjs';
let n=0;function check(x){assert.ok(x);++n;}const root=new URL('../',import.meta.url), catalogs={};
const doc=new Map();const cases={cs:[['V kabine jako sauna','klimatizace-prestava-chladit'],['ráno nefunguje nezávislé topení','nezavisle-topeni'],['Dvířka u nádrže zůstala zavřená','dvirka-palivove'],['Jak poznám opotřebený dvouhmotový setrvačník','dvouhmot'],['pada mi spojkový pedál','spojkovy'],['Android Auto bez kabelu','aktivace-android'],['telefon se nespoji s autem','infotainment-nefunguje']],en:[['My auxiliary heater no longer starts','nezavisle-topeni'],['The fuel filler flap stays shut','dvirka-palivove'],['The doors will not unlock','dvere'],['My phone no longer pairs','infotainment-nefunguje']],de:[['Mein Zuheizer startet nicht','nezavisle-topeni'],['Mein Tankdeckel geht nicht auf','dvirka-palivove'],['Mein Handy verbindet sich nicht mehr','infotainment-nefunguje']]};
for(const lang of Object.keys(cases)){
 const base=new URL(lang==='cs'?'./':lang+'/',root);const hub=new URL('kontrolky-a-vystrazna-hlaseni/',base);
 const site=JSON.parse(read(new URL('site-words.json',hub))),c=JSON.parse(gunzipSync(read(new URL('tema-v1.bin',hub))));c.ids=new Map(c.words.map((s,i)=>[s,i]));catalogs[lang]=c;
 const included=new Set(c.records.map(x=>x.path));for(const [p] of site.pages)check(included.has(p));
 for(const {path} of c.records){const [p,anchor]=path.split('#'),u=new URL(p+'index.html',base);check(existsSync(u));if(anchor){if(!doc.has(u.href))doc.set(u.href,new Set([...read(u,'utf8').matchAll(/\bid=["']([^"']+)["']/g)].map(m=>m[1])));check(doc.get(u.href).has(anchor));}}
 for(const [q,slug] of cases[lang])check(rank(c,termsFor(q,c)).some(i=>c.records[i].path.includes(slug)));
 for(const q of ['VIN TMBZZZAA0AA000001','volejte +420 777 123 000','jmeno@example.invalid','SPZ 7A7 1234','Chci olej, jmenuji se Testovací','x'.repeat(300)])check(termsFor(q,c).length===0);
 console.log(lang,site.pages.length,'pages,',c.records.length,'verified targets.');
}
for(const [q,expected] of [['V kabine jako sauna','klimatizace-prestava-chladit'],['telefon se nespoji s autem','infotainment-nefunguje-spravne']]){
 const c=catalogs.cs;check(rank(c,termsFor(q,c)).length===1&&c.records[rank(c,termsFor(q,c))[0]].path.includes(expected));
}
for(const q of ['V kabine jako sauna','telefon se nespoji s autem']){
 const c=catalogs.cs,ids=termsFor(q,c);check(strongLocal(c,ids,rank(c,ids))===rank(c,ids)[0]);check(strongLocal(c,ids.slice(0,1),rank(c,ids))===null);
}
let calls=0,mode='A';const env={ASSETS:{async fetch(req){const p=new URL(req.url).pathname.slice(1);return new Response(read(new URL(p,root)));}},AI:{async run(name,obj){calls++;check(name==='@cf/meta/llama-3.3-70b-instruct-fp8-fast'&&obj.max_tokens<=32);if(mode==='error')throw Error('quota');return {response:mode};}}};
const lang='cs',c=catalogs.cs;function input(q){return {lang,v:c.version,ids:termsFor(q,c)};}
const good=input('V kabine jako sauna'),origin='https://jasservis.cz';
async function run({host=production,method='POST',from=origin,body=good,ct='application/json',ip='test',extra=''}={}){return worker.fetch(new Request(host+api+extra,{method,headers:{origin:from,'content-type':ct,'cf-connecting-ip':ip},...(method==='POST'?{body:JSON.stringify(body)}:{})}),env);}
for(const [x,w] of [[{host:'https://example.invalid'},404],[{from:'https://wrong.example'},403],[{extra:'?x'},404],[{method:'GET'},405],[{ct:'text/plain'},415],[{body:{...good,v:'old'}},409],[{body:{...good,q:'arbitrary'}},422],[{body:{...good,ids:[999999]}},422],[{body:{...good,ids:[0,0]}},422],[{body:{...good,ids:['a']}},422],[{body:{...good,lang:'fr'}},422]])check((await run(x)).status===w);
check(calls===0);let r=await run({method:'OPTIONS'});check(r.status===204&&r.headers.get('access-control-allow-origin')===origin&&!r.headers.has('access-control-allow-credentials'));
let v=await(await run()).json();check(v.source==='workers-ai'&&v.id===rank(c,good.ids)[0]);check((await(await run()).json()).cached&&calls===1);
mode='X';check((await(await run({body:input('telefon se nespoji s autem')})).json()).id===null);
mode='not a link';r=await run({body:input('Dvirka u nadrze zustala zavrena')});check(r.status===502);
mode='error';const q=input('nezávislé topení nefunguje');r=await run({body:q});check(r.status===503);
for(let i=0;i<10;i++)await run({body:q,ip:'rate-test'});const last=calls;r=await run({body:q,ip:'rate-test'});check(r.status===429&&calls===last);
check((await run({host:preview,from:origin})).status===403);console.log(n,'assertions passed. Real inference tested separately.');

const typoCases=[
 ['cs','potkávačky nesvítí','potkavacky nesvyti','nesviti-potkavaci-svetla','nesvyti'],
 ['en','tailgate falls down','taylgate falls dwn','elektricke-viko-kufru-zlobi','dwn'],
 ['de','Fenster geht nicht runter','Fenstr geht nicht runtr','elektricke-okno-se-vraci-nebo-nejde-zavrit','runtr'],
];
for(const [locale,valid,typo,slug,unknown] of typoCases){
 const c=catalogs[locale],keywords=termsFor(typo,c);
 assert.deepEqual(keywords,termsFor(valid,c),typo);
 assert.ok(c.records[rank(c,keywords)[0]].path.includes(slug),typo);
 assert.deepEqual(termsFor(unknown,c),[],'Ambiguous fragment must not be guessed');
 assert.deepEqual(termsFor(typo+' test@example.invalid',c),[],'Do not accept personal details');
 assert.deepEqual(termsFor(typo+' SPZ 1A1 0000',c),[],'Do not accept registration numbers');
}
console.log('Three matched typo pairs now preserve the shortlist in Czech, English and German.');
