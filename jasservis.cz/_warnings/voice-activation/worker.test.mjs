import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{License} from './worker.mjs';
test('one claim, one key, replay denial, revocation and expiry',async()=>{
  const objects=new Map();
  const env={APP_ORIGIN:'https://test.invalid',WORKSHOP_SECRET:crypto.randomUUID(),LICENSES:{
    idFromName:x=>x,get(id){
      if(!objects.has(id)){
        let tail=Promise.resolve();
        const data=new Map();
        const storage={get:k=>data.get(k),put:(k,v)=>data.set(k,v),
          transaction:fn=>tail=tail.then(()=>fn(storage))};
        objects.set(id,new License({storage}));
      }
      return objects.get(id);
    }
  }};
  const send=(op,data={},auth=false)=>worker.fetch(new Request(env.APP_ORIGIN+'/api/hlas/'+op,{
    method:'POST',headers:{Origin:env.APP_ORIGIN,'Content-Type':'application/json',
    Authorization:auth?'Bearer '+env.WORKSHOP_SECRET:''},body:JSON.stringify(data)}),env);
  assert.equal((await send('issue')).status,403);
  const {code,id}=await (await send('issue',{},true)).json();
  assert.equal(code.length,16);
  const keys=await Promise.all([0,1].map(()=>crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify'])));
  const pub=await Promise.all(keys.map(k=>crypto.subtle.exportKey('jwk',k.publicKey)));
  const claims=await Promise.all(pub.map(key=>send('claim',{code,key})));
  assert.deepEqual(claims.map(x=>x.status).sort(),[200,403]);
  const winner=claims.findIndex(x=>x.ok);
  const {nonce}=await (await send('challenge',{id})).json();
  const prove=async i=>send('verify',{id,signature:Buffer.from(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},keys[i].privateKey,new TextEncoder().encode('js-voice:'+id+':'+nonce))).toString('hex')});
  assert.equal((await prove(1-winner)).status,403);
  assert.deepEqual(await (await prove(winner)).json(),{active:true});
  assert.equal((await prove(winner)).status,403);
  assert.equal((await send('revoke',{id})).status,403);
  assert.ok((await send('revoke',{id},true)).ok);
  assert.equal((await send('challenge',{id})).status,403);
  const other=await (await send('issue',{},true)).json();
  objects.get(other.id).store.put('license',{expires:1});
  assert.equal((await send('claim',{code:other.code,key:pub[0]})).status,403);
});