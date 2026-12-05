import {api,production,preview,liveOrigins,loadCatalog,termsFor,rank} from './catalog.mjs';
let loads=new Map();
const copy={
cs:['Vyhledat související téma pomocí AI','Po klepnutí dostane Cloudflare Workers AI jen tyto výrazy z veřejného katalogu J&S','Hledám vhodnou stránku…','AI nenašla spolehlivou shodu. Původní výsledky zůstávají.','Související stránka J&S','AI teď není dostupná. Původní výsledky zůstávají.'],
en:['Find a related topic with AI','If you click, Cloudflare Workers AI receives only these terms from the public J&S catalogue','Looking for a relevant page…','No reliable AI match. Original results remain available.','Related J&S page','AI is currently unavailable. Original results remain available.'],
de:['Ähnliches Thema mit KI suchen','Beim Anklicken erhält Cloudflare Workers AI nur diese Begriffe aus dem öffentlichen J&S-Katalog','Passende Seite wird gesucht…','Kein verlässlicher KI-Treffer. Die bisherigen Ergebnisse bleiben verfügbar.','Passende Seite von J&S','KI ist gerade nicht verfügbar. Die bisherigen Ergebnisse bleiben verfügbar.']};
export async function offer({box,question,lang,hub,valid}){
 const origin=location.origin;if(!(origin===preview||liveOrigins.includes(origin))||!Object.hasOwn(copy,lang)||!valid())return;
 if(!loads.has(hub))loads.set(hub,loadCatalog(f=>fetch(new URL(f,hub)),true).catch(e=>{loads.delete(hub);throw e;}));
 const c=await loads.get(hub),ids=termsFor(question,c),list=rank(c,ids);
 if(!list.length||!valid())return;
 const [action,notice,working,miss,title,down]=copy[lang]; const panel=document.createElement('div'),b=document.createElement('button'),label=document.createElement('p'),out=document.createElement('p');
 panel.className='topic-search-choice';b.type='button';b.textContent=action;label.textContent=notice+' · '+ids.map(i=>c.words[i]).join(', ');out.setAttribute('role','status');panel.append(label,b,out);box.append(panel);
 b.onclick=async()=>{b.disabled=true;out.textContent=working;const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),12000);
 try{const r=await fetch(new URL(api,origin===preview?preview:production),{method:'POST',credentials:origin===preview?'same-origin':'omit',referrerPolicy:'no-referrer',redirect:'error',headers:{'content-type':'application/json'},cache:'no-store',body:JSON.stringify({lang,ids,v:c.version}),signal:ctl.signal});if(!r.ok)throw Error();
 const v=await r.json();if(!valid()||!panel.isConnected)return;if(v.source!=='workers-ai'||v.v!==c.version||!Number.isInteger(v.id)||!list.includes(v.id)){out.textContent=miss;return;}
 const page=c.records[v.id],a=document.createElement('a');a.textContent=page.title;a.href=new URL('../'+page.path,hub).href;out.replaceChildren(title+' · ',a);
 }catch{if(valid()&&panel.isConnected)out.textContent=down;}finally{clearTimeout(timer);}};
}
