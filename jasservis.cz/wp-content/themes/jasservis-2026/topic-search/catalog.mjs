// Both ends use exactly the same published, localized texts. Only dictionary IDs cross the network.
export const api='/api/asistent-tema', production='https://jasservis-vibe.pages.dev', preview='https://asistent-web.jasservis-vibe.pages.dev';
export const liveOrigins=['https://jasservis.cz','https://www.jasservis.cz'];
export const normalize=s=>s.normalize('NFD').toLowerCase().replace(/\p{M}/gu,'').replace(/ß/g,'ss');
const split=s=>normalize(s).match(/[a-z0-9]+/g)||[];
const stop=new Set(split('will longer still already goes gets jde po jako sich geht mehr immer gern taky tak take nejen jenom mit viel dle tato toto pouze problémy problémy problem something thing way going pro kde co me je nejde na do od ze kdy se mi u ne ja si jak proc to ani nebo prosim mam muj moje meho muzu muzete potrebuji auto vozu vozidla vozidlo auta aut a ve za kdyz pri jezdi potrebuju ale uz jsou pod porad jeste prave pri byla chci ktere ktera mi taky jen abych bez kolik stoji cena was ist das im beim auf aus nur mein meine die der den ich wie wo wann noch mit zu und mir auch kommt fur sie kein gibt einem nicht kann von am dem by my at is the an and a does can do you have car vehicle of for are if on to in out how much what where why it i my has keep some after with when just no can could would am from me gets help'))
const deny=new Set(split('jaroslav mateju statenice kralupska admin email tel kontaktujte emailova martin jan petr josef anna marie adresse address vorname nachname name mail telefono telefonnummer jmenuji bydlim rodne'));
const alias=[
 ['rady-pro-ridice/elektricke-viko-kufru-zlobi/','tailgate falls heckklappe'],
 ['rady-pro-ridice/elektricke-okno-se-vraci-nebo-nejde-zavrit/','fenster runter fensterheber'],
 ['rady-pro-ridice/nesviti-potkavaci-svetla/','potkavacky potkavaci abblendlicht headlights'],
 ['rady-pro-ridice/dvouhmotovy-setrvacnik-priznaky/','dvouhmotovy setrvacnik dvouhmota zweimassenschwungrad flywheel'],
 ['rady-pro-ridice/klimatizace-prestava-chladit/','sauna vydechu teplej vlazny lauwarme dusen vents chlazeni kabine'],
 ['rady-pro-ridice/auto-tahne-ke-strane/','nakrivo ujizdi rovince crooked wanders schief geradeaus'],
 ['rady-pro-ridice/nerovnomerne-opotrebeni-pneumatik/','sjete vnitrnim abgefahren abgenutzt bald tread edges'],
 ['serizeni-svetlometu/','svitej oslnuju beam'],
 ['prezuti-a-prodej-pneumatik-pro-vas-vuz/','prehodit zimaky letnaky swap winterrader sommerreifen'],
 ['priprava-a-realizace-stk/','nalepka plakette roadworthiness tuv'],
 ['rady-pro-ridice/nezavisle-topeni-nefunguje/','standheizung zuheizer auxiliary parking heater bufik webasto'],
 ['rady-pro-ridice/infotainment-nefunguje-spravne/','nespoji nesparuje sparovat bluetooth handy koppeln koppelt pairing pairs paired verbinden verbindet bluetooth'],
 ['rady-pro-ridice/opakovane-zamlzena-skla/','zamlzene zamlzuji zamlzena beschlagen beschlagene fogging misting windshield windows'],
 ['rady-pro-ridice/dvirka-palivove-nadrze-nejdou-otevrit/','tankklappe tankdeckel vicko dvirka filler flap'],
 ['rady-pro-ridice/ubyva-chladici-kapalina/','louze kuehlmittelverlust coolant']
];
export function build(site,advice,sections){
 const records=[],byPath=new Map(),table=new Map();
 function record(path,title){if(byPath.has(path))return byPath.get(path);if(!/^(?:[a-z0-9-]+\/)*(?:#[a-z0-9-]+)?$/.test(path)||!title)throw Error('catalog');let id=records.length;byPath.set(path,id);records.push({path,title});return id;}
 function add(w,r,wt){if(w.length<2||w.length>35||!/[a-z]/.test(w)||stop.has(w)||deny.has(w))return;
   let m=table.get(w);if(!m)table.set(w,m=new Map());m.set(r,Math.max(m.get(r)||0,wt));}
 function index(s,r,wt){for(const w of split(s))add(w,r,wt);}
 site.pages.forEach(([p,t])=>record(p,t));
 for(const [w,arr] of Object.entries(site.words))for(const hit of arr)add(normalize(w),Math.abs(hit)-1,hit<0?2.5:0.65);
 site.pages.forEach(([p,t],i)=>index(t,i,9));
 for(const g of advice.guides){
   const path='rady-pro-ridice/'+g.slug+'/';const id=byPath.get(path);if(id===undefined)continue;
   (g.keywords||[]).forEach(s=>index(s,id,6));index(g.summary||'',id,1.8);
   for(const s of g.sections||[]){if(!s.terms?.length)continue;const n=record(path+'#'+s.id,s.terms[0]);s.terms.forEach(x=>index(x,n,7));}
 }
 for(const c of advice.cards){const p='rady-pro-ridice/kontrolky-'+c.brand+'/#'+c.id;const id=record(p,c.title+' · '+c.brand);index(c.title,id,5);(c.keywords||[]).forEach(s=>index(s,id,4));}
 for(const [p,phrases] of sections.aliases){const i=byPath.get(p);if(i!==undefined && typeof phrases==='string')index(phrases,i,5);}
 for(const [p,t] of sections.rows){const i=record(p,t);index(t,i,5);}
 for(const [p,s] of alias){const i=byPath.get(p);if(i!==undefined)index(s,i,11);}
 // Retain explicit negations when asking the model, without using them as search topics.
 for(const w of split('ne nejde nefunguje nikoli never no not without nicht kein keine ohne')){
   if(!table.has(w))table.set(w,new Map());}
 const words=[...table.keys()].sort(),ids=new Map(words.map((w,i)=>[w,i])),max=site.pages.length;
 let version=2166136261;function hash(s){for(let i=0;i<s.length;i++)version=Math.imul(version^s.charCodeAt(i),16777619)>>>0;}
 words.forEach(w=>hash(w+'|'));records.forEach(r=>hash(r.path+'|'+r.title+'|'));
 return {records,words,ids,table,max,version:version.toString(36)};
}
// Restore only unrecognized spellings in an identified topic. Keep the
// recognized words, especially negations, and never broaden data sent to AI.
const topicTypos=[
 [/\b(?:potkavacky|potkavaci svetla)\b/, {nesvyti:'nesviti'}],
 [/\b(?:tailgate|taylgate)\b/, {taylgate:'tailgate',dwn:'down'}],
 [/\b(?:fenster|fenstr)\b/, {fenstr:'fenster',runtr:'runter'}]
];
export function termsFor(s,cat){
 if(typeof s!=='string'||s.length>280||s.length<3||/[@+\n\r_:<>/\\=]|(?:\d[\s().-]*){5}|\b[a-z0-9]{16,18}\b/i.test(s)||
 /\b(?:VIN|SPZ|RZ|kennzeichen|telephone number|telefonni cislo|telefonnummer|rodne cislo|cislo zakazky|jmenuji se|my name|ich heisse|email|call me)\b/i.test(normalize(s))||
 /\b[0-9][a-z][a-z0-9][ -]?[0-9]{3,4}\b/i.test(s))return [];
 const all=split(s);if(all.some(w=>deny.has(w)))return [];
 const context=all.join(' '),rules=topicTypos.filter(([topic])=>topic.test(context));
 const idFor=w=>{
   if(cat.ids.has(w))return cat.ids.get(w);
   for(const [,map] of rules)if(Object.hasOwn(map,w)&&cat.ids.has(map[w]))return cat.ids.get(map[w]);
 };
 return [...new Set(all.map(idFor).filter(Number.isInteger))].slice(0,10);
}
export function rank(cat,ids){
 const score=new Map(),matches=new Map();
 for(const id of ids){const pairs=cat.hits[id]||[];
   for(let j=0;j<pairs.length;j+=2){const r=pairs[j],n=pairs[j+1]/100;score.set(r,(score.get(r)||0)+n);matches.set(r,(matches.get(r)||0)+1);}
 }
 const exact=cat.exact?.[[...ids].sort((a,b)=>a-b).join(',')]||[];
 for(const i of exact)score.set(i,(score.get(i)||0)+10000);
 const ordered=[...score].map(([i,n])=>[i,n*(1+0.22*((matches.get(i)||1)-1))]).sort((a,b)=>b[1]-a[1]||a[0]-b[0]);
 // One incidental word (e.g. cabin or car) must not put an unrelated item
 // alongside a page supported by the actual symptom.
 const cut=Math.max(6,(ordered[0]?.[1]||0)*0.68);
 return ordered.filter(x=>x[1]>=cut).slice(0,5).map(([i])=>i);
}
// When the model abstains, label an independently strong catalogue link
// separately. Require two different supported words and no competing target.
export function strongLocal(c,ids,list){
 if(list.length!==1)return null;const top=list[0];let evidence=0,score=0;
 for(const id of ids){const pairs=c.hits[id]||[];for(let i=0;i<pairs.length;i+=2){if(pairs[i]===top&&pairs[i+1]>=100){evidence++;score+=pairs[i+1]/100;break;}}}
 return evidence>=2 && score>=35 ? top : null;
}
export async function loadCatalog(fn,client=false){
 const r=await fn('tema-v1.bin');if(!r.ok||!r.body)throw Error('catalog unavailable');
 const data=await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json();
 if(client)data.ids=new Map(data.words.map((w,i)=>[w,i]));
 return data;
}
