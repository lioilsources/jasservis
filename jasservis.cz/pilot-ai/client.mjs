import {api,host,topics,languageIndex,safeQuestion} from './topics.mjs';
const copy={
cs:['Vyhledat související téma pomocí AI','Soukromý náhled. Tlačítkem odešlete tato slova do Cloudflare Workers AI','Hledám související téma…','AI nenašla spolehlivou shodu. Původní výsledky zůstávají.','Související stránka J&S'],
en:['Find a related topic with AI','Private preview. This button sends these words to Cloudflare Workers AI','Looking for a related topic…','No reliable AI match. Original results remain available.','Related J&S page'],
de:['Ähnliches Thema mit KI suchen','Private Vorschau. Die Schaltfläche sendet diese Wörter an Cloudflare Workers AI','Ähnliches Thema wird gesucht…','Kein verlässlicher KI-Treffer. Die bisherigen Ergebnisse bleiben verfügbar.','Passende Seite von J&S']
};
export function offer({box,question,lang,hub,valid}) {
 const q=safeQuestion(question); if(!q||location.hostname!==host||!valid())return;
 const [action,notice,working,miss,title]=copy[lang];
 const panel=document.createElement('div'), label=document.createElement('p'), b=document.createElement('button'), out=document.createElement('p');
 out.setAttribute('role','status'); b.type='button'; b.textContent=action; label.textContent=notice+' · '+q;
 panel.append(label,b,out); box.append(panel);
 b.onclick=async()=>{
  b.disabled=true; out.textContent=working;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
  try{
   const r=await fetch(new URL(api,location.origin),{method:'POST',credentials:'same-origin',redirect:'error',headers:{'content-type':'application/json'},cache:'no-store',body:JSON.stringify({lang,q}),signal:controller.signal});
   if(!r.ok)throw Error();const v=await r.json();if(v.source!=='workers-ai'||!Object.hasOwn(topics,v.id))throw Error();
   if(!valid()||!panel.isConnected)return;
   const page=topics[v.id], a=document.createElement('a');a.textContent=page[languageIndex[lang]];a.href=new URL('../'+page[0]+'/',hub).href;
   out.replaceChildren(title+' · ',a);
  }catch{if(valid()&&panel.isConnected)out.textContent=miss;}finally{clearTimeout(timer);}
 };
}
