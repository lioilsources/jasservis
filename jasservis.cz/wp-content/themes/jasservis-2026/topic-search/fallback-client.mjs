import {production,liveOrigins,loadCatalog} from './catalog.mjs?v=2';
import {stateRoute,eventRoute,eligible,protectedWords,pilotPreviewOrigin} from './fallback-policy.mjs?v=1';
import {catalogueMode,publishedCatalogue,preparePublished,conversationSections,verifiedArticle} from './published-guides.mjs?v=2';
const searchRoute='/api/asistent-tema-zaloha';
const copies={
 cs:['V běžných radách jsem přesnou shodu nenašel. Mám pomocí AI vyhledat vhodný článek v poradně J&S?','Ano, zkusit najít radu pomocí AI','Po kliknutí předáme Cloudflare jen tyto výrazy z poradny, ne celý dotaz','Hledám vhodnou radu…','Přesnou shodu jsem nenašel. Zkuste upřesnit příznaky nebo kontaktujte servis.','AI je teď nedostupná. Běžné hledání funguje dál.','Doporučený článek z poradny J&S','Zavolat do servisu','Napsat zprávu'],
 en:['I couldn’t find an exact match in the standard advice. Want to try searching the J&S guides with AI?','Yes, try AI search','If you click, we send Cloudflare only these guide keywords, not your whole question','Looking for a guide…','AI couldn’t find an exact match either. Please get in touch with the workshop.','AI search is unavailable. Please get in touch with the workshop.','Recommended J&S guide','Call the workshop','Send a message'],
 de:['In unseren Tipps habe ich keinen genauen Treffer gefunden. Soll die KI in den J&S-Ratgebern weitersuchen?','Ja, mit KI weitersuchen','Beim Klick erhält Cloudflare nur diese Begriffe aus den Ratgebern, nicht die ganze Frage','Ich suche nach einem passenden Ratgeber …','Auch die KI hat keinen genauen Treffer gefunden. Melden Sie sich direkt bei unserer Werkstatt.','Die KI-Suche ist gerade nicht verfügbar. Melden Sie sich direkt bei unserer Werkstatt.','Empfohlener J&S-Ratgeber','Werkstatt anrufen','Nachricht schreiben']
};
const catalogues=new Map();
const jsonHeaders={'content-type':'application/json'};
function request(origin,path,init) {
 return fetch(new URL(path,origin),{credentials:pilotPreviewOrigin(origin)?'same-origin':'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',...init});
}
function event(origin,name) {
 // This request contains only one of three fixed event names. No cookies,
 // persistent identifiers, article URL, timestamps from the client or typing.
 return request(origin,eventRoute,{method:'POST',headers:jsonHeaders,body:JSON.stringify({event:name}),keepalive:true}).catch(()=>{});
}
function element(tag,value) {
 const el=document.createElement(tag);if(value)el.textContent=value;return el;
}
export async function offer({box,question,lang,hub,valid,result,ordinaryMiss,weakMatch=false}) {
 if(!valid()||!eligible({ordinaryMiss:ordinaryMiss||weakMatch,result,query:question})||!Object.hasOwn(copies,lang))return;
 const origin=location.origin;
 if(!(pilotPreviewOrigin(origin)||liveOrigins.includes(origin)))return;
 const target=pilotPreviewOrigin(origin)?origin:production;
 const now=Date.now();
 if(!catalogues.has(hub)||catalogues.get(hub).until<now){
  const promise=Promise.all([
   loadCatalog(f=>fetch(new URL(f,hub)),true),
   fetch(new URL('/sitemap.xml',hub),{cache:'no-cache'}).then(r=>{if(!r.ok)throw Error();return r.text();})
  ]).then(([base,xml])=>publishedCatalogue(base,xml,lang)).catch(e=>{catalogues.delete(hub);throw e;});
  catalogues.set(hub,{promise,until:now+120000});
 }
 const c=await catalogues.get(hub).promise,{ids,list}=preparePublished(question,c,protectedWords);
 if(!list.length||!valid())return;
 // No production offer or events unless the operator has explicitly enabled
 // both the model and the aggregate counters for this environment.
 const flag=await request(target,stateRoute,{method:'POST',headers:jsonHeaders,body:'{}',signal:AbortSignal.timeout(3500)}).catch(()=>null);
 if(!flag?.ok)return;
 const state=await flag.json();
 if(!state.enabled||!valid())return;
 const [intro,action,notice,working,miss,down,title,callLabel,writeLabel]=copies[lang];
 const gpt=state.gpt===true&&target===production;
 if(weakMatch&&!gpt)return;
 const [buttonText,disclosure]=gpt?{
  cs:['Vybrat článek pomocí GPT‑5.4 mini','Po kliknutí Cloudflare předá OpenAI názvy článků a tyto výrazy z katalogu J&S'],
  en:['Find a guide with GPT‑5.4 mini','On click, Cloudflare sends OpenAI article titles and these J&S catalogue terms'],
  de:['Mit GPT‑5.4 mini suchen','Nach dem Klick übermittelt Cloudflare die Artikeltitel und diese Begriffe aus dem J&S-Katalog an OpenAI']
 }[lang]:[action,notice];
 const panel=element('div'),offerText=element('p',intro),label=element('p',disclosure+' · '+ids.map(i=>c.words[i]).join(', '));
 const b=element('button',buttonText),out=element('p');
 panel.className='topic-search-choice';b.type='button';out.setAttribute('role','status');
 panel.append(offerText,label,b,out);box.append(panel);void event(target,'offer');
 const active=()=>valid()&&panel.isConnected;
 // The model only selects an existing page and heading. Render the
 // published local copy, never arbitrary prose or URLs from a model.
 async function readGuide(id){
  const path=c.records[id].path,url=new URL('../'+path,hub);
  if(url.origin!==location.origin)return;
  const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(3500)});
  if(!r.ok)return;
  const html=await r.text(),name=verifiedArticle(html,path,lang);
  if(!name)return;
  return {url,name,sections:conversationSections(html,path,lang,ids.map(i=>c.words[i]))};
 }
 async function localOptions(){
  const pages=await Promise.all(list.slice(0,3).map(id=>readGuide(id).catch(()=>null)));
  if(!active()||!pages.some(Boolean))return;
  const ul=element('ul');
  for(const page of pages.filter(Boolean)){
   const li=element('li'),a=element('a',page.name);
   a.href=page.url.href;li.append(a);ul.append(li);
  }
  panel.append(element('p',{cs:'Podobná témata z místního vyhledávání',en:'Related guides from local search',de:'Ähnliche Ratgeber aus der lokalen Suche'}[lang]),ul);
 }
 function contact(text) {
  void localOptions();
  const call=element('a',callLabel),write=element('a',writeLabel);
  call.href='tel:+420608313437';
  write.href=new URL('../kontakt/#kontakt-kancelar',hub).href;
  const links=element('ul');
  for(const a of [call,write]){const li=element('li');li.append(a);links.append(li);}
  out.textContent=text;panel.append(links);
 }
 b.onclick=async()=>{
  if(!active()||b.disabled)return;
  b.disabled=true;out.textContent=working;void event(target,'start');
  try{
   const r=await request(target,searchRoute,{method:'POST',headers:jsonHeaders,body:JSON.stringify({lang,ids,v:c.version,mode:gpt?'published-gpt-click-v1':catalogueMode}),signal:AbortSignal.timeout(9000)});
   if(gpt&&r.status===429){
    if(active())contact({
     cs:'Limit hledání přes GPT je vyčerpaný. Z jedné IP adresy lze hledat nejvýše 3× za minutu a 10× za 24 hodin. Běžné hledání funguje dál.',
     en:'GPT search limit reached. Up to 3 searches per minute and 10 per 24 hours per IP address. Standard search is still available.',
     de:'GPT-Suchlimit erreicht. Pro IP-Adresse sind 3 Suchen pro Minute und 10 pro 24 Stunden möglich. Die normale Suche bleibt verfügbar.'
    }[lang]);
    return;
   }
   if(!r.ok)throw Error();
   const v=await r.json();if(!active())return;
   if(v.source!==(gpt?'openai':'workers-ai')||v.v!==c.version){contact(down);return;}
   if(v.id===null){contact(miss);return;}
   if(!Number.isInteger(v.id)||!list.includes(v.id)){contact(miss);return;}
   if(typeof v.title!=='string'||!v.title.trim()||v.title.length>180){contact(miss);return;}
   const page=c.records[v.id],a=element('a',v.title);
   a.href=new URL('../'+page.path,hub).href;
   a.addEventListener('click',()=>{void event(target,'article');},{once:true});
   out.replaceChildren(title+' · ',a);
   if(gpt||!state.dialogue||!v.sections?.length)return;
   const guide=await readGuide(v.id).catch(()=>null);
   if(!guide||!active()||guide.name!==v.title||!guide.sections.length)return;
   const excerpt=element('p'),buttons=element('div');
   buttons.className='advisor-choices examples';
   excerpt.setAttribute('role','status');
   function select(section){
    excerpt.textContent=section.text;
    a.textContent=section.title;
    a.hash=section.id;
    for(const choice of buttons.children)choice.setAttribute('aria-pressed',String(choice.textContent===section.title));
   }
   for(const section of guide.sections){
    const button=element('button',section.title);
    button.type='button';button.onclick=()=>select(section);buttons.append(button);
   }
   const selected=guide.sections.find(section=>section.id===v.sections[v.selected]?.id);
   if(selected)select(selected);
   panel.append(excerpt);
   if(!selected||guide.sections.length>1)panel.append(element('p',{
    cs:'Co přesně se u vašeho vozu děje?',en:'What exactly is happening with your car?',de:'Was genau passiert bei Ihrem Fahrzeug?'
   }[lang]),buttons);
  }catch{if(active())contact(down);}
 };
}
