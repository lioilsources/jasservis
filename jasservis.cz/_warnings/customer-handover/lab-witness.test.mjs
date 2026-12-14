import {readFileSync} from 'node:fs';
import {fixture} from './fixture.test-kit.mjs';
import {append,flush,readLog,restrictionCandidate,status} from './lab.mjs';
import {changes} from './lab-scenario.mjs';
import {compete,issueNotice,raceAfterLoss,restoreWithWitness,settle,testWitness} from './lab-witness.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const schema=readFileSync(new URL('./lab.sql',import.meta.url),'utf8');
const scope='demo-race';
const loss=['demo-phone-b','lost','demo-b','demo-original'];
const dispute=['demo-dispute','intake','demo-visit','demo-office'];
async function setup(t,keep=false) {
  const a=await fixture(),b=await fixture();
  for(const f of [a,b])f.sql.exec(schema);
  t.after(()=>b.sql.close());
  const pair=()=>crypto.subtle.generateKey('Ed25519',false,['sign','verify']);
  const keys={...await pair(),keyId:'demo-signer'},audit=await pair();
  const files=new Map();
  const bucket={
    async get(k){
      if(this.down)throw Error('offline');
      const text=files.get(k);
      return text?{size:text.length,text:async()=>text}:null;
    },
    async put(k,text,options){
      if(this.down)throw Error('offline');
      assert.equal(options.onlyIf.get('If-None-Match'),'*');
      if(files.has(k)){
        if(this.locked) throw Error('locked');
        return null;
      }
      files.set(k,text);
      if(this.lostReply)throw Error('timeout');
      return {key:k};
    },
    async list({prefix,cursor}){
      if(this.down)throw Error('offline');
      const items=[...files.keys()].filter(k=>k.startsWith(prefix)).sort();
      const start=Number(cursor||0),end=start+2;
      return {objects:items.slice(start,end).map(key=>({key})),truncated:end<items.length,cursor:String(end)};
    }
  };
  await append(a.DB,'demo-first','contact','demo-a','demo-old');
  for(const change of changes)await append(a.DB,...change);
  const head=await flush(a.DB,bucket,scope,keys);
  const witness=testWitness(head,audit.publicKey);
  if(!keep)a.sql.close();
  const notice=(change=loss)=>issueNotice(scope,change,'demo-office',audit.privateKey,100);
  const restore=()=>restoreWithWitness(b.DB,bucket,scope,witness,{keyId:keys.keyId,publicKey:keys.publicKey});
  return {a,b,head,bucket,keys,audit,files,witness,notice,restore};
}
test('A uzavřena · čistá B, čtení po dvou klíčích, souběh na 6, další číslo 7',async t=>{
  const {b,head,bucket,keys,files}=await setup(t);
  const result=await raceAfterLoss(b.DB,bucket,head,keys);
  assert.deepEqual(result.outcomes.sort(),['created','null']);
  assert.equal(result.applied,7);
  assert.equal(files.size,7);
  assert.deepEqual((await readLog(b.DB)).map(r=>r.event[0]),[1,2,3,4,5,6,7]);
});
test('chyba zámku u druhého zápisu vyžaduje ověření skutečného vítěze',async t=>{
  const {b,head,bucket,keys}=await setup(t);bucket.locked=true;
  const r=await raceAfterLoss(b.DB,bucket,head,keys);
  assert.deepEqual(r.outcomes.sort(),['created','error']);assert.equal(r.seq,7);
});
test('nedostupné R2 a následná ztráta A · podepsané hlášení uchová blokaci',async t=>{
  const {a,b,notice,restore,bucket,witness,keys}=await setup(t,true);
  bucket.down=true;
  const n=await notice();
  const proof=await witness.receive(n);
  await append(a.DB,...loss);
  await assert.rejects(flush(a.DB,bucket,scope,keys));
  a.sql.close();
  assert.equal((await restore()).status,503);
  bucket.down=false;
  assert.equal((await restore()).status,503);
  assert.deepEqual(await readLog(b.DB),[]);
  assert.equal(await witness.receive(n),proof);
  await settle(bucket,witness,keys);
  assert.equal((await restore()).applied,6);
  assert.equal(await status(b.DB,{account:'demo-b',registration:'demo-original'}),401);
  assert.equal(await witness.receive(n),proof);
  assert.equal(witness.waiting().length,0);
  assert.equal((await restore()).applied,0);
});
for(const issue of ['chybějící poslední verze','mezera','poškozený podpis','přebytečný objekt','chybějící kurzor','výpadek svědka']){
  test('obnova zůstane zavřená · '+issue,async t=>{
    const {files,b,restore,bucket,witness}=await setup(t);
    const names=[...files.keys()];
    if(issue==='chybějící poslední verze')files.delete(names[4]);
    if(issue==='mezera')files.delete(names[2]);
    if(issue==='poškozený podpis')files.set(names[4],files.get(names[4]).replace('"signature":"','"signature":"00'));
    if(issue==='přebytečný objekt')files.set(names[4]+'-copy',files.get(names[4]));
    if(issue==='chybějící kurzor')bucket.list=async()=>({truncated:true,objects:[]});
    if(issue==='výpadek svědka')witness.ready=()=>{throw Error('offline');};
    assert.equal((await restore()).status,503);
    assert.deepEqual(await readLog(b.DB),[]);
  });
}
test('opakované ID s jiným obsahem, jiný pracovník, jiná zkouška a cizí klíč',async t=>{
  const {witness,notice,audit}=await setup(t);
  const valid=await notice();await witness.receive(valid);
  await assert.rejects(witness.receive(await notice([loss[0],...dispute.slice(1)])));
  const altered=structuredClone(valid);altered.body[3]='demo-other';
  await assert.rejects(witness.receive(altered));
  await assert.rejects(witness.receive(await issueNotice('demo-other',loss,'demo-office',audit.privateKey)));
  const other=await crypto.subtle.generateKey('Ed25519',false,['sign','verify']);
  await assert.rejects(witness.receive(await issueNotice(scope,dispute,'demo-office',other.privateKey)));
  assert.deepEqual(witness.waiting(),[loss]);
});
test('výpadek mezi vytvořením objektu a potvrzením nezpůsobí duplicitní zápis',async t=>{
  const {files,witness,notice,bucket,keys,restore}=await setup(t);
  await witness.receive(await notice());bucket.lostReply=true;
  await settle(bucket,witness,keys);await settle(bucket,witness,keys);
  assert.equal(files.size,6);assert.equal((await restore()).applied,6);
});
test('nepřihlášená událost nesmí nahradit odsouhlasený záznam',async t=>{
  const {head,witness,notice,bucket,keys,restore,files}=await setup(t);
  await witness.receive(await notice());
  const c=await restrictionCandidate(bucket,head,keys,dispute);
  files.set(c.key,c.text);
  await assert.rejects(settle(bucket,witness,keys));
  assert.equal((await restore()).status,503);
});
test('při nefunkční podmínce zápisu se nesmí potvrdit dva vítězové',async t=>{
  const {witness,notice,bucket,keys,restore,files}=await setup(t);
  for(const e of [loss,dispute]) await witness.receive(await notice(e));
  bucket.put=async(k,text)=>{files.set(k,text);return {key:k};};
  await assert.rejects(compete(bucket,witness,keys));
  assert.equal((await restore()).status,503);
});
