// Private deployment only. Mount on /api/hlas/* on the same origin as the app.
// Only a trusted workshop console may call issue and revoke.
const text = new TextEncoder();
const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const hex = b=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,'0')).join('');
const random = n=>crypto.getRandomValues(new Uint8Array(n));
const digest = async s=>hex(await crypto.subtle.digest('SHA-256',text.encode(s)));
const reply=(status,data={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const deny=()=>reply(403);
const curve={name:'ECDSA',namedCurve:'P-256'};
export default {
  async fetch(req,env) {
    const url=new URL(req.url);
    const op=url.pathname.split('/').pop();
    if(req.method!=='POST'||url.origin!==env.APP_ORIGIN||url.pathname!=='/api/hlas/'+op||
       url.search||!['issue','claim','challenge','verify','revoke'].includes(op)||
       req.headers.get('Content-Type')!=='application/json') return deny();
    const admin=op==='issue'||op==='revoke';
    if(admin) {
      if(!env.WORKSHOP_SECRET||env.WORKSHOP_SECRET.length<32||
         await digest(req.headers.get('Authorization')||'')!==await digest('Bearer '+env.WORKSHOP_SECRET)) return deny();
    } else if(req.headers.get('Origin')!==env.APP_ORIGIN) return deny();
    try {
      if(Number(req.headers.get('Content-Length'))>2048) return reply(413);
      const data=await req.json();
      const code=op==='issue'?Array.from(random(16),v=>alphabet[v%32]).join(''):data.code;
      if(['issue','claim'].includes(op)&&!/^[A-HJ-NP-Z2-9]{16}$/.test(code||'')) return deny();
      const id=['issue','claim'].includes(op)?await digest(code):data.id;
      if(!/^[a-f0-9]{64}$/.test(id||'')) return deny();
      const obj=env.LICENSES.get(env.LICENSES.idFromName(id));
      return await obj.fetch(new Request('https://license/'+op,{method:'POST',body:JSON.stringify({id,code:op==='issue'?code:undefined,key:data.key,signature:data.signature})}));
    } catch {return reply(400);}
  }
};
export class License {
  constructor(ctx){this.store=ctx.storage;}
  async fetch(req) {
    const op=new URL(req.url).pathname.slice(1);
    const {id,code,key,signature}=await req.json();
    let publicKey;
    if(op==='claim'){
      if(!key||key.kty!=='EC'||key.crv!=='P-256'||key.d) return deny();
      publicKey={kty:key.kty,crv:key.crv,x:key.x,y:key.y};
      await crypto.subtle.importKey('jwk',publicKey,curve,false,['verify']);
    }
    const now=Date.now();
    const nonce=hex(random(32));
    let proof;
    if(op==='verify'){
      const stored=await this.store.get('license');
      if(!stored?.key||!stored.nonce||stored.until<=now||!/^[a-f0-9]{128}$/.test(signature||''))return deny();
      const pk=await crypto.subtle.importKey('jwk',stored.key,curve,false,['verify']);
      if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},pk,Uint8Array.from(signature.match(/../g),v=>parseInt(v,16)),text.encode('js-voice:'+id+':'+stored.nonce)))return deny();
      proof=stored.nonce;
    }
    // A transaction on the single object for this code serializes competing claims.
    const result=await this.store.transaction(async tx=>{
      const r=await tx.get('license');
      if(op==='issue'&&!r){
        await tx.put('license',{expires:now+7*86400000});
        return {id,code};
      }
      if(!r||r.revoked)return null;
      if(op==='revoke'){await tx.put('license',{revoked:true});return {revoked:true};}
      if(op==='claim'&&!r.key&&r.expires>now){
        await tx.put('license',{key:publicKey});
        return {id};
      }
      if(!r.key)return null;
      if(op==='challenge'){
        await tx.put('license',{...r,nonce,until:now+60000});
        return {nonce};
      }
      if(op==='verify'&&proof&&r.nonce===proof&&r.until>Date.now()){
        await tx.put('license',{key:r.key});
        return {active:true};
      }
      return null;
    });
    return result?reply(200,result):deny();
  }
}
