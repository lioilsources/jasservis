import {production,liveOrigins,loadCatalog} from './catalog.mjs?v=2';
import {stateRoute,eventRoute,eligible,protectedWords,pilotPreviewOrigin} from './fallback-policy.mjs?v=1';
import {catalogueMode,publishedCatalogue,preparePublished} from './published-guides.mjs?v=1';
const searchRoute='/api/asistent-tema-zaloha';
const copies={
 cs:['Tenhle dotaz je trochu oříšek a v běžných radách jsem přesnou shodu nenašel. Chceš, abych zkusil zapojit našeho AI pomocníka a prohledal celou poradnu J&S podrobněji?','Ano, zkusit najít radu pomocí AI','Po kliknutí předáme Cloudflare jen tyto výrazy z poradny, ne celý dotaz','Hledám vhodnou radu…','Ani náš AI pomocník bohužel v poradně nenašel přesnou odpověď na tuhle situaci. Neradi bychom tě v tom ale nechali – ozvi se nám napřímo a společně to vyřešíme.','AI pomoc teď není dostupná. Ozvi se nám napřímo.','Doporučený článek z poradny J&S','Zavolat do servisu','Napsat zprávu'],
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
export async function offer({box,question,lang,hub,valid,result,ordinaryMiss}) {
 if(!valid()||!eligible({ordinaryMiss,result,query:question})||!Object.hasOwn(copies,lang))return;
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
 if(!flag?.ok||!(await flag.json()).enabled||!valid())return;
 const [intro,action,notice,working,miss,down,title,callLabel,writeLabel]=copies[lang];
 const panel=element('div'),offerText=element('p',intro),label=element('p',notice+' · '+ids.map(i=>c.words[i]).join(', '));
 const b=element('button',action),out=element('p');
 panel.className='topic-search-choice';b.type='button';out.setAttribute('role','status');
 panel.append(offerText,label,b,out);box.append(panel);void event(target,'offer');
 const active=()=>valid()&&panel.isConnected;
 function contact(text) {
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
   const r=await request(target,searchRoute,{method:'POST',headers:jsonHeaders,body:JSON.stringify({lang,ids,v:c.version,mode:catalogueMode}),signal:AbortSignal.timeout(9000)});
   if(!r.ok)throw Error();
   const v=await r.json();if(!active())return;
   if(v.source!=='workers-ai'||v.v!==c.version){contact(down);return;}
   if(v.id===null){contact(miss);return;}
   if(!Number.isInteger(v.id)||!list.includes(v.id)){contact(miss);return;}
   if(typeof v.title!=='string'||!v.title.trim()||v.title.length>180){contact(miss);return;}
   const page=c.records[v.id],a=element('a',v.title);
   a.href=new URL('../'+page.path,hub).href;
   a.addEventListener('click',()=>{void event(target,'article');},{once:true});
   out.replaceChildren(title+' · ',a);
  }catch{if(active())contact(down);}
 };
}
