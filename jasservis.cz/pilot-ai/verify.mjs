import {host,api,safeQuestion} from './topics.mjs';
export const cases=[
 ['cs','Z vydechu jde teplej vzduch','cooling'],['cs','Na rovince musim drzet volant nakrivo','tracking'],['cs','Gumy jsou na vnitrnim kraji uplne sjete','tread'],['cs','Prodavate rohliky prosim','other'],
 ['en','Air blowing out of vents is warm','cooling'],['en','Other drivers flash me at night my headlights point too high','lights'],['en','Can you swap my winter wheels','tyres'],['en','Do you sell bread','other'],
 ['de','Aus den Dusen kommt nur warme Luft','cooling'],['de','Mein Wagen wandert auf gerader Strecke nach rechts','tracking'],['de','Meine Plakette lauft bald ab','inspection'],['de','Backen Sie Brot','other'],
 ['cs','Na silnici mi auto ujizdi doleva','tracking'],['cs','Svitej mi potkavacky moc nizko','lights'],
 ['en','The tread is bald on the inside edges','tread'],['en','My vehicle inspection is due soon','inspection'],
 ['de','Ich muss das Lenkrad schief halten','tracking'],['de','Das Abblendlicht leuchtet viel zu tief','lights']
];
if(typeof document!=='undefined'){
 const b=document.querySelector('button'),status=document.querySelector('#status'),list=document.querySelector('ol');
 if(location.hostname===host){b.disabled=false;status.textContent='Připraveno.';}else{status.textContent='Tento test je dostupný jen v určeném soukromém náhledu.';}
 b.onclick=async()=>{b.disabled=true;list.replaceChildren();let pass=0,calls=0;
 for(const [lang,q,want] of cases){
 const row=document.createElement('li');list.append(row);row.textContent=lang+' · '+q+' …';
 try{const clean=safeQuestion(q);if(!clean)throw Error('lokální filtr');
 const r=await fetch(api,{method:'POST',credentials:'same-origin',redirect:'error',headers:{'content-type':'application/json'},cache:'no-store',body:JSON.stringify({lang,q:clean}),signal:AbortSignal.timeout(18000)});
 if(!r.ok){const info=await r.json().catch(()=>({}));throw Error('HTTP '+r.status+' · '+(info.stage||'služba'));}const v=await r.json();const live=v.source==='workers-ai'; if(!live && !(v.source==='local' && v.id==='other'))throw Error('bez výsledku');
 if(live)calls++;if(v.id===want)pass++;row.textContent=lang+' · '+q+' — '+v.id+(live?' (model)':' (místní filtr)')+' / očekáváno '+want+(v.id===want?' ✓':' ✗');
 }catch(e){row.textContent=lang+' · '+q+' — '+e.message;}
 status.textContent='Dokončeno '+list.children.length+'/'+cases.length+'. Správně '+pass+'/'+cases.length+'. Odpovědí modelu '+calls+'.';
 } b.disabled=false;};
}
