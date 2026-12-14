// Closed synthetic HTTP entry. Never import the old PDF or activation handlers.
import {attach} from './lab-client.mjs';
import {authenticate} from './session.mjs';
import {issue,preview,readPart,mandateSeal} from './lab-disclosure.mjs';
import {checkStops} from './recovery.mjs';

const headers={'Cache-Control':'private, no-store, no-transform','Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"};
const empty=status=>new Response(null,{status,headers});
const route='/api/v2/document/';
const primary=db=>db.withSession?db.withSession('first-primary'):db;
async function gate(env){
  const epoch=await env.RECOVERY.current();
  const local=await primary(env.DB).prepare('SELECT epoch FROM demo_epoch WHERE singleton=1').first();
  if(!epoch||epoch!==local?.epoch)throw Error('Uzavřeno');
  const stops=await checkStops(env.DB,env.STOP_JOURNAL);
  const mandates=await env.MANDATES.current();
  if(!mandates||mandates!==await mandateSeal(primary(env.DB)))throw Error("Neověřená pověření");
  return JSON.stringify([epoch,stops.version,mandates]);
}
async function handle(req,url,env){
  const path=url.pathname;
  if(url.searchParams.has('doc')||url.searchParams.has('download')||path.endsWith('.pdf')||
      path==='/api/document'||path==='/api/v1/document')return empty(410);
  const db=primary(env.DB);
  const actor=await authenticate(db,req);
  if(!actor)return empty(401);
  const live=await db.prepare('SELECT 1 FROM demo_login JOIN demo_epoch USING(epoch) WHERE token_hash=?')
    .bind(actor.hash).first();
  if(!live)return empty(401);
  if(actor.role!=='customer')return empty(403);
  if(url.search||!['preview','start','chunk'].some(op=>path===route+op))return empty(404);
  if(req.method!=='POST'||req.headers.get('Origin')!==url.origin||req.headers.has('Range')||
    req.headers.get('Content-Type')!=='application/json')return empty(403);
  const size=Number(req.headers.get('Content-Length'));
  if(!Number.isSafeInteger(size)||size<=0||size>1024)return empty(400);
  const data=await req.json().catch(()=>null);
  if(!data||typeof data.grant!=='string'||!/^[a-f0-9-]{36}$/.test(data.grant))return empty(400);
  const {grant}=data;
  if(path===route+'preview'){
    const p=await preview(db,actor,grant);
    if(!p)return empty(404);
    const amount=p.amountHeller==null?'':'<p>Částka '+(Number(p.amountHeller)/100).toFixed(2).replace('.',',')+' Kč</p>';
    const kind={service:'Servisní záznam',invoice:'Faktura',credit:'Dobropis'}[p.kind];
    if(!kind||!/^\d{4}-\d{2}-\d{2}$/.test(p.date))return empty(503);
    const nonce=crypto.randomUUID();
    const action=p.canRequest?'<button type="button">Stáhnout originál PDF</button><output aria-live="polite"></output>'+
      '<script nonce="'+nonce+'">('+attach.toString()+')('+JSON.stringify(grant)+')</script>':'';
    const policy="default-src 'none'; script-src 'nonce-"+nonce+"'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'";
    return new Response('<!doctype html><html lang="cs"><meta charset="utf-8"><title>'+kind+'</title><h1>'+kind+
      '</h1><p>'+p.date+'</p>'+(p.km==null?'':'<p>'+Number(p.km)+' km</p>')+amount+
      action+'</html>',{headers:{...headers,'Content-Security-Policy':policy,'Content-Type':'text/html; charset=utf-8'}});
  }
  if(path===route+'start'){
    if(data.confirm!==true||Object.keys(data).length!==2)return empty(403);
    const index=await db.prepare(`SELECT total FROM demo_eligible JOIN demo_part USING(file_hash)
      WHERE position=0 AND grant_id=? AND account_id=? AND token_hash=?`)
      .bind(grant,actor.accountId,actor.hash).first();
    if(!index)return empty(403);
    const ticket=await issue(db,actor,grant);
    return ticket?Response.json({ticket,total:index.total},{headers}):empty(403);
  }
  const part=await readPart(env.DB,env.DOCUMENTS,actor,grant,data.ticket,data.range);
  if(part.status!==206)return empty(part.status);
  // Private binary protocol, NOT an HTTP byte range. The next secret is the
  // final 64 ASCII bytes after the payload. No ticket in public headers.
  const bytes=new Uint8Array(await part.arrayBuffer());
  const tail=new TextEncoder().encode(part.headers.get('X-Next-Ticket')||'');
  const frame=new Uint8Array(bytes.length+tail.length);
  frame.set(bytes);frame.set(tail,bytes.length);
  return new Response(frame,{headers:{...headers,'Content-Type':'application/octet-stream',
    'X-PDF-Bytes':String(bytes.length),'X-Content-Range':part.headers.get('Content-Range')}});
}
export default {
  async fetch(req,env){
    const url=new URL(req.url);
    if(env.MODE!=='synthetic-only'||url.protocol!=='https:'||env.APP_ORIGIN!==url.origin)return empty(404);
    try{
      const before=await gate(env);
      const response=await handle(req,url,env);
      return before===await gate(env)?response:empty(503);
    }catch{return empty(503);}
  }
};
